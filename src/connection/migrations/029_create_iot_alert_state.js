// Luu cap rui ro (muc canh bao) GAN NHAT da ghi nhan cho moi tram IoT, de job canh bao escalation
// (iotEscalationMailService.js) so sanh voi muc hien tai va phat hien 4 truong hop: Khoi phat /
// Tang cap / Giam cap / Het canh bao. station_serial khop voi iot_system.iot_stations.serial_number
// (= station.code trong loadBulletinStations()).
module.exports = {
  name: "029_create_iot_alert_state",
  async up(QueryDatabase) {
    await QueryDatabase(`
      CREATE TABLE IF NOT EXISTS public.iot_alert_state (
        station_serial VARCHAR(255) PRIMARY KEY,
        level INTEGER NOT NULL DEFAULT 0,
        last_value NUMERIC,
        last_time TIMESTAMPTZ,
        episode_started_at TIMESTAMPTZ,
        episode_peak_level INTEGER,
        episode_peak_value NUMERIC,
        episode_peak_time TIMESTAMPTZ,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
  },
};
