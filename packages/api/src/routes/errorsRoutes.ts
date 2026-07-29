import { Router } from "express";
import * as errorsController from "../controllers/errorsController";
import { asyncHandler } from "../utils/asyncHandler";
import { validateCreateError } from "../validators/errorsValidator";
import { apiKeyAuth } from "../middlewares/apiKeyAuth";

const errorsRouter = Router();
errorsRouter.post("/", apiKeyAuth as any, validateCreateError, asyncHandler(errorsController.createError));

const serviceErrorsRouter = Router({ mergeParams: true });
serviceErrorsRouter.get("/", asyncHandler(errorsController.getErrorsForService));

export { errorsRouter, serviceErrorsRouter };
