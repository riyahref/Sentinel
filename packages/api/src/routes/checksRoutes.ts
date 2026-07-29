import { Router } from "express";
import * as checksController from "../controllers/checksController";
import { asyncHandler } from "../utils/asyncHandler";

const checksRouter = Router({ mergeParams: true });

checksRouter.get("/", asyncHandler(checksController.getChecksForService));

export { checksRouter };
