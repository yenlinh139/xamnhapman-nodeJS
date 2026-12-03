const nodemailer = require("nodemailer");

// Cấu hình mail dùng chung cho toàn bộ hệ thống (xác thực tài khoản, đặt lại mật khẩu, bản tin
// cảnh báo/dự báo xâm nhập mặn...). Dev dùng Mailtrap (sandbox), prod dùng Brevo - chọn bằng
// biến môi trường MAIL_PROVIDER, không cần đổi code.
const MAIL_PROVIDER_DEFAULTS = {
  // Gmail thường ổn định hơn với STARTTLS port 587 trong môi trường VPS/Docker.
  gmail: {host: "smtp.gmail.com", port: 587, secure: false},
  mailtrap: {host: "sandbox.smtp.mailtrap.io", port: 2525, secure: false},
  brevo: {host: "smtp-relay.brevo.com", port: 587, secure: false},
  sendgrid: {host: "smtp.sendgrid.net", port: 587, secure: false, user: "apikey"},
};

function getMailConfig() {
  const provider = String(process.env.MAIL_PROVIDER || "gmail")
    .trim()
    .toLowerCase();
  const defaults = MAIL_PROVIDER_DEFAULTS[provider] || MAIL_PROVIDER_DEFAULTS.gmail;

  const host = String(process.env.MAIL_HOST || defaults.host || "").trim();
  const port = Number(process.env.MAIL_PORT || defaults.port || 0);
  const secure = String(process.env.MAIL_SECURE || "").trim()
    ? String(process.env.MAIL_SECURE).toLowerCase() === "true"
    : Boolean(defaults.secure);
  const user = String(process.env.MAIL_USER || process.env.EMAIL || defaults.user || "").trim();
  const pass = String(process.env.MAIL_PASS || process.env.EMAIL_PASSWORD || "").trim();
  const from = String(process.env.MAIL_FROM || user || "noreply@xamnhapman.local").trim();

  return {provider, host, port, secure, user, pass, from};
}

function createTransporter() {
  const mailConfig = getMailConfig();
  const enableDebug =
    String(process.env.MAIL_DEBUG || "")
      .trim()
      .toLowerCase() === "true";

  return nodemailer.createTransport({
    host: mailConfig.host,
    port: mailConfig.port,
    secure: mailConfig.secure,
    requireTLS: !mailConfig.secure,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
    logger: enableDebug,
    debug: enableDebug,
    auth: {
      user: mailConfig.user,
      pass: mailConfig.pass,
    },
    tls: {
      minVersion: "TLSv1.2",
      servername: mailConfig.host,
    },
  });
}

function isEmailConfigured() {
  const mailConfig = getMailConfig();
  return Boolean(mailConfig.host && mailConfig.port && mailConfig.user && mailConfig.pass);
}

function sendEmail(to, subject, htmlContent) {
  if (!isEmailConfigured()) {
    throw new Error("Email service is not configured");
  }

  const mailConfig = getMailConfig();
  const transporter = createTransporter();
  const mailOptions = {
    from: mailConfig.from,
    to,
    subject,
    html: htmlContent,
  };

  return transporter.sendMail(mailOptions);
}

module.exports = {getMailConfig, createTransporter, isEmailConfigured, sendEmail};
