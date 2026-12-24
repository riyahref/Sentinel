import express from "express";
import cors from "cors";
import { errorHandler } from "./middlewares/errorHandler";
import { servicesRouter } from "./routes/servicesRoutes";
import { errorsRouter, serviceErrorsRouter } from "./routes/errorsRoutes";
import { alertRulesRouter, singleAlertRuleRouter } from "./routes/alertRulesRoutes";
import { incidentsRouter } from "./routes/incidentsRoutes";
import { checksRouter } from "./routes/checksRoutes";
import { authRouter } from "./routes/authRoutes";
import { usersRouter } from "./routes/usersRoutes";
import { requestId } from "./middlewares/requestId";
import { requireAuth } from "./middlewares/requireAuth";
import { NotFoundError } from "./utils/errors";

const app = express();

app.use(requestId);
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());

app.get("/healthz", (_req, res) => {
  res.json({
    status: "ok",
    service: "api",
    timestamp: new Date().toISOString(),
  });
});

app.use("/v1/auth", authRouter);
app.use("/v1/users", requireAuth as any, usersRouter);
app.use("/v1/services", requireAuth as any, servicesRouter);
app.use("/v1/services/:serviceId/alert-rules", requireAuth as any, alertRulesRouter);
app.use("/v1/services/:serviceId/incidents", requireAuth as any, incidentsRouter);
app.use("/v1/services/:serviceId/checks", requireAuth as any, checksRouter);
app.use("/v1/services/:serviceId/errors", requireAuth as any, serviceErrorsRouter);
app.use("/v1/alert-rules", requireAuth as any, singleAlertRuleRouter);
app.use("/v1/errors", errorsRouter);

app.use((_req, _res, next) => {
  next(new NotFoundError("Route not found"));
});

app.use(errorHandler);

export default app;
