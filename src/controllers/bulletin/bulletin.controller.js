const QueryDatabase = require("../../utils/queryDatabase");
const logger = require("../../loggers/loggers.config");
const NodeCache = require("node-cache");
const {FORECAST_ALL_VALUE_COLUMNS} = require("../../configs/forecastStations");
const {toIsoWithOffset} = require("../../utils/forecastTime");
const {normalizeDateExpr} = require("../hydrometeorology/hydrometeorology.controller");
const {loadAllStations} = require("../administrative/administrativeSummary.controller");

// Bản sơ bộ: bản tin được dựng trực tiếp từ số liệu quan trắc/dự báo mỗi lần xem (không lưu bảng riêng),
// chỉ phần đăng ký nhận bản tin là lưu vào public.bulletin_subscriptions.
const dataCache = new NodeCache({stdTTL: 600, checkperiod: 120});

// Goi khi co du lieu quan trac moi (salinity/iot) de cac lan tinh canh bao TIEP THEO thay duoc
// ngay, khong phai doi cache 10 phut het han - xem salinityDetail/salinityData/iot controller.
const clearBulletinDataCache = () => dataCache.flushAll();

const TARGET_TYPES = ["salinity", "iot", "huyen"];
const WARNING_START_DAY = "2024-01-01";
const FORECAST_ISSUED_AFTER = "2026-09-11";
const HYDROLOGY_WINDOW_DAYS = 7;
const MAX_BULLETINS = 500;
// Trạm thủy văn dùng cho "hiện trạng thủy văn" của điểm đo mặn
const REFERENCE_HYDRO_STATIONS = [
  {name: "Phú An", mean: "Htb_PA", max: "Hx_PA", min: "Hm_PA"},
  {name: "Nhà Bè", mean: "Htb_NB", max: "Hx_NB", min: "Hm_NB"},
];

const toNumber = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const numeric = typeof value === "number" ? value : parseFloat(String(value).replace(",", "."));
  return Number.isFinite(numeric) ? numeric : null;
};

const round = (value, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;

const addDays = (day, amount) => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
};

// Cùng quy tắc với frontend common/salinityClassification.js (getSingleStationClassification)
const classifyRisk = (value, stationCode) => {
  if (value === null) return {level: null, label: "Khuyết số liệu"};
  if (value < 1) return {level: 0, label: "Bình thường"};
  const isNhaBe = stationCode === "MNB";
  if (value <= 4) return isNhaBe ? {level: 1, label: "Rủi ro cấp 1"} : {level: 2, label: "Rủi ro cấp 2"};
  return isNhaBe ? {level: 2, label: "Rủi ro cấp 2"} : {level: 3, label: "Rủi ro cấp 3"};
};

// Điểm đo mặn + trạm IoT kèm huyện chứa nó
const loadBulletinStations = async () => {
  const cached = dataCache.get("stations");
  if (cached) return cached;

  const stations = (await loadAllStations()).filter((station) => ["salinity", "iot"].includes(station.type));
  const result = await QueryDatabase(
    `SELECT p.idx, h."maHuyen", h."tenHuyen"
     FROM unnest($1::float8[], $2::float8[]) WITH ORDINALITY AS p(lng, lat, idx)
     JOIN hochiminh."DiaPhanHuyen" h
       ON ST_Contains(h.geom, ST_SetSRID(ST_MakePoint(p.lng, p.lat), ST_SRID(h.geom)))`,
    [stations.map((station) => station.lng), stations.map((station) => station.lat)],
  );
  const districtByIndex = new Map(result.rows.map((row) => [Number(row.idx) - 1, row]));

  const withDistrict = stations.map((station, index) => ({
    ...station,
    maHuyen: districtByIndex.get(index)?.maHuyen || null,
    tenHuyen: districtByIndex.get(index)?.tenHuyen || null,
  }));
  dataCache.set("stations", withDistrict);
  return withDistrict;
};

const loadObservedSalinityByDay = async (columns) => {
  if (columns.length === 0) return [];
  const cacheKey = `doman_${columns.join("_")}`;
  const cached = dataCache.get(cacheKey);
  if (cached) return cached;

  const result = await QueryDatabase(
    `SELECT TO_CHAR("Ngày", 'YYYY-MM-DD') AS day, ${columns.map((column) => `"${column}"`).join(", ")}
     FROM hochiminh."DoMan"
     WHERE "Ngày" >= $1::date - ${HYDROLOGY_WINDOW_DAYS}
     ORDER BY "Ngày" DESC`,
    [WARNING_START_DAY],
  );
  dataCache.set(cacheKey, result.rows);
  return result.rows;
};

// serial -> Map(day -> {salt, waterMean, waterMax, waterMin, waterUnit}); ngày = 00:01-24:00
const loadIotDaily = async () => {
  const cached = dataCache.get("iot_daily");
  if (cached) return cached;

  const result = await QueryDatabase(
    `SELECT serial_number,
            TO_CHAR((date_time - interval '1 second')::date, 'YYYY-MM-DD') AS day,
            AVG(salt_value) AS salt,
            AVG(distance_value) AS water_mean,
            MAX(distance_value) AS water_max,
            MIN(distance_value) AS water_min,
            MAX(distance_unit) AS water_unit
     FROM iot_system.iot_data
     WHERE date_time > $1::date - ${HYDROLOGY_WINDOW_DAYS}
     GROUP BY 1, 2`,
    [WARNING_START_DAY],
  );

  const bySerial = new Map();
  result.rows.forEach((row) => {
    if (!bySerial.has(row.serial_number)) bySerial.set(row.serial_number, new Map());
    bySerial.get(row.serial_number).set(row.day, {
      salt: toNumber(row.salt),
      waterMean: toNumber(row.water_mean),
      waterMax: toNumber(row.water_max),
      waterMin: toNumber(row.water_min),
      waterUnit: row.water_unit || null,
    });
  });
  dataCache.set("iot_daily", bySerial);
  return bySerial;
};

// serial -> [{time (moc gio ket thuc, ISO), value}] moi -> cu: dung cho CANH BAO (muc quan trac tai 1
// thoi diem trong gio, KHONG lay trung binh ngay) - cung quy uoc moc gio 00:01-24:00 voi
// iotEscalationMailService.js#loadIotLatestHourlyStats, khac voi loadIotDaily (dung rieng cho
// "Hien trang thuy van" trung binh/max/min theo NGAY, van giu nguyen o day).
const loadIotHourly = async () => {
  const cached = dataCache.get("iot_hourly");
  if (cached) return cached;

  const result = await QueryDatabase(
    `SELECT serial_number,
            (CASE
               WHEN date_time = date_trunc('hour', date_time) THEN date_trunc('hour', date_time)
               ELSE date_trunc('hour', date_time) + interval '1 hour'
             END) AS hour_end,
            ROUND(AVG(salt_value)::numeric, 3) AS salt
     FROM iot_system.iot_data
     WHERE date_time > $1::date - ${HYDROLOGY_WINDOW_DAYS}
       AND salt_value IS NOT NULL
     GROUP BY 1, 2
     ORDER BY 2 DESC`,
    [WARNING_START_DAY],
  );

  const bySerial = new Map();
  result.rows.forEach((row) => {
    const value = toNumber(row.salt);
    if (value === null) return;
    if (!bySerial.has(row.serial_number)) bySerial.set(row.serial_number, []);
    bySerial.get(row.serial_number).push({time: toIsoWithOffset(row.hour_end), value});
  });
  dataCache.set("iot_hourly", bySerial);
  return bySerial;
};

const loadReferenceWaterLevels = async () => {
  const cached = dataCache.get("thuyvan");
  if (cached) return cached;

  const columns = REFERENCE_HYDRO_STATIONS.flatMap((station) => [station.mean, station.max, station.min]);
  const result = await QueryDatabase(
    `SELECT TO_CHAR(day, 'YYYY-MM-DD') AS day, ${columns.map((column) => `"${column}"`).join(", ")}
     FROM (
       SELECT ${normalizeDateExpr('"Ngày"')} AS day, ${columns.map((column) => `"${column}"`).join(", ")}
       FROM hochiminh."ThuyVan"
     ) t
     WHERE day >= $1::date - ${HYDROLOGY_WINDOW_DAYS}`,
    [WARNING_START_DAY],
  );
  const byDay = new Map(result.rows.map((row) => [row.day, row]));
  dataCache.set("thuyvan", byDay);
  return byDay;
};

const windowDays = (endDay) => Array.from({length: HYDROLOGY_WINDOW_DAYS}, (_, index) => addDays(endDay, -index));

const summarizeWater = (name, unit, items) => {
  const means = items.map((item) => item.mean).filter((value) => value !== null);
  if (means.length === 0) return null;
  const maxValues = items.map((item) => item.max ?? item.mean).filter((value) => value !== null);
  const minValues = items.map((item) => item.min ?? item.mean).filter((value) => value !== null);
  return {
    name,
    unit,
    mean: round(means.reduce((sum, value) => sum + value, 0) / means.length),
    max: round(Math.max(...maxValues)),
    min: round(Math.min(...minValues)),
  };
};

// Hiện trạng thủy văn 7 ngày tính đến endDay: trạm IoT lấy mực nước của chính nó; điểm đo mặn lấy
// Phú An, Nhà Bè và TẤT CẢ trạm IoT có số liệu mực nước trong 7 ngày đó (không giới hạn theo
// khoảng cách gần nhất).
const buildHydrology = (station, endDay, context) => {
  const days = windowDays(endDay);
  const iotWater = (iotStation) => {
    const byDay = context.iotDaily.get(iotStation.code);
    const items = days
      .map((day) => byDay?.get(day))
      .filter(Boolean)
      .map((item) => ({mean: item.waterMean, max: item.waterMax, min: item.waterMin, unit: item.waterUnit}));
    return summarizeWater(iotStation.name, items.find((item) => item.unit)?.unit || "", items);
  };

  if (station.type === "iot") return [iotWater(station)].filter(Boolean);

  const reference = REFERENCE_HYDRO_STATIONS.map((item) =>
    summarizeWater(
      item.name,
      "cm",
      days
        .map((day) => context.waterLevels.get(day))
        .filter(Boolean)
        .map((row) => ({mean: toNumber(row[item.mean]), max: toNumber(row[item.max]), min: toNumber(row[item.min])})),
    ),
  );
  const allIot = context.stations.filter((item) => item.type === "iot").map(iotWater);
  return [...reference, ...allIot].filter(Boolean);
};

// Khoảng ngày hiển thị ở đầu mục "Hiện trạng thủy văn" (vd "từ 21/08/2026 đến 28/08/2026")
const hydrologyWindowOf = (endDay) => ({
  start: addDays(endDay, -(HYDROLOGY_WINDOW_DAYS - 1)),
  end: endDay,
});

const baseBulletin = (type, station, day) => ({
  id: `${type}:${station.type}:${station.code}:${day}`,
  type,
  title: `Tin ${type === "warning" ? "cảnh báo" : "dự báo"} XNM tại ${station.name}`,
  stationType: station.type,
  stationCode: station.code,
  stationName: station.name,
  maHuyen: station.maHuyen,
  tenHuyen: station.tenHuyen,
});

// Độ mặn quan trắc của 1 trạm: [{day, time?, value}] mới -> cũ. Trạm IoT trả 1 mốc GIỜ (time, dùng
// cho CẢNH BÁO - không lấy trung bình ngày); điểm đo mặn chỉ có 1 số liệu/ngày (bảng DoMan) nên
// không có "time" riêng, vẫn dùng ngày.
const observedSeries = (station, context) => {
  if (station.type === "iot") {
    const hourly = context.iotHourly.get(station.code) || [];
    return hourly
      .map((item) => ({day: String(item.time).slice(0, 10), time: item.time, value: item.value}))
      .sort((left, right) => (left.time < right.time ? 1 : -1));
  }
  if (!station.hasObservedColumn) return [];
  return context.observedRows
    .map((row) => ({day: row.day, value: toNumber(row[station.code])}))
    .filter((item) => item.value !== null);
};

// Cảnh báo: mỗi lần quan trắc có độ mặn từ cấp rủi ro 1 trở lên, tính từ 2024 - trạm IoT xét TỪNG
// MỐC GIỜ (item.time), không gộp trung bình cả ngày thành 1 bản tin.
const buildWarningBulletins = (stations, context) =>
  stations.flatMap((station) =>
    observedSeries(station, context)
      .filter((item) => item.day >= WARNING_START_DAY && item.value >= 1)
      .map((item) => ({
        ...baseBulletin("warning", station, item.time || item.day),
        issuedAt: item.time || item.day,
        issuedResolution: item.time ? "time" : "day",
        observed: {value: item.value, time: item.time || item.day},
        hydrology: buildHydrology(station, item.day, context),
        hydrologyWindow: hydrologyWindowOf(item.day),
        risk: classifyRisk(item.value, station.code),
      })),
  );

// Dự báo: mỗi lượt dự báo phát hành sau 11/9/2026, cho từng trạm có dự báo
const buildForecastBulletins = async (stations, context) => {
  const runs = await QueryDatabase(
    `SELECT run_id, issued_at, forecast_start_at
     FROM forecast_system.forecast_runs
     WHERE issued_at > $1::date
     ORDER BY issued_at DESC
     LIMIT 60`,
    [FORECAST_ISSUED_AFTER],
  );

  const bulletins = [];
  for (const run of runs.rows) {
    const values = await QueryDatabase(
      `SELECT * FROM forecast_system.forecast_values WHERE run_id = $1 ORDER BY "ThoiDiem" ASC`,
      [run.run_id],
    );
    const issuedAt = toIsoWithOffset(run.issued_at);

    stations.forEach((station) => {
      // Trạm IoT có cột dự báo riêng theo station_code; điểm đo mặn theo mã điểm
      const forecastCode = station.type === "iot" ? station.stationCode : station.code;
      if (!FORECAST_ALL_VALUE_COLUMNS.includes(forecastCode)) return;

      // Điểm đo mặn và trạm IoT có lưới thời gian dự báo riêng -> mốc bắt đầu tính theo từng trạm.
      // Giữ lại TẤT CẢ mốc đạt giá trị lớn nhất (không chỉ mốc đầu tiên) để liệt kê đủ trong bản tin.
      const forecastEntries = [];
      values.rows.forEach((row) => {
        const value = toNumber(row[`${forecastCode}_Daily`]) ?? toNumber(row[forecastCode]);
        if (value === null) return;
        forecastEntries.push({value: round(value), time: toIsoWithOffset(row.ThoiDiem)});
      });
      if (forecastEntries.length === 0) return;

      const startDay = String(forecastEntries[0].time).slice(0, 10);
      const endDay = String(forecastEntries[forecastEntries.length - 1].time).slice(0, 10);
      const forecastMax = Math.max(...forecastEntries.map((entry) => entry.value));
      const forecastPeakTimes = forecastEntries.filter((entry) => entry.value === forecastMax).map((entry) => entry.time);

      const windowStart = addDays(startDay, -(HYDROLOGY_WINDOW_DAYS - 1));
      const recentItems = observedSeries(station, context).filter((item) => item.day >= windowStart && item.day <= startDay);
      const recentMax = recentItems.length === 0 ? null : Math.max(...recentItems.map((item) => item.value));
      const recentPeakDays =
        recentMax === null ? [] : [...new Set(recentItems.filter((item) => item.value === recentMax).map((item) => item.day))];

      bulletins.push({
        ...baseBulletin("forecast", station, run.run_id),
        issuedAt,
        issuedResolution: "time",
        hydrology: buildHydrology(station, startDay, context),
        hydrologyWindow: hydrologyWindowOf(startDay),
        current: recentMax === null ? null : {value: round(recentMax), days: recentPeakDays},
        forecast: {value: round(forecastMax), times: forecastPeakTimes},
        forecastWindow: {start: startDay, end: endDay},
        risk: classifyRisk(forecastMax, station.type === "iot" ? null : station.code),
      });
    });
  }
  return bulletins;
};

const loadSubscriptions = async (email) => {
  const result = await QueryDatabase(
    `SELECT target_type, target_code FROM public.bulletin_subscriptions WHERE user_email = $1 ORDER BY id`,
    [email],
  );
  return result.rows;
};

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// {emailEnabled, notifyEmail}: notifyEmail null nghĩa là dùng luôn email tài khoản.
// Mặc định emailEnabled = false khi user chưa từng lưu cài đặt (opt-in, tránh gửi nhầm cho
// người chưa chủ động bật).
const loadNotificationSettings = async (email) => {
  const result = await QueryDatabase(
    `SELECT email_enabled, notify_email FROM public.bulletin_notification_settings WHERE user_email = $1`,
    [email],
  );
  const row = result.rows[0];
  return {emailEnabled: row ? row.email_enabled : false, notifyEmail: row?.notify_email || null};
};

const saveNotificationSettings = async (email, {emailEnabled, notifyEmail}) => {
  await QueryDatabase(
    `INSERT INTO public.bulletin_notification_settings (user_email, email_enabled, notify_email, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (user_email) DO UPDATE
       SET email_enabled = EXCLUDED.email_enabled, notify_email = EXCLUDED.notify_email, updated_at = NOW()`,
    [email, emailEnabled, notifyEmail],
  );
};

const groupSubscriptions = (rows) =>
  Object.fromEntries(
    TARGET_TYPES.map((type) => [type, rows.filter((row) => row.target_type === type).map((row) => row.target_code)]),
  );

const loadOptions = async () => {
  const stations = await loadBulletinStations();
  const districts = await QueryDatabase(
    `SELECT "maHuyen" AS code, "tenHuyen" AS name
     FROM hochiminh."DiaPhanHuyen"
     WHERE "maHuyen" IS NOT NULL AND "tenHuyen" IS NOT NULL
     ORDER BY "tenHuyen"`,
  );
  const toOption = (station) => ({code: station.code, name: station.name, maHuyen: station.maHuyen});
  return {
    salinity: stations.filter((station) => station.type === "salinity").map(toOption),
    iot: stations.filter((station) => station.type === "iot").map(toOption),
    huyen: districts.rows,
  };
};

const GetBulletinOptions = async (req, reply) => {
  try {
    return reply.code(200).send(await loadOptions());
  } catch (error) {
    logger.error("GetBulletinOptions error:", error);
    return reply.code(500).send({code: 500, message: "Lỗi máy chủ"});
  }
};

const GetBulletinSubscriptions = async (req, reply) => {
  try {
    const [subscriptions, notification] = await Promise.all([
      loadSubscriptions(req.user.email),
      loadNotificationSettings(req.user.email),
    ]);
    return reply.code(200).send({
      ...groupSubscriptions(subscriptions),
      emailEnabled: notification.emailEnabled,
      notifyEmail: notification.notifyEmail,
      accountEmail: req.user.email,
    });
  } catch (error) {
    logger.error("GetBulletinSubscriptions error:", error);
    return reply.code(500).send({code: 500, message: "Lỗi máy chủ"});
  }
};

// PUT /bulletin/subscriptions - body {salinity: [mã], iot: [serial], huyen: [mã huyện],
// emailEnabled: bool, notifyEmail: chuỗi|null}: thay toàn bộ đăng ký + cài đặt gửi email
const SaveBulletinSubscriptions = async (req, reply) => {
  try {
    const options = await loadOptions();
    const entries = TARGET_TYPES.flatMap((type) => {
      const validCodes = new Set(options[type].map((option) => String(option.code)));
      const requested = Array.isArray(req.body?.[type]) ? req.body[type].map(String) : [];
      return [...new Set(requested)].filter((code) => validCodes.has(code)).map((code) => ({type, code}));
    });

    const emailEnabled = req.body?.emailEnabled === true;
    const rawNotifyEmail = String(req.body?.notifyEmail || "").trim();
    // Email nhận trùng email tài khoản thì không cần lưu riêng (notify_email NULL = dùng email tài khoản)
    const notifyEmail =
      rawNotifyEmail && rawNotifyEmail !== req.user.email && EMAIL_REGEX.test(rawNotifyEmail) ? rawNotifyEmail : null;

    await QueryDatabase(`DELETE FROM public.bulletin_subscriptions WHERE user_email = $1`, [req.user.email]);
    if (entries.length > 0) {
      await QueryDatabase(
        `INSERT INTO public.bulletin_subscriptions (user_email, user_name, target_type, target_code)
         SELECT $1, $2, t.target_type, t.target_code
         FROM unnest($3::text[], $4::text[]) AS t(target_type, target_code)
         ON CONFLICT DO NOTHING`,
        [req.user.email, req.user.name || null, entries.map((entry) => entry.type), entries.map((entry) => entry.code)],
      );
    }
    await saveNotificationSettings(req.user.email, {emailEnabled, notifyEmail});

    return reply.code(200).send({
      code: 200,
      message: "Đăng ký nhận bản tin thành công",
      subscriptions: {
        ...groupSubscriptions(entries.map((entry) => ({target_type: entry.type, target_code: entry.code}))),
        emailEnabled,
        notifyEmail,
        accountEmail: req.user.email,
      },
    });
  } catch (error) {
    logger.error("SaveBulletinSubscriptions error:", error);
    return reply.code(500).send({code: 500, message: "Lỗi máy chủ"});
  }
};

// GET /bulletins?type=warning|forecast&targetType=salinity|iot|huyen&targetCode=...
// Chỉ trả bản tin của các điểm/trạm/huyện người dùng đã đăng ký; huyện gồm mọi điểm đo mặn, trạm IoT bên trong
const GetBulletins = async (req, reply) => {
  try {
    const type = req.query.type === "forecast" ? "forecast" : "warning";
    const {targetType, targetCode} = req.query;

    const subscriptions = await loadSubscriptions(req.user.email);
    const active =
      targetType && targetCode
        ? subscriptions.filter((row) => row.target_type === targetType && row.target_code === String(targetCode))
        : subscriptions;

    const allStations = await loadBulletinStations();
    const matches = (station) =>
      active.some((row) =>
        row.target_type === "huyen"
          ? station.maHuyen === row.target_code
          : row.target_type === station.type && row.target_code === station.code,
      );
    const stations = allStations.filter(matches);
    if (stations.length === 0) {
      return reply.code(200).send({type, total: 0, hasSubscriptions: subscriptions.length > 0, bulletins: []});
    }

    const observedColumns = allStations
      .filter((station) => station.type === "salinity" && station.hasObservedColumn)
      .map((station) => station.code);
    const [observedRows, iotDaily, iotHourly, waterLevels] = await Promise.all([
      loadObservedSalinityByDay(observedColumns),
      loadIotDaily(),
      loadIotHourly(),
      loadReferenceWaterLevels(),
    ]);
    const context = {stations: allStations, observedRows, iotDaily, iotHourly, waterLevels};

    const bulletins =
      type === "warning" ? buildWarningBulletins(stations, context) : await buildForecastBulletins(stations, context);
    bulletins.sort((left, right) => (left.issuedAt < right.issuedAt ? 1 : left.issuedAt > right.issuedAt ? -1 : 0));

    return reply.code(200).send({
      type,
      total: bulletins.length,
      hasSubscriptions: true,
      bulletins: bulletins.slice(0, MAX_BULLETINS),
    });
  } catch (error) {
    logger.error("GetBulletins error:", error);
    return reply.code(500).send({code: 500, message: "Lỗi máy chủ"});
  }
};

module.exports = {
  GetBulletinOptions,
  GetBulletinSubscriptions,
  SaveBulletinSubscriptions,
  GetBulletins,
  clearBulletinDataCache,
  // Dùng lại bởi services/bulletinMailService.js (cron gửi mail cảnh báo/dự báo)
  _internal: {
    TARGET_TYPES,
    HYDROLOGY_WINDOW_DAYS,
    FORECAST_ISSUED_AFTER,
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
    toNumber,
    round,
    addDays,
  },
};
