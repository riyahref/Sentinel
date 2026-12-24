import { Router } from "express";
import * as errorsController from "../controllers/errorsController";
import { asyncHandler } from "../utils/asyncHandler";
import { validateId, validateRange } from "../validators/requestValidator";
import { validateCreateError } from "../validators/errorsValidator";
import { limitErrorIngest } from "../middlewares/rateLimit";
import { apiKeyAuth } from "../middlewares/apiKeyAuth";

const errorsRouter = Router();
errorsRouter.post("/", apiKeyAuth as any, limitErrorIngest, validateCreateError, asyncHandler(errorsController.createError));

const serviceErrorsRouter = Router({ mergeParams: true });
serviceErrorsRouter.get("/", validateId("serviceId"), validateRange, asyncHandler(errorsController.getErrorsForService));

export { errorsRouter, serviceErrorsRouter };
