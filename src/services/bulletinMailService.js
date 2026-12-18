// Gửi mail bản tin cảnh báo/dự báo XNM cho người dùng đã đăng ký, dùng lại logic dựng bản tin
// của controllers/bulletin/bulletin.controller.js (._internal) để nội dung mail khớp với nội
// dung hiển thị trên trang Bản tin.
//
// - Cảnh báo: mỗi khi mốc quan trắc GẦN HIỆN TẠI NHẤT của 1 trạm đạt rủi ro cấp 1 trở lên thì gửi
//   mail (không gửi lại các mốc đã gửi trước đó - theo dõi bằng bulletin_mail_log).
// - Dự báo: mỗi ngày 7h kiểm tra lượt dự báo mới nhất; nếu có, gửi mail liệt kê các mốc dự báo
//   TRONG TƯƠNG LAI (bỏ qua các ngày đã qua so với lúc gửi mail).
const QueryDatabase = require("../utils/queryDatabase");
const logger = require("../loggers/loggers.config");
const {sendEmail, isEmailConfigured} = require("./mailService");
const {mailSubject, mailHtml, mailSubjectCombined, mailHtmlCombined} = require("./bulletinMailContent");
const {toIsoWithOffset, resolveReferenceNow} = require("../utils/forecastTime");
const {FORECAST_ALL_VALUE_COLUMNS} = require("../configs/forecastStations");
const {_internal} = require("../controllers/bulletin/bulletin.controller");

const {
  classifyRisk,
  loadBulletinStations,
  loadObservedSalinityByDay,
  loadIotDaily,
  loadIotHourly,
  loadReferenceWaterLevels,
  buildHydrology,
  hydrologyWindowOf,
  baseBulletin,
  observedSeries,
  loadSubscriptions,
  round,
  toNumber,
  addDays,
  HYDROLOGY_WINDOW_DAYS,
  FORECAST_ISSUED_AFTER,
} = _internal;

const buildContext = async (stations) => {
  const observedColumns = stations
    .filter((station) => station.type === "salinity" && station.hasObservedColumn)
    .map((station) => station.code);
  const [observedRows, iotDaily, iotHourly, waterLevels] = await Promise.all([
    loadObservedSalinityByDay(observedColumns),
    loadIotDaily(),
    loadIotHourly(),
    loadReferenceWaterLevels(),
  ]);
  return {stations, observedRows, iotDaily, iotHourly, waterLevels};
};

// Toàn bộ địa chỉ đã đăng ký nhận bản tin của 1 trạm (theo mã trạm/huyện), kèm cài đặt gửi mail
const loadRecipientsByTarget = async () => {
  const result = await QueryDatabase(
    `SELECT bs.user_email, bs.target_type, bs.target_code,
            COALESCE(ns.email_enabled, TRUE) AS email_enabled, ns.notify_email
     FROM public.bulletin_subscriptions bs
     LEFT JOIN public.bulletin_notification_settings ns ON ns.user_email = bs.user_email`,
  );
  return result.rows.filter((row) => row.email_enabled);
};

const recipientsFor = (rows, station) =>
  rows
    .filter(
      (row) =>
        (row.target_type === station.type && row.target_code === station.code) ||
        (row.target_type === "huyen" && station.maHuyen && row.target_code === station.maHuyen),
    )
    .map((row) => row.notify_email || row.user_email)
    .filter(Boolean);

// Giai doan thu nghiem: cho phep gui lai NHIEU LAN/ngay cho cung 1 tram (tat chong trung) bang
// BULLETIN_MAIL_DEDUP_ENABLED=false trong .env - mac dinh la true (bat chong trung) de an toan,
// nho BAT LAI (xoa bien hoac dat true) truoc khi dua len production that.
const DEDUP_ENABLED = String(process.env.BULLETIN_MAIL_DEDUP_ENABLED ?? "true").toLowerCase() !== "false";

const alreadySent = async (bulletinId, emails) => {
  if (!DEDUP_ENABLED || emails.length === 0) return new Set();
  const result = await QueryDatabase(
    `SELECT user_email FROM public.bulletin_mail_log WHERE bulletin_id = $1 AND user_email = ANY($2)`,
    [bulletinId, emails],
  );
  return new Set(result.rows.map((row) => row.user_email));
};

const markSent = async (mailType, bulletinId, email) => {
  await QueryDatabase(
    `INSERT INTO public.bulletin_mail_log (user_email, bulletin_id, mail_type) VALUES ($1, $2, $3)
     ON CONFLICT DO NOTHING`,
    [email, bulletinId, mailType],
  );
};

const sendBulletinMail = async (mailType, bulletin, emails) => {
  const uniqueEmails = [...new Set(emails)];
  const sentSet = await alreadySent(bulletin.id, uniqueEmails);
  const toSend = uniqueEmails.filter((email) => !sentSet.has(email));
  if (toSend.length === 0) return 0;

  const subject = mailSubject(bulletin);
  const html = mailHtml(bulletin);
  let sentCount = 0;
  for (const email of toSend) {
    try {
      await sendEmail(email, subject, html);
      await markSent(mailType, bulletin.id, email);
      sentCount += 1;
    } catch (error) {
      logger.error(`bulletinMailService: gửi mail ${mailType} tới ${email} thất bại`, {
        bulletinId: bulletin.id,
        error: error.message,
      });
    }
  }
  return sentCount;
};

// Cảnh báo: với mỗi ĐIỂM ĐO MẶN có người đăng ký, lấy mốc quan trắc gần hiện tại nhất - nếu rủi ro
// >= cấp 1 thì gửi mail (log theo bulletin.id nên không gửi lại mốc đã gửi). Trạm IoT KHÔNG còn đi
// qua hàm này nữa - trạm IoT dùng mail cảnh báo riêng theo dõi tăng/giảm/khởi phát/hết cấp rủi ro
// (xem services/iotEscalationMailService.js), vì 2 mạng lưới quan trắc có tần suất và cách phát
// hiện cảnh báo khác nhau (điểm đo mặn: theo ngày; trạm IoT: theo giờ + so sánh cấp trước đó).
const checkAndSendWarningMails = async () => {
  if (!isEmailConfigured()) return {skipped: "email not configured"};

  const recipients = await loadRecipientsByTarget();
  if (recipients.length === 0) return {stations: 0, mailsSent: 0};

  // buildContext/buildHydrology vẫn cần TOÀN BỘ trạm (kể cả IoT) vì mục "Hiện trạng thủy văn" của
  // điểm đo mặn liệt kê mực nước của mọi trạm IoT - chỉ lọc riêng phần VÒNG LẶP gửi mail bên dưới.
  const allStations = await loadBulletinStations();
  const context = await buildContext(allStations);
  const salinityStations = allStations.filter((station) => station.type === "salinity");

  let mailsSent = 0;
  let stationsChecked = 0;
  for (const station of salinityStations) {
    const emails = recipientsFor(recipients, station);
    if (emails.length === 0) continue;

    const series = observedSeries(station, context).sort((left, right) => (left.day < right.day ? 1 : -1));
    const latest = series[0];
    if (!latest) continue;
    stationsChecked += 1;

    const risk = classifyRisk(latest.value, station.code);
    if (risk.level === null || risk.level < 1) continue;

    const bulletin = {
      ...baseBulletin("warning", station, latest.day),
      issuedAt: latest.day,
      issuedResolution: "day",
      observed: {value: latest.value, time: latest.day},
      hydrology: buildHydrology(station, latest.day, context),
      hydrologyWindow: hydrologyWindowOf(latest.day),
      risk,
    };

    mailsSent += await sendBulletinMail("warning", bulletin, emails);
  }

  return {stations: stationsChecked, mailsSent};
};

// Dự báo nhiều trạm CÙNG LOẠI cho cùng 1 người: gộp vào 1 mail duy nhất thay vì gửi riêng từng
// trạm (theo yêu cầu thầy hướng dẫn, gọn hơn cho người nhận). Gửi RIÊNG mail cho điểm đo mặn và
// trạm IoT (2 mạng lưới quan trắc khác nhau, không trộn chung 1 mail). Chống gửi trùng theo
// (user_email, run_id, loại trạm) - id "forecast:combined:<iot|salinity>:<run_id>", nên nếu đã
// gửi cho 1 lượt dự báo thì không gửi lại nữa dù hàm có chạy lại nhiều lần trong ngày.
const sendCombinedForecastMail = async (email, bulletins, runId) => {
  const groupKey = bulletins[0].stationType === "iot" ? "iot" : "salinity";
  const bulletinId = `forecast:combined:${groupKey}:${runId}`;
  const sentSet = await alreadySent(bulletinId, [email]);
  if (sentSet.has(email)) return 0;

  try {
    await sendEmail(email, mailSubjectCombined(bulletins), mailHtmlCombined(bulletins));
    await markSent("forecast", bulletinId, email);
    return 1;
  } catch (error) {
    logger.error(`bulletinMailService: gửi mail dự báo (gộp) tới ${email} thất bại`, {bulletinId, error: error.message});
    return 0;
  }
};

// Dự báo: lấy lượt dự báo mới nhất (nếu có), gửi mail liệt kê các mốc TRONG TƯƠNG LAI (so với lúc
// chạy job) cho từng trạm có người đăng ký; bỏ qua trạm mà toàn bộ chuỗi dự báo đã ở quá khứ.
// Mỗi người nhận chỉ nhận 1 mail duy nhất gộp tất cả các trạm họ đăng ký (xem sendCombinedForecastMail).
const checkAndSendForecastMails = async () => {
  if (!isEmailConfigured()) return {skipped: "email not configured"};

  const recipients = await loadRecipientsByTarget();
  if (recipients.length === 0) return {runs: 0, mailsSent: 0};

  const runResult = await QueryDatabase(
    `SELECT run_id, issued_at FROM forecast_system.forecast_runs
     WHERE issued_at > $1::date ORDER BY issued_at DESC LIMIT 1`,
    [FORECAST_ISSUED_AFTER],
  );
  const run = runResult.rows[0];
  if (!run) return {runs: 0, mailsSent: 0};

  const allStations = await loadBulletinStations();
  const context = await buildContext(allStations);
  const now = resolveReferenceNow();

  const values = await QueryDatabase(`SELECT * FROM forecast_system.forecast_values WHERE run_id = $1 ORDER BY "ThoiDiem" ASC`, [
    run.run_id,
  ]);
  const issuedAt = toIsoWithOffset(run.issued_at);

  const bulletinsByEmail = new Map();
  for (const station of allStations) {
    const emails = recipientsFor(recipients, station);
    if (emails.length === 0) continue;

    const forecastCode = station.type === "iot" ? station.stationCode : station.code;
    if (!forecastCode || !FORECAST_ALL_VALUE_COLUMNS.includes(forecastCode)) continue;

    const allEntries = [];
    values.rows.forEach((row) => {
      const value = toNumber(row[`${forecastCode}_Daily`]) ?? toNumber(row[forecastCode]);
      if (value === null) return;
      allEntries.push({value: round(value), time: toIsoWithOffset(row.ThoiDiem)});
    });
    if (allEntries.length === 0) continue;

    // Chỉ lấy các mốc TRONG TƯƠNG LAI so với lúc gửi mail - bỏ qua mốc đã qua (vd điểm đo mặn có
    // thể có mốc dự báo trùng/trước ngày hiện tại trong cùng lượt dự báo)
    const futureEntries = allEntries.filter((entry) => new Date(entry.time).getTime() > now.getTime());
    if (futureEntries.length === 0) continue;

    const startDay = String(futureEntries[0].time).slice(0, 10);
    const endDay = String(futureEntries[futureEntries.length - 1].time).slice(0, 10);
    const forecastMax = Math.max(...futureEntries.map((entry) => entry.value));
    const forecastPeakTimes = futureEntries.filter((entry) => entry.value === forecastMax).map((entry) => entry.time);

    const windowStart = addDays(startDay, -(HYDROLOGY_WINDOW_DAYS - 1));
    const recentItems = observedSeries(station, context).filter((item) => item.day >= windowStart && item.day <= startDay);
    const recentMax = recentItems.length === 0 ? null : Math.max(...recentItems.map((item) => item.value));
    const recentPeakDays =
      recentMax === null ? [] : [...new Set(recentItems.filter((item) => item.value === recentMax).map((item) => item.day))];

    const bulletin = {
      ...baseBulletin("forecast", station, run.run_id),
      issuedAt,
      issuedResolution: "time",
      hydrology: buildHydrology(station, startDay, context),
      hydrologyWindow: hydrologyWindowOf(startDay),
      current: recentMax === null ? null : {value: round(recentMax), days: recentPeakDays},
      forecast: {value: round(forecastMax), times: forecastPeakTimes},
      forecastWindow: {start: startDay, end: endDay},
      risk: classifyRisk(forecastMax, station.type === "iot" ? null : station.code),
    };

    // 1 user co the duoc khop email vua theo tram vua theo huyen chua tram do -> dedupe de khong
    // lap lai cung 1 tram 2 lan trong mail gop. Tach rieng nhom theo loai tram (iot/salinity) de
    // gui 2 mail rieng thay vi tron chung.
    for (const email of new Set(emails)) {
      if (!bulletinsByEmail.has(email)) bulletinsByEmail.set(email, {iot: [], salinity: []});
      bulletinsByEmail.get(email)[station.type === "iot" ? "iot" : "salinity"].push(bulletin);
    }
  }

  let mailsSent = 0;
  for (const [email, groups] of bulletinsByEmail) {
    if (groups.iot.length > 0) mailsSent += await sendCombinedForecastMail(email, groups.iot, run.run_id);
    if (groups.salinity.length > 0) mailsSent += await sendCombinedForecastMail(email, groups.salinity, run.run_id);
  }

  return {runs: 1, runId: run.run_id, mailsSent};
};

module.exports = {
  checkAndSendWarningMails,
  checkAndSendForecastMails,
  // Dùng lại bởi services/iotEscalationMailService.js (mail cảnh báo tăng/giảm cấp trạm IoT)
  buildContext,
  loadRecipientsByTarget,
  recipientsFor,
};
