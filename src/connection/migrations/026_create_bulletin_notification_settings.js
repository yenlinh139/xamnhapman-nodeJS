// Cài đặt gửi email cho bản tin cảnh báo/dự báo XNM, tách riêng khỏi danh sách khu vực đăng ký
// (bulletin_subscriptions) vì đây là cấu hình chung của người dùng (bật/tắt, email nhận).
module.exports = {
  name: "026_create_bulletin_notification_settings",
  async up(QueryDatabase) {
    await QueryDatabase(`
      CREATE TABLE IF NOT EXISTS public.bulletin_notification_settings (
        user_email VARCHAR(255) PRIMARY KEY,
        email_enabled BOOLEAN NOT NULL DEFAULT TRUE,
        notify_email VARCHAR(255),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
  },
};
