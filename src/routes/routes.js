const {
  Login,
  RefreshToken,
  SignUp,
  verifyEmail,
  ForgotPassword,
  ResetPassword,
  ValidateResetToken,
} = require("../controllers/auth/auth.controller");
const ChangeRoleUser = require("../controllers/users/changeRoleUser.controller");
const CreateUser = require("../controllers/users/createUser.controller");
const DeleteUser = require("../controllers/users/deleteUser.controller");
const {GetUser, GetUserById} = require("../controllers/users/getUser.controller");
const PutUser = require("../controllers/users/putUser.controller");
const VerifyUserEmail = require("../controllers/users/verifyUserEmail.controller");
const VerifyToken = require("../middlewares/verifyToken");
const GetFeedback = require("../controllers/feedback/getFeedback.controller");
const CreateFeedback = require("../controllers/feedback/postFeedback.controller");
const ChangeFeedback = require("../controllers/feedback/putFeedback.controller");
const DeleteFeedback = require("../controllers/feedback/deleteFeedback.controller");
const {
  UploadFeedbackImage,
  GetUploadedImage,
  DeleteUploadedImage,
} = require("../controllers/feedback/uploadFeedbackImage.controller");
const {upload} = require("../configs/uploadImage");
const {
  GetSalinityPoints,
  CreateSalinityPoint,
  UpdateSalinityPoint,
  DeleteSalinityPoint,
  HardDeleteSalinityPoint,
  GetSalinityOverview,
  GetSalinityData,
  GetSalinityDataDetail,
  ExportSalinityDataToExcel,
  ExportSalinityDataWithRange,
  ExportSalinityObservationsForAI,
} = require("../controllers/salinity/getSalinity.controller");
const {
  CreateSalinityData,
  GetAllSalinityData,
  UpdateSalinityData,
  DeleteSalinityData,
  DeleteSalinityDataRange,
} = require("../controllers/salinity/salinityData.controller");
const {
  GetSalinityDetailList,
  GetSalinityDetailRange,
  CreateSalinityDetail,
  UpdateSalinityDetail,
  DeleteSalinityDetail,
} = require("../controllers/salinity/salinityDetail.controller");
const {
  GetSalinityTimelineTimes,
  GetSalinityTimelineValues,
  GetSalinityTimelineLatest,
} = require("../controllers/salinity/salinityTimeline.controller");
const {GetDistrictLabels, GetCommuneLabels} = require("../controllers/map/mapLabels.controller");
const {
  GetSearchAll,
  GetAllDistricts,
  GetAdministrativeDistricts,
  GetAdministrativeCommunesByDistrict,
  GetAdministrativeCommuneByCode,
  GetSearchDate,
  GetStationPositionSalinity,
  GetStationPositionHydrometeorology,
} = require("../controllers/search/getSearch.controller");
const {GetAdministrativeSummary} = require("../controllers/administrative/administrativeSummary.controller");
const {
  GetBulletinOptions,
  GetBulletinSubscriptions,
  SaveBulletinSubscriptions,
  GetBulletins,
} = require("../controllers/bulletin/bulletin.controller");
const {
  GetHydrometeorology,
  GetHydrometeorologyData,
  GetLatestHydrometeorologyData,
} = require("../controllers/hydrometeorology/hydrometeorology.controller");
const {
  GetReservoirPoints,
  GetReservoirOverview,
  GetReservoirData,
  GetLatestReservoirData,
} = require("../controllers/reservoir/reservoir.controller");
const {
  GetStationDataStations,
  GetStationDataList,
  CreateStationData,
  UpdateStationData,
  DeleteStationData,
  CreateStationMeta,
  UpdateStationMeta,
  DeleteStationMeta,
  HardDeleteStationMeta,
} = require("../controllers/stationData/stationData.controller");

// IoT Routes
const iotRoutes = require("./iotRoutes");
const {
  GetDailySalinityReportData,
  GetSalinityReportDates,
  GetIotReportDates,
} = require("../controllers/salinity/salinityReport.controller");
const {GetForecastStations, GetLatestForecast} = require("../controllers/forecast/getForecast.controller");
const {
  GetForecastRuns,
  GetForecastValues,
  CreateForecastValue,
  UpdateForecastValue,
  DeleteForecastValues,
  DeleteForecastRun,
  SyncForecastNow,
} = require("../controllers/forecast/forecastData.controller");

const router = (router, opts, next) => {
  router.get("/", async (req, res) => {
    res.send({hello: "Home Page with Fastify JiraClone"});
  });

  // Auth + Signup
  router.post("/login", Login);
  router.get("/refresh-token", RefreshToken);
  router.post("/signup", SignUp);
  router.get("/verify-email/:userId", verifyEmail);
  router.post("/forgot-password", ForgotPassword);
  router.get("/validate-reset-token/:token", ValidateResetToken);
  router.post("/reset-password", ResetPassword);

  // User
  router.get("/user", {onRequest: [VerifyToken]}, GetUser);
  router.get("/user/:id", {onRequest: [VerifyToken]}, GetUserById);
  router.post("/user", {onRequest: [VerifyToken]}, CreateUser);
  router.delete("/user", {onRequest: [VerifyToken]}, DeleteUser);
  router.put("/user", {onRequest: [VerifyToken]}, PutUser);
  router.put("/user/changerole", {onRequest: [VerifyToken]}, ChangeRoleUser);
  router.put("/user/verify-email", {onRequest: [VerifyToken]}, VerifyUserEmail);

  //Feedback
  router.post("/upload/feedback-image", {onRequest: [VerifyToken], preHandler: upload.single("image")}, UploadFeedbackImage);
  router.get("/uploads/:fileName", GetUploadedImage);
  router.delete("/uploads/:fileName", {onRequest: [VerifyToken]}, DeleteUploadedImage);
  router.post("/feedback", {onRequest: [VerifyToken]}, CreateFeedback);
  router.get("/feedback", {onRequest: [VerifyToken]}, GetFeedback);
  router.get("/feedback/:email", {onRequest: [VerifyToken]}, GetFeedback);
  router.put("/feedback/:id", {onRequest: [VerifyToken]}, ChangeFeedback);
  router.delete("/feedback/:id", {onRequest: [VerifyToken]}, DeleteFeedback);

  //salinity
  router.get("/salinity-points", GetSalinityPoints);
  router.post("/salinity-points", {onRequest: [VerifyToken]}, CreateSalinityPoint);
  router.put("/salinity-points/:code", {onRequest: [VerifyToken]}, UpdateSalinityPoint);
  router.delete("/salinity-points/:code", {onRequest: [VerifyToken]}, DeleteSalinityPoint);
  // Xoa han (tach rieng khoi xoa mem o tren) - chi dung khi thuc su can don han.
  router.delete("/salinity-points/:code/hard", {onRequest: [VerifyToken]}, HardDeleteSalinityPoint);
  router.get("/salinity-overview/:code", GetSalinityOverview);
  router.get("/salinity-data/:kihieu", GetSalinityData);
  router.get("/salinity-data/:kihieu/detail", GetSalinityDataDetail);
  router.get("/salinity-export/:kihieu", ExportSalinityDataToExcel);
  router.post("/salinity-export", ExportSalinityDataWithRange);
  router.get("/salinity-ai-export", ExportSalinityObservationsForAI);

  // SalinityData CRUD
  router.post("/salinity-data", {onRequest: [VerifyToken]}, CreateSalinityData);
  router.get("/salinity-data", GetAllSalinityData);
  router.put("/salinity-data/:date", {onRequest: [VerifyToken]}, UpdateSalinityData);
  router.delete("/salinity-data/:date", {onRequest: [VerifyToken]}, DeleteSalinityData);
  router.delete("/salinity-data-range", {onRequest: [VerifyToken]}, DeleteSalinityDataRange);
  router.get("/salinity-report-dates", GetSalinityReportDates);
  router.get("/iot-report-dates", GetIotReportDates);
  router.get("/salinity-report/:date", GetDailySalinityReportData);

  // SalinityDetail (hochiminh."DoManChiTiet") - CRUD cho trang quan tri, tung lan do that (co gio)
  router.get("/salinity-detail", GetSalinityDetailList);
  router.get("/salinity-detail/range/:kihieu", GetSalinityDetailRange);
  router.post("/salinity-detail", {onRequest: [VerifyToken]}, CreateSalinityDetail);
  router.put("/salinity-detail/:id", {onRequest: [VerifyToken]}, UpdateSalinityDetail);
  router.delete("/salinity-detail/:id", {onRequest: [VerifyToken]}, DeleteSalinityDetail);

  // Bang "Thong ke du lieu do man" tren ban do: cac moc thoi gian quan trac + gia tri theo moc
  router.get("/salinity-timeline/times", GetSalinityTimelineTimes);
  router.get("/salinity-timeline/values", GetSalinityTimelineValues);
  router.get("/salinity-timeline/latest", GetSalinityTimelineLatest);

  // Nhãn huyện/xã trên bản đồ - backend gọi GeoServer nội bộ thay cho FE gọi thẳng qua proxy ngoài
  router.get("/map/district-labels", GetDistrictLabels);
  router.get("/map/commune-labels", GetCommuneLabels);

  //search
  router.get("/search/:id", GetSearchAll);
  router.get("/search-date/:id", GetSearchDate);

  // Vị trí trạm/điểm đo
  router.get("/station-position-salinity/:kihieu", GetStationPositionSalinity);
  router.get("/station-position-hydrometeorology/:code", GetStationPositionHydrometeorology);

  // Danh mục hành chính
  router.get("/districts", GetAllDistricts);
  router.get("/administrative/districts", GetAdministrativeDistricts);
  router.get("/administrative/communes/:maHuyen", GetAdministrativeCommunesByDistrict);
  router.get("/administrative/commune/:maXa", GetAdministrativeCommuneByCode);
  router.get("/administrative/summary", GetAdministrativeSummary);

  // Bản tin dự báo, cảnh báo xâm nhập mặn
  router.get("/bulletin/options", GetBulletinOptions);
  router.get("/bulletin/subscriptions", {onRequest: [VerifyToken]}, GetBulletinSubscriptions);
  router.put("/bulletin/subscriptions", {onRequest: [VerifyToken]}, SaveBulletinSubscriptions);
  router.get("/bulletins", {onRequest: [VerifyToken]}, GetBulletins);

  //hydrometeorology
  router.get("/hydrometeorology-stations", GetHydrometeorology);
  router.get("/hydrometeorology-data/:kihieu", GetHydrometeorologyData);
  router.get("/hydrometeorology-latest", GetLatestHydrometeorologyData);

  // reservoir discharge
  router.get("/reservoir-points", GetReservoirPoints);
  router.get("/reservoir-overview/:code", GetReservoirOverview);
  router.get("/reservoir-data/:kihieu", GetReservoirData);
  router.get("/reservoir-latest", GetLatestReservoirData);

  // Quan tri du lieu theo tram (so lieu ngay): :layer = rain | meteo | hydro | reservoir
  router.get("/station-data/:layer/stations", GetStationDataStations);
  router.post("/station-data/:layer/stations", {onRequest: [VerifyToken]}, CreateStationMeta);
  router.put("/station-data/:layer/stations/:code", {onRequest: [VerifyToken]}, UpdateStationMeta);
  router.delete("/station-data/:layer/stations/:code", {onRequest: [VerifyToken]}, DeleteStationMeta);
  // Xoa han (tach rieng khoi xoa mem o tren) - chi dung khi thuc su can don han.
  router.delete("/station-data/:layer/stations/:code/hard", {onRequest: [VerifyToken]}, HardDeleteStationMeta);
  router.get("/station-data/:layer", GetStationDataList);
  router.post("/station-data/:layer", {onRequest: [VerifyToken]}, CreateStationData);
  router.put("/station-data/:layer", {onRequest: [VerifyToken]}, UpdateStationData);
  router.delete("/station-data/:layer", {onRequest: [VerifyToken]}, DeleteStationData);

  // IoT Data Routes
  router.register(iotRoutes, {prefix: "/iot"});

  // Forecast (dự báo độ mặn)
  router.get("/forecast-stations", GetForecastStations);
  router.get("/forecast-latest", GetLatestForecast);

  // Forecast CRUD (trang quản lý độ mặn)
  router.get("/forecast-runs", GetForecastRuns);
  router.delete("/forecast-runs/:runId", {onRequest: [VerifyToken]}, DeleteForecastRun);
  router.get("/forecast-values", GetForecastValues);
  router.post("/forecast-values", {onRequest: [VerifyToken]}, CreateForecastValue);
  router.put("/forecast-values", {onRequest: [VerifyToken]}, UpdateForecastValue);
  router.delete("/forecast-values", {onRequest: [VerifyToken]}, DeleteForecastValues);
  router.post("/forecast-sync", {onRequest: [VerifyToken]}, SyncForecastNow);

  next();
};

module.exports = router;
