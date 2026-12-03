// Ghi lại các bản tin (cảnh báo/dự báo) đã gửi mail cho từng người dùng, để cron không gửi
// trùng - bulletin_id khớp định dạng id dựng trong bulletin.controller.js
// (vd "warning:iot:CAH_IoT:2026-11-20", "forecast:salinity:MNB:<run_id>").
module.exports = {
  name: "027_create_bulletin_mail_log",
  async up(QueryDatabase) {
    await QueryDatabase(`
      CREATE TABLE IF NOT EXISTS public.bulletin_mail_log (
        id SERIAL PRIMARY KEY,
        user_email VARCHAR(255) NOT NULL,
        bulletin_id VARCHAR(255) NOT NULL,
        mail_type VARCHAR(20) NOT NULL CHECK (mail_type IN ('warning', 'forecast')),
        sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (user_email, bulletin_id)
      );
    `);
  },
};
