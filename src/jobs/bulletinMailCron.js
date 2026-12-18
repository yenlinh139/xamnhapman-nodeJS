const cron = require("node-cron");
const bulletinMailService = require("../services/bulletinMailService");
const iotEscalationMailService = require("../services/iotEscalationMailService");

/**
 * Bulletin Mail Cron Job
 * - Cảnh báo: quét mỗi 15 phút (cho phép trễ tới 1 giờ so với thời điểm quan trắc thực tế) -
 *   mốc quan trắc gần hiện tại nhất của từng trạm đạt rủi ro cấp 1 trở lên thì gửi mail.
 * - Dự báo: có lượt dự báo mới cho trạm nào thì gửi mail liệt kê các mốc dự báo trong tương lai.
 *   DANG TEST: quét mỗi 30 phút (0 7 * * * -> giống lịch sync) để tiện kiểm thử nhiều lần/ngày;
 *   sau khi test xong phải trả lại lịch "0 7 * * *" (1 lần/ngày lúc 7h VN). Việc quét thường xuyên
 *   vẫn an toàn vì checkAndSendForecastMails chống gửi trùng theo run_id qua bulletin_mail_log.
 */
class BulletinMailCron {
  constructor() {
    this.logger = require("../loggers/loggers.config");
    this.isWarningRunning = false;
    this.isForecastRunning = false;
    this.warningTask = null;
    this.forecastTask = null;
    this.pendingWarningTimer = null;
  }

  start() {
    try {
      this.warningTask = cron.schedule("*/15 * * * *", () => this.executeWarningJob(), {
        scheduled: true,
        timezone: "Asia/Ho_Chi_Minh",
      });
      // TODO: doi lai "0 7 * * *" sau khi test xong
      this.forecastTask = cron.schedule("0 7 * * *", () => this.executeForecastJob(), {
        scheduled: true,
        timezone: "Asia/Ho_Chi_Minh",
      });

      this.logger.info("Bulletin mail cron jobs started successfully", {
        warningSchedule: "Every 15 minutes",
        forecastSchedule: "Daily at 07:00",
        timezone: "Asia/Ho_Chi_Minh",
      });
      return true;
    } catch (error) {
      this.logger.error("Failed to start bulletin mail cron jobs:", error.message);
      return false;
    }
  }

  stop() {
    this.warningTask?.stop();
    this.forecastTask?.stop();
    if (this.pendingWarningTimer) {
      clearTimeout(this.pendingWarningTimer);
      this.pendingWarningTimer = null;
    }
    this.logger.info("Bulletin mail cron jobs stopped");
  }

  // Goi sau khi co du lieu quan trac moi (nhap tay / IoT) de kiem tra canh bao SOM hon lich
  // 15 phut - debounce vai giay de nhieu lan ghi lien tiep (vd nhap/sua hang loat) chi gay 1 lan
  // kiem tra duy nhat thay vi chay lai DB cho tung dong.
  scheduleWarningCheck(delayMs = 5000) {
    if (this.pendingWarningTimer) clearTimeout(this.pendingWarningTimer);
    this.pendingWarningTimer = setTimeout(() => {
      this.pendingWarningTimer = null;
      this.executeWarningJob();
    }, delayMs);
    this.pendingWarningTimer.unref?.();
  }

  async executeWarningJob() {
    if (this.isWarningRunning) {
      this.logger.warn("Bulletin warning mail job already running, skipping warning check");
      return;
    }
    this.isWarningRunning = true;
    try {
      // Điểm đo mặn (1 mail/ngày khi đạt ngưỡng) và trạm IoT (theo dõi tăng/giảm/khởi phát/hết cấp
      // rủi ro - xem iotEscalationMailService.js) dùng 2 cơ chế khác nhau nhưng cùng chạy chung
      // lịch quét 15 phút này.
      const result = await bulletinMailService.checkAndSendWarningMails();
      this.logger.info("Bulletin warning mail check completed", result);
      const iotResult = await iotEscalationMailService.checkAndSendIotEscalationMails();
      this.logger.info("IoT escalation mail check completed", iotResult);
    } catch (error) {
      this.logger.error("Bulletin warning mail check failed", {error: error.message, stack: error.stack});
    } finally {
      this.isWarningRunning = false;
    }
  }

  async executeForecastJob() {
    if (this.isForecastRunning) {
      this.logger.warn("Bulletin forecast mail job already running, skipping forecast check");
      return;
    }
    this.isForecastRunning = true;
    try {
      const result = await bulletinMailService.checkAndSendForecastMails();
      this.logger.info("Bulletin forecast mail check completed", result);
    } catch (error) {
      this.logger.error("Bulletin forecast mail check failed", {error: error.message, stack: error.stack});
    } finally {
      this.isForecastRunning = false;
    }
  }

  getStatus() {
    return {
      isWarningRunning: this.isWarningRunning,
      isForecastRunning: this.isForecastRunning,
      isScheduled: Boolean(this.warningTask && this.forecastTask),
      warningSchedule: "Every 15 minutes",
      forecastSchedule: "Daily at 07:00",
      timezone: "Asia/Ho_Chi_Minh",
    };
  }

  async manualTriggerWarning() {
    await this.executeWarningJob();
  }

  async manualTriggerForecast() {
    await this.executeForecastJob();
  }
}

const bulletinMailCron = new BulletinMailCron();

module.exports = bulletinMailCron;
