import { Router } from "express";
import * as checksController from "../controllers/checksController";
import { validateId, validateRange } from "../validators/requestValidator";
import { asyncHandler } from "../utils/asyncHandler";

const checksRouter = Router({ mergeParams: true });

checksRouter.get("/", validateId("serviceId"), validateRange, asyncHandler(checksController.getChecksForService));

export { checksRouter };
