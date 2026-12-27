import express, { RequestHandler } from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import { errorHandler } from "./middlewares/errorHandler";
import { servicesRouter } from "./routes/servicesRoutes";
import { errorsRouter, serviceErrorsRouter } from "./routes/errorsRoutes";
import { alertRulesRouter, singleAlertRuleRouter } from "./routes/alertRulesRoutes";
import { incidentsRouter, serviceIncidentsRouter } from "./routes/incidentsRoutes";
import { incidentInvestigationsRouter, investigationsRouter } from "./routes/investigationsRoutes";
import { issuesRouter, serviceIssuesRouter } from "./routes/issuesRoutes";
import { deploysRouter, serviceDeploysRouter } from "./routes/deploysRoutes";
import { dependenciesRouter } from "./routes/dependenciesRoutes";
import { runbooksRouter } from "./routes/runbooksRoutes";
import { apiKeysRouter, serviceApiKeysRouter } from "./routes/apiKeysRoutes";
import { checksRouter } from "./routes/checksRoutes";
import { authRouter } from "./routes/authRoutes";
import { usersRouter } from "./routes/usersRoutes";
import { requestId } from "./middlewares/requestId";
import { requestMetrics } from "./middlewares/requestMetrics";
import { limitUser } from "./middlewares/rateLimit";
import { requireAuth } from "./middlewares/requireAuth";
import { env } from "./config/env";
import { allowedOrigins } from "./config/origins";
import { NotFoundError } from "./utils/errors";

const app = express();
const signedIn = [requireAuth as RequestHandler, limitUser];

app.disable("x-powered-by");
app.set("trust proxy", env.TRUST_PROXY_HOPS);

app.use(requestId);
app.use(requestMetrics);
app.use(cors({ origin: [...allowedOrigins], credentials: true, exposedHeaders: ["X-Next-Cursor"] }));
// Before express.json(), because they read their body themselves.
app.use("/v1/errors", errorsRouter);
app.use("/v1/deploys", deploysRouter);
app.use(express.json());
app.use("/v1/auth", cookieParser());

app.get("/healthz", (_req, res) => {
  res.json({
    status: "ok",
    service: "api",
    timestamp: new Date().toISOString(),
  });
});

// Answers belong to one account, so neither a browser nor a proxy keeps them.
app.use("/v1", (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

app.use("/v1/auth", authRouter);
app.use("/v1/users", signedIn, usersRouter);
app.use("/v1/services", signedIn, servicesRouter);
app.use("/v1/services/:serviceId/alert-rules", signedIn, alertRulesRouter);
app.use("/v1/services/:serviceId/incidents", signedIn, serviceIncidentsRouter);
app.use("/v1/services/:serviceId/checks", signedIn, checksRouter);
app.use("/v1/services/:serviceId/errors", signedIn, serviceErrorsRouter);
app.use("/v1/services/:serviceId/issues", signedIn, serviceIssuesRouter);
app.use("/v1/services/:serviceId/deploys", signedIn, serviceDeploysRouter);
app.use("/v1/services/:serviceId/dependencies", signedIn, dependenciesRouter);
app.use("/v1/services/:serviceId/api-keys", signedIn, serviceApiKeysRouter);
app.use("/v1/incidents", signedIn, incidentsRouter, incidentInvestigationsRouter);
app.use("/v1/investigations", signedIn, investigationsRouter);
app.use("/v1/issues", signedIn, issuesRouter);
app.use("/v1/runbooks", signedIn, runbooksRouter);
app.use("/v1/api-keys", signedIn, apiKeysRouter);
app.use("/v1/alert-rules", signedIn, singleAlertRuleRouter);

app.use((_req, _res, next) => {
  next(new NotFoundError("Route not found"));
});

app.use(errorHandler);

export default app;
