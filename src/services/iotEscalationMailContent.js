// Dựng tiêu đề + nội dung HTML cho mail cảnh báo THEO DÕI THAY ĐỔI CẤP RỦI RO của trạm IoT (khác
// với bulletinMailContent.js - vốn chỉ gửi 1 mail/ngày khi độ mặn đạt ngưỡng, không phân biệt
// khởi phát/tăng/giảm/hết cấp). 4 trường hợp đơn trạm + nhóm theo loại biến động - xem thiết kế
// (slide "Mẫu nội dung Email bản tin cảnh báo XNM") do người dùng cung cấp.
//
// Đơn giản hoá so với slide: bảng tổng quan dùng 1 mẫu CHUNG 5 cột (Trạm đo/Khu vực/Trạng thái/
// Cấp độ rủi ro/Độ mặn) cho MỌI mail nhiều trạm (cùng loại biến động hay hỗn hợp) thay vì 1 bảng
// riêng cho từng case - slide case 5 (hỗn hợp) vốn đã dùng đúng mẫu bảng này nên không mất thông
// tin, chỉ gọn code hơn.
const {
  formatNumber,
  formatVNDate,
  formatVNHour,
  hydrologyLines,
  escapeHtml,
  riskColorOf,
  riskBadge,
} = require("./bulletinMailContent");

const timeText = (isoTime) => `${formatVNHour(isoTime)} ${formatVNDate(isoTime)}`;

// "2 ngày 5 giờ" (làm tròn xuống giờ) - dùng cho tổng kết đợt cảnh báo (case Hết cảnh báo)
const formatDurationVN = (startIso, endIso) => {
  const ms = new Date(endIso).getTime() - new Date(startIso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "";
  const totalHours = Math.floor(ms / (3600 * 1000));
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  return days > 0 ? `${days} ngày ${hours} giờ` : `${hours} giờ`;
};

const TYPE_META = {
  new: {groupTitle: "Nhóm bắt đầu xuất hiện rủi ro", short: "Cảnh báo mới"},
  escalate: {groupTitle: "Nhóm tăng cấp rủi ro", short: "Tăng cấp"},
  deescalate: {groupTitle: "Nhóm giảm cấp rủi ro", short: "Giảm cấp"},
  end: {groupTitle: "Nhóm kết thúc cảnh báo", short: "Hết cảnh báo"},
};

// Dòng "Trạng thái" đầu mail - nêu rõ cấp cũ -> cấp mới với 2 loại tăng/giảm cấp thay vì chỉ ghi
// chung chung, khớp đúng mẫu trong slide thiết kế.
const statusTextOf = (transition) => {
  switch (transition.type) {
    case "new":
      return "Bắt đầu xuất hiện rủi ro xâm nhập mặn";
    case "escalate":
      return `Tăng cấp độ rủi ro (từ Cấp ${transition.prevLevel} lên Cấp ${transition.level})`;
    case "deescalate":
      return `Giảm cấp độ rủi ro (từ Cấp ${transition.prevLevel} xuống Cấp ${transition.level})`;
    case "end":
    default:
      return "Kết thúc đợt cảnh báo (về mức Bình thường)";
  }
};

// Khối "Hiện trạng thủy văn (7 ngày qua)" dùng chung cho mọi loại mail (đơn/nhóm) - dòng đầu của
// hydrologyLines() đã tự nêu rõ khoảng ngày nên không lặp lại ở tiêu đề.
const hydrologyBlock = (transition) => {
  const lines = hydrologyLines({hydrology: transition.hydrology, hydrologyWindow: transition.hydrologyWindow});
  return `
    <h4 style="margin-bottom: 4px;">Hiện trạng thủy văn (7 ngày qua)</h4>
    <ul style="margin-top: 0;">${lines.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>`;
};

// Danh sách bullet "1. Cảnh báo cấp độ rủi ro ..." / "2. Độ mặn quan trắc ..." (và mục 2 riêng cho
// case Hết cảnh báo) dùng cho cả mail đơn trạm và từng khối chi tiết trong mail nhóm.
const riskAndValueLines = (transition) => {
  const {type} = transition;
  if (type === "end") {
    return [
      {
        title: "1. Đánh giá rủi ro thiên tai",
        items: ["Hết rủi ro xâm nhập mặn. Độ mặn đã duy trì dưới ngưỡng cảnh báo Cấp 1."],
      },
      {
        title: "2. Tổng kết đợt xâm nhập mặn vừa qua",
        items: [
          `Thời gian đợt cảnh báo: Từ ${timeText(transition.episodeStart)} đến ${timeText(transition.time)} (kéo dài ${formatDurationVN(
            transition.episodeStart,
            transition.time,
          )}).`,
          `Cấp độ rủi ro cao nhất: Cấp ${transition.peakLevel} | Đỉnh mặn lớn nhất: ${formatNumber(transition.peakValue)} ‰ (lúc ${timeText(
            transition.peakTime,
          )}).`,
          `Độ mặn quan trắc hiện tại (${timeText(transition.time)}): ${formatNumber(transition.value)} ‰.`,
        ],
      },
    ];
  }

  const riskLine =
    type === "new"
      ? `Rủi ro cấp ${transition.level} (dựa trên độ mặn quan trắc).`
      : `Rủi ro cấp ${transition.level} (${type === "escalate" ? "tăng" : "giảm"} từ Cấp ${transition.prevLevel} ghi nhận lúc ${timeText(
          transition.prevTime,
        )}).`;

  return [
    {title: "1. Cảnh báo cấp độ rủi ro thiên tai", items: [riskLine]},
    {title: "2. Độ mặn quan trắc", items: [`${formatNumber(transition.value)} ‰ (${timeText(transition.time)})`]},
  ];
};

const renderSections = (sections) =>
  sections
    .map(
      (section) => `
    <h4 style="margin-bottom: 4px;">${escapeHtml(section.title)}</h4>
    <ul style="margin-top: 0;">${section.items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`,
    )
    .join("");

const mailShell = (title, bodyHtml) => `<!doctype html>
<html lang="vi"><body style="font-family: 'Segoe UI', Arial, sans-serif; color: #1f2937; margin: 0; padding: 24px; background: #f3f4f6;">
  <div style="max-width: 680px; margin: 0 auto; background: #fff; padding: 24px; border-radius: 8px;">
    <h2 style="margin-top: 0;">${escapeHtml(title)}</h2>
    ${bodyHtml}
    <p style="color: #9ca3af; font-size: 12px; margin-top: 24px;">
      Đây là email tự động từ hệ thống WebGIS xâm nhập mặn TP. Hồ Chí Minh. Để thay đổi hoặc hủy đăng ký nhận
      bản tin, vui lòng vào mục "Đăng kí nhận bản tin" trên trang Bản tin của hệ thống.
    </p>
  </div>
</body></html>`;

// ---- Mail 1 trạm (Trường hợp 1-4 đơn trạm) ----

const SINGLE_SUBJECT = {
  new: (t) => `[CẢNH BÁO MỚI - CẤP ${t.level}] Xâm nhập mặn tại ${t.station.name} (${t.station.khuVuc}) – ${timeText(t.time)}`,
  escalate: (t) =>
    `[KHẨN - TĂNG CẤP ${t.prevLevel} → ${t.level}] Xâm nhập mặn tại ${t.station.name} (${t.station.khuVuc}) – ${timeText(t.time)}`,
  deescalate: (t) =>
    `[GIẢM CẤP ${t.prevLevel} → ${t.level}] Xâm nhập mặn tại ${t.station.name} (${t.station.khuVuc}) – ${timeText(t.time)}`,
  end: (t) =>
    `[HẾT CẢNH BÁO] Xâm nhập mặn tại ${t.station.name} (${t.station.khuVuc}) trở về mức bình thường – ${timeText(t.time)}`,
};

const buildSingleStationMail = (transition) => {
  const titlePrefix = {
    new: "TIN CẢNH BÁO",
    escalate: "TIN NÂNG CẤP CẢNH BÁO",
    deescalate: "TIN GIẢM CẤP CẢNH BÁO",
    end: "TIN KẾT THÚC CẢNH BÁO",
  }[transition.type];
  const sections = [
    {title: "Khu vực", items: [transition.station.khuVuc]},
    {title: "Trạng thái", items: [statusTextOf(transition)]},
    {title: "Thời gian ban hành", items: [timeText(transition.time)]},
  ];
  const body = `
    <p style="color: #6b7280; margin-top: -8px;"><strong>${titlePrefix} XNM TẠI ${escapeHtml(transition.station.name.toUpperCase())}</strong></p>
    ${renderSections(sections)}
    ${renderSections(riskAndValueLines(transition))}
    ${hydrologyBlock(transition)}`;

  return {
    subject: SINGLE_SUBJECT[transition.type](transition),
    html: mailShell(`Xâm nhập mặn tại ${transition.station.name} (${transition.station.khuVuc})`, body),
  };
};

// ---- Mail nhiều trạm CÙNG 1 loại biến động hoặc HỖN HỢP ----

const maxLevelOf = (transitions) => Math.max(...transitions.map((t) => t.level ?? 0));

const GROUPED_SUBJECT = {
  new: (ts) =>
    `[CẢNH BÁO MỚI - TỐI ĐA CẤP ${maxLevelOf(ts)}] Xâm nhập mặn tại ${ts.length} trạm (${ts.map((t) => t.station.name).join(", ")}) – ${timeText(ts[0].time)}`,
  escalate: (ts) =>
    `[KHẨN - TĂNG CẤP ĐẾN CẤP ${maxLevelOf(ts)}] Xâm nhập mặn tại ${ts.length} trạm (${ts.map((t) => t.station.name).join(", ")}) – ${timeText(
      ts[0].time,
    )}`,
  deescalate: (ts) =>
    `[GIẢM CẤP] Xâm nhập mặn tại ${ts.length} trạm (${ts.map((t) => t.station.name).join(", ")}) – ${timeText(ts[0].time)}`,
  end: (ts) =>
    `[HẾT CẢNH BÁO] Xâm nhập mặn tại ${ts.length} trạm (${ts.map((t) => t.station.name).join(", ")}) trở về mức bình thường – ${timeText(
      ts[0].time,
    )}`,
};

// 1 dòng trong bảng tổng quan - dùng chung cho mail cùng loại và mail hỗn hợp
const overviewRow = (transition) => {
  const riskInfo =
    transition.type === "end"
      ? {level: 0, label: "Bình thường"}
      : {level: transition.level, label: `Rủi ro cấp ${transition.level}`};
  return `
    <tr>
      <td style="border: 1px solid #e5e7eb;">${escapeHtml(transition.station.name)}</td>
      <td style="border: 1px solid #e5e7eb;">${escapeHtml(transition.station.khuVuc)}</td>
      <td style="border: 1px solid #e5e7eb;">${escapeHtml(TYPE_META[transition.type].short)}</td>
      <td style="border: 1px solid #e5e7eb;">${riskBadge(riskInfo)}</td>
      <td style="border: 1px solid #e5e7eb;">${escapeHtml(formatNumber(transition.value))} ‰</td>
    </tr>`;
};

const overviewTable = (transitions) => `
  <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 14px;" cellpadding="8" cellspacing="0">
    <thead>
      <tr style="background: #f3f4f6;">
        <th style="text-align: left; border: 1px solid #e5e7eb;">Trạm đo</th>
        <th style="text-align: left; border: 1px solid #e5e7eb;">Khu vực</th>
        <th style="text-align: left; border: 1px solid #e5e7eb;">Trạng thái</th>
        <th style="text-align: left; border: 1px solid #e5e7eb;">Cấp độ rủi ro</th>
        <th style="text-align: left; border: 1px solid #e5e7eb;">Độ mặn</th>
      </tr>
    </thead>
    <tbody>${transitions.map(overviewRow).join("")}</tbody>
  </table>`;

// Khối chi tiết 1 trạm bên trong mail nhóm (số thứ tự + tên trạm + các dòng rủi ro/giá trị + thủy văn)
const stationDetailBlock = (transition, index) => `
  <div style="margin-top: 16px; padding: 12px; border: 1px solid #e5e7eb; border-left: 4px solid ${
    riskColorOf(transition.type === "end" ? 0 : transition.level).text
  }; border-radius: 6px;">
    <h4 style="margin: 0 0 4px;">${String(index + 1).padStart(2, "0")}. ${escapeHtml(transition.station.name)} (${escapeHtml(
      transition.station.khuVuc,
    )})</h4>
    ${renderSections(riskAndValueLines(transition))}
    ${hydrologyBlock(transition)}
  </div>`;

// Mail nhiều trạm CÙNG 1 loại biến động (vd tất cả cùng Tăng cấp)
const buildGroupedSameTypeMail = (type, transitions) => {
  const body = `
    <p style="color: #6b7280; margin-top: -8px;">
      <strong>TIN TỔNG HỢP ${TYPE_META[type].short.toUpperCase()} CẢNH BÁO XNM TẠI ${transitions.length} TRẠM</strong>
    </p>
    <p style="color: #6b7280; margin: 0 0 12px;">Trạng thái chung: ${statusTextOf(transitions[0])}. Thời gian ban hành: ${timeText(
      transitions[0].time,
    )}</p>
    <h3 style="margin-bottom: 4px;">1. Bảng tóm tắt (${timeText(transitions[0].time)})</h3>
    ${overviewTable(transitions)}
    <h3 style="margin-bottom: 4px;">2. Chi tiết theo từng trạm</h3>
    ${transitions.map(stationDetailBlock).join("")}`;

  return {
    subject: GROUPED_SUBJECT[type](transitions),
    html: mailShell(`Biến động xâm nhập mặn tại ${transitions.length} trạm IoT`, body),
  };
};

// Mail nhiều trạm HỖN HỢP nhiều loại biến động trong cùng 1 đợt quét (Trường hợp 5) - ẩn/hiện khối
// theo nhóm trạng thái, nhóm nào không có trạm thì không render.
const buildMixedMail = (transitions) => {
  const hasEscalateLike = transitions.some((t) => t.type === "new" || t.type === "escalate");
  const groupOf = (type) => transitions.filter((t) => t.type === type);
  const groups = [
    {type: "escalate", list: groupOf("escalate")},
    {type: "new", list: groupOf("new")},
    {type: "deescalate", list: groupOf("deescalate")},
    {type: "end", list: groupOf("end")},
  ].filter((group) => group.list.length > 0);

  const soTangMoi = groupOf("new").length + groupOf("escalate").length;
  const soGiamHet = groupOf("deescalate").length + groupOf("end").length;
  const subject = hasEscalateLike
    ? `[CẢNH BÁO XNM - CAO NHẤT CẤP ${maxLevelOf([...groupOf("new"), ...groupOf("escalate")])}] Biến động tại ${
        transitions.length
      } trạm (${soTangMoi} tăng/mới, ${soGiamHet} giảm/hết) – ${timeText(transitions[0].time)}`
    : `[CẬP NHẬT XNM - GIẢM RỦI RO] Biến động tại ${transitions.length} trạm (${groupOf("deescalate").length} giảm cấp, ${
        groupOf("end").length
      } hết cảnh báo) – ${timeText(transitions[0].time)}`;

  const body = `
    <p style="color: #6b7280; margin-top: -8px;">
      <strong>TIN TỔNG HỢP BIẾN ĐỘNG XÂM NHẬP MẶN TẠI ${transitions.length} TRẠM</strong>
    </p>
    <p style="color: #6b7280; margin: 0 0 12px;">Thời gian ban hành: ${timeText(transitions[0].time)}</p>
    <h3 style="margin-bottom: 4px;">1. Bảng tổng quan nhanh (${timeText(transitions[0].time)})</h3>
    ${overviewTable(transitions)}
    <h3 style="margin: 20px 0 4px;">2. Chi tiết diễn biến theo nhóm trạng thái</h3>
    ${groups
      .map(
        (group) => `
      <h4 style="margin: 12px 0 4px;">${escapeHtml(TYPE_META[group.type].groupTitle)} (${group.list.length} trạm)</h4>
      ${group.list.map(stationDetailBlock).join("")}`,
      )
      .join("")}`;

  return {subject, html: mailShell(`Biến động xâm nhập mặn tại ${transitions.length} trạm IoT`, body)};
};

// Điểm vào duy nhất: nhận mọi transition của 1 người nhận trong cùng 1 đợt quét, tự chọn mẫu phù hợp
const buildIotEscalationMail = (transitions) => {
  if (transitions.length === 1) return buildSingleStationMail(transitions[0]);

  const types = new Set(transitions.map((t) => t.type));
  if (types.size === 1) return buildGroupedSameTypeMail(transitions[0].type, transitions);
  return buildMixedMail(transitions);
};

module.exports = {buildIotEscalationMail};
