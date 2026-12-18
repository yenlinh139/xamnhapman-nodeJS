// Dựng tiêu đề + nội dung HTML email bản tin cảnh báo/dự báo XNM, theo đúng nội dung bản tin
// hiển thị trên web (xem frontend/src/pages/bulletin/Bulletins.jsx - hydrologyLines/peakText/
// currentXnmText/forecastXnmText/bulletinSections) nhưng dựng phía server để gửi mail.
const VN_TIME_ZONE = "Asia/Ho_Chi_Minh";

const formatNumber = (value) => Number(value).toLocaleString("vi-VN", {minimumFractionDigits: 2, maximumFractionDigits: 2});

// "2026-08-21" -> "21/08/2026"
const formatDMY = (day) => {
  const matched = String(day).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return matched ? `${matched[3]}/${matched[2]}/${matched[1]}` : String(day);
};

const toVNParts = (value) => {
  const withOffset = /([+-]\d{2}:\d{2}|Z)$/.test(String(value)) ? value : `${value}+07:00`;
  const date = new Date(withOffset);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: VN_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
};

const formatVNDate = (value) => {
  const {day, month, year} = toVNParts(value);
  return `${day}/${month}/${year}`;
};

const formatVNHour = (value) => {
  const {hour, minute} = toVNParts(value);
  return `${hour}:${minute}`;
};

const timeText = (time) => (String(time).length <= 10 ? formatDMY(time) : `${formatVNHour(time)} ${formatVNDate(time)}`);

const issuedText = (bulletin) =>
  bulletin.issuedResolution === "day"
    ? formatDMY(bulletin.issuedAt)
    : `${formatVNHour(bulletin.issuedAt)} ${formatVNDate(bulletin.issuedAt)}`;

const hydrologyLines = (bulletin) => {
  const intro = bulletin.hydrologyWindow
    ? `Trong 7 ngày qua từ ${formatDMY(bulletin.hydrologyWindow.start)} đến ngày ${formatDMY(bulletin.hydrologyWindow.end)}, diễn biến mực nước tại các trạm như sau:`
    : null;
  const lines =
    bulletin.hydrology.length === 0
      ? ["Chưa có số liệu mực nước trong 7 ngày qua"]
      : bulletin.hydrology.map(
          (item) =>
            `${item.name}: trung bình ${formatNumber(item.mean)} ${item.unit}, lớn nhất ${formatNumber(item.max)} ${item.unit}, nhỏ nhất ${formatNumber(item.min)} ${item.unit}`,
        );
  return intro ? [intro, ...lines] : lines;
};

const peakText = (peak) => (peak ? `${formatNumber(peak.value)} ‰ (${timeText(peak.time)})` : "Chưa có số liệu");

const currentXnmText = (bulletin) => {
  if (!bulletin.current || !bulletin.hydrologyWindow) {
    return "Chưa có số liệu độ mặn quan trắc trong 7 ngày qua";
  }
  const {start, end} = bulletin.hydrologyWindow;
  const days = bulletin.current.days.map(formatDMY).join(", ");
  return `Trong 7 ngày qua từ ${formatDMY(start)} đến ngày ${formatDMY(end)}, độ mặn tại điểm đo đạt giá trị lớn nhất là ${formatNumber(bulletin.current.value)} ‰ (ghi nhận vào ngày ${days})`;
};

const groupTimesByDayArray = (times) => {
  const groups = [];
  times.forEach((time) => {
    const day = formatVNDate(time);
    const hour = formatVNHour(time);
    const lastGroup = groups[groups.length - 1];
    if (lastGroup && lastGroup.day === day) lastGroup.hours.push(hour);
    else groups.push({day, hours: [hour]});
  });
  return groups;
};

const groupTimesByDay = (times) =>
  groupTimesByDayArray(times)
    .map((group) => `${group.hours.join(", ")} ${group.day}`)
    .join("; ");

// Mốc giờ lớn nhất lặp lại CẢ NGÀY (00:00, 02:00, ..., 22:00 - đúng 12 mốc/2h) thì rút gọn thành
// "00:00–22:00 (mỗi 2 giờ)" cho dễ đọc; chỉ áp dụng khi dữ liệu thực sự đủ 12 mốc trong 1 ngày,
// không suy diễn từ mốc đầu/cuối - các trường hợp khác vẫn liệt kê đầy đủ như cũ.
const EVERY_2H_MARKS = [
  "00:00",
  "02:00",
  "04:00",
  "06:00",
  "08:00",
  "10:00",
  "12:00",
  "14:00",
  "16:00",
  "18:00",
  "20:00",
  "22:00",
];
const compactPeakTimesText = (times) => {
  const groups = groupTimesByDayArray(times);
  if (
    groups.length === 1 &&
    groups[0].hours.length === EVERY_2H_MARKS.length &&
    groups[0].hours.every((hour, index) => hour === EVERY_2H_MARKS[index])
  ) {
    return `00:00–22:00 (mỗi 2 giờ), ngày ${groups[0].day}`;
  }
  return groupTimesByDay(times);
};

// Ngày (hoặc khoảng ngày) đạt độ mặn cực đại, dùng cho bảng so sánh - gọn hơn liệt kê đầy đủ giờ
const peakDayRangeText = (times) => {
  const days = [...new Set(times.map(formatVNDate))];
  return days.length === 1 ? days[0] : `${days[0]} - ${days[days.length - 1]}`;
};

const forecastXnmText = (bulletin) => {
  if (!bulletin.forecast || !bulletin.forecastWindow) return "Chưa có số liệu dự báo độ mặn";
  const {start, end} = bulletin.forecastWindow;
  const times = groupTimesByDay(bulletin.forecast.times);
  return `Trong thời gian tới từ ${formatDMY(start)} đến ngày ${formatDMY(end)}, độ mặn tại điểm đo dự báo đạt giá trị lớn nhất là ${formatNumber(bulletin.forecast.value)} ‰ (ghi nhận vào lúc ${times})`;
};

const sectionsOf = (bulletin) => [
  {title: "Hiện trạng thủy văn (7 ngày qua)", lines: hydrologyLines(bulletin)},
  ...(bulletin.type === "forecast"
    ? [
        {title: "Hiện trạng xâm nhập mặn (7 ngày qua)", lines: [currentXnmText(bulletin)]},
        {title: "Dự báo xâm nhập mặn", lines: [forecastXnmText(bulletin)]},
      ]
    : [{title: "Độ mặn quan trắc", lines: [peakText(bulletin.observed)]}]),
  {
    title: "Cảnh báo cấp độ rủi ro thiên tai do xâm nhập mặn",
    lines: [`${bulletin.risk.label} (dựa trên ${bulletin.type === "forecast" ? "độ mặn dự báo lớn nhất" : "độ mặn quan trắc"})`],
  },
  {title: "Thời gian ban hành bản tin", lines: [issuedText(bulletin)]},
];

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

const stationLabel = (bulletin) => `${bulletin.stationType === "iot" ? "Trạm IoT" : "Điểm đo mặn"} ${bulletin.stationName}`;

// "2026-12-03" -> "ngày 03/12/2026" (cảnh báo), hoặc {start, end} -> "từ ngày ... đến ngày ..." (dự báo)
const mailSubject = (bulletin) =>
  bulletin.type === "forecast"
    ? `Bản tin dự báo xâm nhập mặn tại TP. Hồ Chí Minh (từ ngày ${formatDMY(bulletin.forecastWindow.start)} đến ngày ${formatDMY(bulletin.forecastWindow.end)})`
    : `Bản tin cảnh báo xâm nhập mặn tại TP. Hồ Chí Minh (ngày ${formatDMY(bulletin.observed.time)})`;

const mailHtml = (bulletin) => {
  const sections = sectionsOf(bulletin);
  return `<!doctype html>
<html lang="vi"><body style="font-family: 'Segoe UI', Arial, sans-serif; color: #1f2937; margin: 0; padding: 24px; background: #f3f4f6;">
  <div style="max-width: 640px; margin: 0 auto; background: #fff; padding: 24px; border-radius: 8px;">
    <h2 style="margin-top: 0;">${escapeHtml(bulletin.title)}</h2>
    <p style="color: #6b7280; margin-top: -8px;">Vị trí: ${escapeHtml(stationLabel(bulletin))} ${
      bulletin.tenHuyen ? `- Khu vực: ${escapeHtml(bulletin.tenHuyen)}` : ""
    }</p>
    ${sections
      .map(
        (section) => `
      <h4 style="margin-bottom: 4px;">${escapeHtml(section.title)}</h4>
      <ul style="margin-top: 0;">${section.lines.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>
    `,
      )
      .join("")}
    <p style="color: #9ca3af; font-size: 12px; margin-top: 24px;">
      Đây là email tự động từ hệ thống WebGIS xâm nhập mặn TP. Hồ Chí Minh. Để thay đổi hoặc hủy đăng ký nhận
      bản tin, vui lòng vào mục "Đăng kí nhận bản tin" trên trang Bản tin của hệ thống.
    </p>
  </div>
</body></html>`;
};

// Dự báo nhiều trạm CÙNG LOẠI (toàn bộ điểm đo mặn hoặc toàn bộ trạm IoT) cho 1 người nhận: gộp
// vào 1 mail duy nhất, mỗi trạm 1 khối riêng - gửi riêng mail cho từng loại trạm để không trộn lẫn
// 2 mạng lưới quan trắc khác nhau (xem checkAndSendForecastMails). Subject lấy khoảng ngày sớm
// nhất -> muộn nhất trong số các trạm (thường trùng nhau vì cùng 1 lượt dự báo).
const groupLabelOf = (bulletins) => (bulletins[0].stationType === "iot" ? "Trạm IoT" : "Điểm đo mặn");

// Viết thường để chèn giữa câu nhưng giữ nguyên "IoT" (không hạ thành "iot" như .toLowerCase()).
const groupLabelLowerOf = (bulletins) => (bulletins[0].stationType === "iot" ? "trạm IoT" : "điểm đo mặn");

const mailSubjectCombined = (bulletins) => {
  const starts = bulletins.map((bulletin) => bulletin.forecastWindow.start).sort();
  const ends = bulletins.map((bulletin) => bulletin.forecastWindow.end).sort();
  return `Bản tin dự báo xâm nhập mặn tại TP. Hồ Chí Minh - ${groupLabelOf(bulletins)} (từ ngày ${formatDMY(starts[0])} đến ngày ${formatDMY(ends[ends.length - 1])})`;
};

// Mức rủi ro cao nhất trong số các trạm - null (khuyết số liệu) luôn thấp hơn mọi mức có số liệu
const highestRisk = (bulletins) =>
  bulletins.reduce(
    (best, bulletin) =>
      best === null || (bulletin.risk.level !== null && bulletin.risk.level > best.level) ? bulletin.risk : best,
    null,
  );

const maxForecastBulletin = (bulletins) =>
  bulletins.reduce((best, bulletin) => (bulletin.forecast.value > best.forecast.value ? bulletin : best));

// Gộp các dòng "Hiện trạng thủy văn" của mọi trạm, bỏ trùng lặp (các trạm IoT trong cùng khu vực
// thường dùng chung trạm mực nước tham chiếu nên phần lớn nội dung giống hệt nhau)
const combinedHydrologyLines = (bulletins) => {
  const seen = new Set();
  const lines = [];
  bulletins.forEach((bulletin) => {
    hydrologyLines(bulletin).forEach((line) => {
      if (seen.has(line)) return;
      seen.add(line);
      lines.push(line);
    });
  });
  return lines;
};

const statCard = (value, label) => `
  <td style="padding: 12px; text-align: center; border: 1px solid #e5e7eb;">
    <div style="font-size: 20px; font-weight: 700; color: #111827;">${escapeHtml(value)}</div>
    <div style="font-size: 12px; color: #6b7280; margin-top: 2px;">${escapeHtml(label)}</div>
  </td>`;

// Màu theo cấp rủi ro: null (khuyết số liệu) xám, 0 xanh lá, 1 vàng, 2 cam, 3 đỏ
const RISK_COLORS = {
  null: {bg: "#f3f4f6", text: "#6b7280"},
  0: {bg: "#dcfce7", text: "#15803d"},
  1: {bg: "#fef9c3", text: "#a16207"},
  2: {bg: "#ffedd5", text: "#c2410c"},
  3: {bg: "#fee2e2", text: "#b91c1c"},
};
const riskColorOf = (level) => RISK_COLORS[level] ?? RISK_COLORS.null;

// Chip màu hiển thị nhãn cảnh báo - dùng trong thẻ tổng quan, bảng so sánh, chi tiết từng trạm
const riskBadge = (risk) => {
  const {bg, text} = riskColorOf(risk.level);
  return `<span style="display: inline-block; padding: 2px 10px; border-radius: 999px; background: ${bg}; color: ${text}; font-weight: 600; font-size: 13px;">${escapeHtml(
    risk.label,
  )}</span>`;
};

const mailHtmlCombined = (bulletins) => {
  const [first] = bulletins;
  const groupLabel = groupLabelOf(bulletins);
  const starts = bulletins.map((bulletin) => bulletin.forecastWindow.start).sort();
  const ends = bulletins.map((bulletin) => bulletin.forecastWindow.end).sort();
  const maxBulletin = maxForecastBulletin(bulletins);
  const topRisk = highestRisk(bulletins);

  const riskCard = `
  <td style="padding: 12px; text-align: center; border: 1px solid #e5e7eb;">
    <div style="margin-top: 2px;">${riskBadge(topRisk || {level: null, label: "Khuyết số liệu"})}</div>
    <div style="font-size: 12px; color: #6b7280; margin-top: 6px;">Cảnh báo cao nhất</div>
  </td>`;

  const overviewRow = `
    <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;" cellpadding="0" cellspacing="0">
      <tr>
        ${statCard(`${formatNumber(maxBulletin.forecast.value)} ‰`, `Độ mặn dự báo lớn nhất (${maxBulletin.stationName})`)}
        ${statCard(bulletins.length, `${groupLabel} theo dõi`)}
        ${statCard(`${formatDMY(starts[0])} - ${formatDMY(ends[ends.length - 1])}`, "Thời gian dự báo")}
        ${riskCard}
      </tr>
    </table>`;

  const comparisonTable = `
    <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 14px;" cellpadding="8" cellspacing="0">
      <thead>
        <tr style="background: #f3f4f6;">
          <th style="text-align: left; border: 1px solid #e5e7eb;">${escapeHtml(groupLabel)}</th>
          <th style="text-align: left; border: 1px solid #e5e7eb;">Độ mặn cực đại</th>
          <th style="text-align: left; border: 1px solid #e5e7eb;">Ngày cực đại</th>
          <th style="text-align: left; border: 1px solid #e5e7eb;">Cảnh báo</th>
        </tr>
      </thead>
      <tbody>
        ${bulletins
          .map(
            (bulletin) => `
        <tr>
          <td style="border: 1px solid #e5e7eb;">${escapeHtml(bulletin.stationName)}</td>
          <td style="border: 1px solid #e5e7eb;">${escapeHtml(formatNumber(bulletin.forecast.value))} ‰</td>
          <td style="border: 1px solid #e5e7eb;">${escapeHtml(peakDayRangeText(bulletin.forecast.times))}</td>
          <td style="border: 1px solid #e5e7eb;">${riskBadge(bulletin.risk)}</td>
        </tr>`,
          )
          .join("")}
      </tbody>
    </table>`;

  const hydrologySection = `
    <h3 style="margin-bottom: 4px;">III. Hiện trạng thủy văn chung (7 ngày qua)</h3>
    <ul style="margin-top: 0;">${combinedHydrologyLines(bulletins)
      .map((line) => `<li>${escapeHtml(line)}</li>`)
      .join("")}</ul>`;

  const stationDetails = bulletins
    .map(
      (bulletin, index) => `
    <div style="margin-top: 16px; padding: 12px; border: 1px solid #e5e7eb; border-left: 4px solid ${riskColorOf(bulletin.risk.level).text}; border-radius: 6px;">
      <h4 style="margin: 0 0 4px;">${String(index + 1).padStart(2, "0")}. ${escapeHtml(bulletin.stationName)}</h4>
      <p style="color: #6b7280; margin: 0 0 8px;">${bulletin.tenHuyen ? `Khu vực: ${escapeHtml(bulletin.tenHuyen)}` : ""}</p>
      <ul style="margin: 0; padding-left: 20px;">
        <li>Độ mặn dự báo lớn nhất: <strong>${escapeHtml(formatNumber(bulletin.forecast.value))} ‰</strong></li>
        <li>Thời điểm dự báo đạt cực đại: ${escapeHtml(compactPeakTimesText(bulletin.forecast.times))}</li>
        <li>Độ mặn quan trắc (7 ngày qua): ${escapeHtml(currentXnmText(bulletin))}</li>
        <li>Cảnh báo: ${riskBadge(bulletin.risk)} (dựa trên độ mặn dự báo lớn nhất)</li>
      </ul>
    </div>`,
    )
    .join("");

  return `<!doctype html>
<html lang="vi"><body style="font-family: 'Segoe UI', Arial, sans-serif; color: #1f2937; margin: 0; padding: 24px; background: #f3f4f6;">
  <div style="max-width: 680px; margin: 0 auto; background: #fff; padding: 24px; border-radius: 8px;">
    <h2 style="margin: 0 0 4px;">Bản tin dự báo xâm nhập mặn tại TP. Hồ Chí Minh</h2>
    <p style="color: #6b7280; margin: 0 0 20px;">Bản tin tổng hợp - Ban hành: ${escapeHtml(issuedText(first))}</p>

    <h3 style="margin-bottom: 4px;">I. Tổng quan dự báo</h3>
    ${overviewRow}

    <h3 style="margin-bottom: 4px;">II. Bảng so sánh các trạm</h3>
    ${comparisonTable}

    ${hydrologySection}

    <h3 style="margin: 20px 0 4px;">IV. Chi tiết dự báo theo từng ${escapeHtml(groupLabelLowerOf(bulletins))}</h3>
    ${stationDetails}

    <p style="color: #9ca3af; font-size: 12px; margin-top: 24px;">
      Đây là email tự động từ hệ thống WebGIS xâm nhập mặn TP. Hồ Chí Minh. Để thay đổi hoặc hủy đăng ký nhận
      bản tin, vui lòng vào mục "Đăng kí nhận bản tin" trên trang Bản tin của hệ thống.
    </p>
  </div>
</body></html>`;
};

module.exports = {
  mailSubject,
  mailHtml,
  mailSubjectCombined,
  mailHtmlCombined,
  // Dùng lại bởi services/iotEscalationMailContent.js (mail cảnh báo tăng/giảm cấp trạm IoT)
  formatNumber,
  formatDMY,
  formatVNDate,
  formatVNHour,
  hydrologyLines,
  escapeHtml,
  statCard,
  riskColorOf,
  riskBadge,
};
