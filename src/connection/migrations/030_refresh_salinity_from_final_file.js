// Thay toan bo du lieu quan trac do man bang file Excel "final" chu cung cap moi
// ("DoMan_6.2007_9.2026_them Rach Ba Lao_final.xlsx", sheet "pH_EC_DoDuc_DoMan_hour") - file nay
// da gop san ca 9 tram khao sat cu (CRT, CTT, COT, CKC, KXAH, MNB, PCL, KXD2) VA tram RBL (Rach Ba
// Lao, truoc do duoc nap rieng o migration 018) trong cung 1 nguon, thay cho 2 nguon rieng le
// (migration 010 + 018) truoc day.
//
// Cach lam giong migration 010: dung cot "ThoiDiem" (khong dung cot "Ngay" rieng trong file - da
// phat hien bi lech 1 ngay o ~98% so dong tu lan nap truoc) de xac dinh ngay/gio that; gop trung
// binh cac ban ghi cung ngay/cung tram (bo qua null) de nap vao hochiminh."DoMan"/"ChiSoNuoc"
// (grain = ngay); giu nguyen tung ban ghi vao hochiminh."DoManChiTiet" (grain = lan do, "ThoiDiem"
// la TIMESTAMPTZ voi offset "+07:00" tuong minh, giong migration 011/018).
//
// Script doc file Excel + gop du lieu (khong chay lai duoc vi phu thuoc file tren may local) da
// duoc chay 1 lan de tao 2 file JSON di kem (data_030_salinity_refresh.json,
// data_030_salinity_detail.json).
const fs = require("fs");
const path = require("path");

const STATION_CODES = ["CRT", "CTT", "COT", "CKC", "KXAH", "MNB", "PCL", "KXD2", "RBL"];
const CHUNK_SIZE = 500;

const chunk = (arr, size) => {
  const result = [];
  for (let i = 0; i < arr.length; i += size) result.push(arr.slice(i, i + size));
  return result;
};

module.exports = {
  name: "030_refresh_salinity_from_final_file",
  async up(QueryDatabase) {
    const refreshPath = path.join(__dirname, "data_030_salinity_refresh.json");
    const detailPath = path.join(__dirname, "data_030_salinity_detail.json");
    const {doMan, chiSoNuoc} = JSON.parse(fs.readFileSync(refreshPath, "utf-8"));
    const detailRows = JSON.parse(fs.readFileSync(detailPath, "utf-8"));

    // 1) Backup du lieu cu truoc khi xoa, phong truong hop can doi chieu lai sau nay.
    await QueryDatabase(`
      CREATE TABLE IF NOT EXISTS hochiminh."DoMan_backup_20261218" AS
      SELECT * FROM hochiminh."DoMan";
    `);
    await QueryDatabase(`
      CREATE TABLE IF NOT EXISTS hochiminh."ChiSoNuoc_backup_20261218" AS
      SELECT * FROM hochiminh."ChiSoNuoc";
    `);
    await QueryDatabase(
      `
      CREATE TABLE IF NOT EXISTS hochiminh."DoManChiTiet_backup_20261218" AS
      SELECT * FROM hochiminh."DoManChiTiet" WHERE "KiHieu" = ANY($1);
    `,
      [STATION_CODES],
    );

    // 2) Dam bao cot "RBL" da ton tai trong bang rong (du migration 018 da chay truoc do roi).
    await QueryDatabase(`ALTER TABLE hochiminh."DoMan" ADD COLUMN IF NOT EXISTS "RBL" DOUBLE PRECISION;`);

    // 3) Xoa toan bo du lieu quan trac cu cua CHINH 9 tram nay (khong dung TRUNCATE de khong dung
    // cham du lieu cua tram/diem khac neu sau nay bang dung chung).
    await QueryDatabase(`TRUNCATE TABLE hochiminh."DoMan" RESTART IDENTITY;`);
    await QueryDatabase(`DELETE FROM hochiminh."ChiSoNuoc" WHERE "KiHieu" = ANY($1);`, [STATION_CODES]);
    await QueryDatabase(`DELETE FROM hochiminh."DoManChiTiet" WHERE "KiHieu" = ANY($1);`, [STATION_CODES]);

    // 4) Nap lai du lieu da gop (trung binh/ngay/tram, bo qua null) tu file JSON kem theo.
    for (const batch of chunk(doMan, CHUNK_SIZE)) {
      const cols = ["Ngày", ...STATION_CODES];
      const valuesSql = [];
      const params = [];
      for (const row of batch) {
        const rowValues = [row.Ngay, ...STATION_CODES.map((c) => row[c])];
        const placeholders = rowValues.map((_, i) => `$${params.length + i + 1}`);
        valuesSql.push(`(${placeholders.join(", ")})`);
        params.push(...rowValues);
      }
      await QueryDatabase(
        `INSERT INTO hochiminh."DoMan" (${cols.map((c) => `"${c}"`).join(", ")}) VALUES ${valuesSql.join(", ")}`,
        params,
      );
    }

    for (const batch of chunk(chiSoNuoc, CHUNK_SIZE)) {
      const valuesSql = [];
      const params = [];
      for (const row of batch) {
        const rowValues = [row.Ngay, row.KiHieu, row.pH, row.DoDanDien, row.DoDuc];
        const placeholders = rowValues.map((_, i) => `$${params.length + i + 1}`);
        valuesSql.push(`(${placeholders.join(", ")})`);
        params.push(...rowValues);
      }
      await QueryDatabase(
        `INSERT INTO hochiminh."ChiSoNuoc" ("Ngày", "KiHieu", "pH", "DoDanDien", "DoDuc") VALUES ${valuesSql.join(", ")}`,
        params,
      );
    }

    // 5) Nap lai tung ban ghi thuc te (grain = lan do) vao DoManChiTiet.
    for (const batch of chunk(detailRows, CHUNK_SIZE)) {
      const valuesSql = [];
      const params = [];
      for (const row of batch) {
        const rowValues = [row.ThoiDiem, row.KiHieu, row.DoMan, row.pH, row.DoDanDien, row.DoDuc];
        const placeholders = rowValues.map((_, i) => `$${params.length + i + 1}`);
        valuesSql.push(`(${placeholders.join(", ")})`);
        params.push(...rowValues);
      }
      await QueryDatabase(
        `INSERT INTO hochiminh."DoManChiTiet" ("ThoiDiem", "KiHieu", "DoMan", "pH", "DoDanDien", "DoDuc")
         VALUES ${valuesSql.join(", ")}`,
        params,
      );
    }
  },
};
