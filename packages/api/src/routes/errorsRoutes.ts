import express, { Router } from "express";
import * as errorsController from "../controllers/errorsController";
import { asyncHandler } from "../utils/asyncHandler";
import { validateId, validateRange } from "../validators/requestValidator";
import { validateCreateError } from "../validators/errorsValidator";
import { limitErrorIngest } from "../middlewares/rateLimit";
import { apiKeyAuth } from "../middlewares/apiKeyAuth";

const errorsRouter = Router();
// Read only for a valid key. Larger than elsewhere, so a long stack is cut instead of refused.
const readBody = express.json({ limit: "1mb" });
errorsRouter.post("/", apiKeyAuth("errors:write") as any, limitErrorIngest, readBody, validateCreateError, asyncHandler(errorsController.createError));

const serviceErrorsRouter = Router({ mergeParams: true });
serviceErrorsRouter.get("/", validateId("serviceId"), validateRange, asyncHandler(errorsController.getErrorsForService));

export { errorsRouter, serviceErrorsRouter };
