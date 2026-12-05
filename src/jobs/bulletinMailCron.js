const cron = require("node-cron");
const bulletinMailService = require("../services/bulletinMailService");

/**
 * Bulletin Mail Cron Job
 * - Cảnh báo: quét mỗi 15 phút (cho phép trễ tới 1 giờ so với thời điểm quan trắc thực tế) -
 *   mốc quan trắc gần hiện tại nhất của từng trạm đạt rủi ro cấp 1 trở lên thì gửi mail.
 * - Dự báo: chạy 1 lần/ngày lúc 7h00 (giờ VN) - có lượt dự báo mới cho trạm nào thì gửi mail
 *   liệt kê các mốc dự báo trong tương lai.
 */
class BulletinMailCron {
  constructor() {
    this.logger = require("../loggers/loggers.config");
    this.isRunning = false;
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
    if (this.isRunning) {
      this.logger.warn("Bulletin mail job already running, skipping warning check");
      return;
    }
    this.isRunning = true;
    try {
      const result = await bulletinMailService.checkAndSendWarningMails();
      this.logger.info("Bulletin warning mail check completed", result);
    } catch (error) {
      this.logger.error("Bulletin warning mail check failed", {error: error.message, stack: error.stack});
    } finally {
      this.isRunning = false;
    }
  }

  async executeForecastJob() {
    if (this.isRunning) {
      this.logger.warn("Bulletin mail job already running, skipping forecast check");
      return;
    }
    this.isRunning = true;
    try {
      const result = await bulletinMailService.checkAndSendForecastMails();
      this.logger.info("Bulletin forecast mail check completed", result);
    } catch (error) {
      this.logger.error("Bulletin forecast mail check failed", {error: error.message, stack: error.stack});
    } finally {
      this.isRunning = false;
    }
  }

  getStatus() {
    return {
      isRunning: this.isRunning,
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
