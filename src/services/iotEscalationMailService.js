// Theo dõi THAY ĐỔI CẤP RỦI RO của từng trạm IoT (so với lần quét trước, lưu trong
// public.iot_alert_state) và gửi mail riêng khi phát hiện 1 trong 4 biến động: Khởi phát / Tăng
// cấp / Giảm cấp / Hết cảnh báo - khác với bulletinMailService.checkAndSendWarningMails (chỉ còn
// áp dụng cho điểm đo mặn, gửi 1 mail/ngày khi đạt ngưỡng, không phân biệt loại biến động).
//
// Chạy cùng lịch 15 phút với job cảnh báo điểm đo mặn (xem jobs/bulletinMailCron.js). Nhiều trạm
// IoT biến động TRONG CÙNG 1 LẦN QUÉT (cùng 1 lần gọi hàm này) của cùng 1 người nhận sẽ được gộp
// vào 1 mail duy nhất (xem services/iotEscalationMailContent.js).
const QueryDatabase = require("../utils/queryDatabase");
const logger = require("../loggers/loggers.config");
const {sendEmail, isEmailConfigured} = require("./mailService");
const {toIsoWithOffset} = require("../utils/forecastTime");
const {buildIotEscalationMail} = require("./iotEscalationMailContent");
const {buildContext, loadRecipientsByTarget, recipientsFor} = require("./bulletinMailService");
const {_internal} = require("../controllers/bulletin/bulletin.controller");

const {classifyRisk, loadBulletinStations, buildHydrology, hydrologyWindowOf, round} = _internal;

const VN_TIME_ZONE = "Asia/Ho_Chi_Minh";
const toVNDayString = (isoTime) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: VN_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(isoTime));
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${map.year}-${map.month}-${map.day}`;
};

// Giá trị + mốc giờ GẦN HIỆN TẠI NHẤT của mỗi trạm (trung bình giờ, quy ước giờ kết thúc 00:01-24:00
// giống iot.controller.js#getStations/IoTMarkers.jsx) - dùng LATERAL join RIÊNG cho từng trạm (không
// gộp 1 mốc giờ chung) vì các trạm có thể lệch nhịp gửi dữ liệu với nhau.
const loadIotLatestHourlyStats = async () => {
  const result = await QueryDatabase(`
    SELECT
      s.serial_number,
      salt_stats.latest_hour_end_time,
      salt_stats.latest_hour_avg_salt
    FROM iot_system.iot_stations s
    LEFT JOIN LATERAL (
      SELECT
        latest_slot.latest_hour_end_time,
        (
          SELECT ROUND(AVG(d1.salt_value)::numeric, 3)
          FROM iot_system.iot_data d1
          WHERE d1.serial_number = s.serial_number
            AND d1.salt_value IS NOT NULL
            AND (
              CASE
                WHEN d1.date_time = date_trunc('hour', d1.date_time) THEN date_trunc('hour', d1.date_time)
                ELSE date_trunc('hour', d1.date_time) + interval '1 hour'
              END
            ) = latest_slot.latest_hour_end_time
        ) AS latest_hour_avg_salt
      FROM (
        SELECT MAX(
          CASE
            WHEN d0.date_time = date_trunc('hour', d0.date_time) THEN date_trunc('hour', d0.date_time)
            ELSE date_trunc('hour', d0.date_time) + interval '1 hour'
          END
        ) AS latest_hour_end_time
        FROM iot_system.iot_data d0
        WHERE d0.serial_number = s.serial_number
          AND d0.salt_value IS NOT NULL
          AND (
            CASE
              WHEN d0.date_time = date_trunc('hour', d0.date_time) THEN date_trunc('hour', d0.date_time)
              ELSE date_trunc('hour', d0.date_time) + interval '1 hour'
            END
          ) <= timezone('Asia/Ho_Chi_Minh', CURRENT_TIMESTAMP)
      ) latest_slot
    ) salt_stats ON TRUE
    WHERE s.deleted_at IS NULL
  `);

  const bySerial = new Map();
  result.rows.forEach((row) => {
    const value = row.latest_hour_avg_salt === null ? null : Number(row.latest_hour_avg_salt);
    bySerial.set(row.serial_number, {
      value,
      time: row.latest_hour_end_time ? toIsoWithOffset(row.latest_hour_end_time) : null,
    });
  });
  return bySerial;
};

// Chuẩn hoá mọi mốc giờ về ISO có dấu ":" ở offset ngay khi đọc từ DB (pg trả dạng
// "2026-12-17 08:00:00+07") - để dùng thẳng được với formatVNDate/formatVNHour phía sau mà không
// phải nhớ gọi toIsoWithOffset() lại ở từng chỗ dùng.
const loadAlertStates = async () => {
  const result = await QueryDatabase(`SELECT * FROM public.iot_alert_state`);
  return new Map(
    result.rows.map((row) => [
      row.station_serial,
      {
        ...row,
        last_time: row.last_time ? toIsoWithOffset(row.last_time) : null,
        episode_started_at: row.episode_started_at ? toIsoWithOffset(row.episode_started_at) : null,
        episode_peak_time: row.episode_peak_time ? toIsoWithOffset(row.episode_peak_time) : null,
      },
    ]),
  );
};

const upsertAlertState = async (stationSerial, state) => {
  await QueryDatabase(
    `INSERT INTO public.iot_alert_state
       (station_serial, level, last_value, last_time, episode_started_at, episode_peak_level, episode_peak_value, episode_peak_time, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
     ON CONFLICT (station_serial) DO UPDATE SET
       level = EXCLUDED.level,
       last_value = EXCLUDED.last_value,
       last_time = EXCLUDED.last_time,
       episode_started_at = EXCLUDED.episode_started_at,
       episode_peak_level = EXCLUDED.episode_peak_level,
       episode_peak_value = EXCLUDED.episode_peak_value,
       episode_peak_time = EXCLUDED.episode_peak_time,
       updated_at = NOW()`,
    [
      stationSerial,
      state.level,
      state.last_value,
      state.last_time,
      state.episode_started_at,
      state.episode_peak_level,
      state.episode_peak_value,
      state.episode_peak_time,
    ],
  );
};

// So sánh cấp mới với cấp lưu trước đó -> loại biến động (null = không có gì thay đổi để báo)
const transitionTypeOf = (prevLevel, newLevel) => {
  if (prevLevel < 1 && newLevel >= 1) return "new";
  if (prevLevel >= 1 && newLevel > prevLevel) return "escalate";
  if (prevLevel >= 1 && newLevel >= 1 && newLevel < prevLevel) return "deescalate";
  if (prevLevel >= 1 && newLevel < 1) return "end";
  return null;
};

// Tính state mới cần lưu sau khi xử lý 1 trạm - theo dõi riêng "đỉnh" (giá trị/cấp/thời điểm cao
// nhất) của đợt cảnh báo đang diễn ra, để mail "Hết cảnh báo" tổng kết được cả đợt.
const nextStateOf = (type, newLevel, value, time, prevState) => {
  if (type === "new") {
    return {
      level: newLevel,
      last_value: value,
      last_time: time,
      episode_started_at: time,
      episode_peak_level: newLevel,
      episode_peak_value: value,
      episode_peak_time: time,
    };
  }
  if (type === "end") {
    return {
      level: 0,
      last_value: value,
      last_time: time,
      episode_started_at: null,
      episode_peak_level: null,
      episode_peak_value: null,
      episode_peak_time: null,
    };
  }

  // escalate / deescalate / không đổi: vẫn đang trong (hoặc vẫn ở mức bình thường) - cập nhật đỉnh
  // nếu giá trị lần này cao hơn đỉnh đã ghi nhận của đợt.
  const stillActive = newLevel >= 1;
  if (!stillActive) {
    return {
      level: 0,
      last_value: value,
      last_time: time,
      episode_started_at: null,
      episode_peak_level: null,
      episode_peak_value: null,
      episode_peak_time: null,
    };
  }
  const prevPeakValue =
    prevState?.episode_peak_value === null || prevState?.episode_peak_value === undefined
      ? null
      : Number(prevState.episode_peak_value);
  const isNewPeak = prevPeakValue === null || value > prevPeakValue;
  return {
    level: newLevel,
    last_value: value,
    last_time: time,
    episode_started_at: prevState?.episode_started_at || time,
    episode_peak_level: isNewPeak ? newLevel : (prevState?.episode_peak_level ?? newLevel),
    episode_peak_value: isNewPeak ? value : (prevPeakValue ?? value),
    episode_peak_time: isNewPeak ? time : prevState?.episode_peak_time || time,
  };
};

const checkAndSendIotEscalationMails = async () => {
  if (!isEmailConfigured()) return {skipped: "email not configured"};

  const recipients = await loadRecipientsByTarget();
  if (recipients.length === 0) return {stations: 0, transitions: 0, mailsSent: 0};

  const iotStations = (await loadBulletinStations()).filter((station) => station.type === "iot");
  if (iotStations.length === 0) return {stations: 0, transitions: 0, mailsSent: 0};

  const [context, latestStats, existingStates] = await Promise.all([
    buildContext(iotStations),
    loadIotLatestHourlyStats(),
    loadAlertStates(),
  ]);

  const transitionsByEmail = new Map();
  let stationsChecked = 0;
  let transitionsCount = 0;

  for (const station of iotStations) {
    const emails = recipientsFor(recipients, station);
    if (emails.length === 0) continue;
    stationsChecked += 1;

    const stat = latestStats.get(station.code);
    if (!stat || stat.value === null || !stat.time) continue;

    const value = round(stat.value);
    const time = stat.time;
    const risk = classifyRisk(value, null);
    const newLevel = risk.level ?? 0;
    const prevState = existingStates.get(station.code) || null;
    const prevLevel = prevState ? prevState.level : 0;

    const type = transitionTypeOf(prevLevel, newLevel);
    const nextState = nextStateOf(type, newLevel, value, time, prevState);
    await upsertAlertState(station.code, nextState);
    if (!type) continue;

    transitionsCount += 1;
    const transition = {
      type,
      station: {code: station.code, name: station.name, khuVuc: station.tenHuyen || "Không xác định"},
      value,
      time,
      level: newLevel,
      prevLevel: prevState ? prevState.level : null,
      prevTime: prevState?.last_time || null,
      // "Hết cảnh báo" tổng kết đợt vừa kết thúc -> lấy đỉnh/thời điểm bắt đầu từ state CŨ (nextState
      // đã bị reset về null cho đợt mới); các loại còn lại lấy từ nextState (đã gồm cả đỉnh mới nếu có).
      episodeStart: type === "end" ? prevState?.episode_started_at : nextState.episode_started_at,
      peakLevel: type === "end" ? prevState?.episode_peak_level : nextState.episode_peak_level,
      peakValue: type === "end" ? prevState?.episode_peak_value : nextState.episode_peak_value,
      peakTime: type === "end" ? prevState?.episode_peak_time : nextState.episode_peak_time,
      hydrology: buildHydrology(station, toVNDayString(time), context),
      hydrologyWindow: hydrologyWindowOf(toVNDayString(time)),
    };

    new Set(emails).forEach((email) => {
      if (!transitionsByEmail.has(email)) transitionsByEmail.set(email, []);
      transitionsByEmail.get(email).push(transition);
    });
  }

  let mailsSent = 0;
  for (const [email, transitions] of transitionsByEmail) {
    // 1 người có thể khớp email vừa theo trạm vừa theo huyện chứa trạm đó -> dedupe theo mã trạm
    const uniqueByStation = [...new Map(transitions.map((transition) => [transition.station.code, transition])).values()];
    const {subject, html} = buildIotEscalationMail(uniqueByStation);
    try {
      await sendEmail(email, subject, html);
      mailsSent += 1;
    } catch (error) {
      logger.error(`iotEscalationMailService: gửi mail tới ${email} thất bại`, {error: error.message});
    }
  }

  return {stations: stationsChecked, transitions: transitionsCount, mailsSent};
};

module.exports = {checkAndSendIotEscalationMails};
