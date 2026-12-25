import express, { RequestHandler, Router } from "express";
import { createDeploySchema } from "@sentinel/shared";
import * as deploysController from "../controllers/deploysController";
import { apiKeyAuth } from "../middlewares/apiKeyAuth";
import { limitDeployIngest } from "../middlewares/rateLimit";
import { asyncHandler } from "../utils/asyncHandler";
import { validateBody, validateId } from "../validators/requestValidator";

const deploysRouter = Router();
// The body is read only for a valid key.
deploysRouter.post(
  "/",
  apiKeyAuth("deploys:write") as RequestHandler,
  limitDeployIngest,
  express.json(),
  validateBody(createDeploySchema),
  asyncHandler(deploysController.createDeploy)
);

// Mounted under /v1/services/:serviceId/deploys
const serviceDeploysRouter = Router({ mergeParams: true });
serviceDeploysRouter.get("/", validateId("serviceId"), asyncHandler(deploysController.listDeploys));

export { deploysRouter, serviceDeploysRouter };
