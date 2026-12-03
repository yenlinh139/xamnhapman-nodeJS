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

const groupTimesByDay = (times) => {
  const groups = [];
  times.forEach((time) => {
    const day = formatVNDate(time);
    const hour = formatVNHour(time);
    const lastGroup = groups[groups.length - 1];
    if (lastGroup && lastGroup.day === day) lastGroup.hours.push(hour);
    else groups.push({day, hours: [hour]});
  });
  return groups.map((group) => `${group.hours.join(", ")} ${group.day}`).join("; ");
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

module.exports = {mailSubject, mailHtml};
