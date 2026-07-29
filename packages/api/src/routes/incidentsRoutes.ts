import { Router } from "express";
import * as incidentsController from "../controllers/incidentsController";
import { asyncHandler } from "../utils/asyncHandler";

const incidentsRouter = Router({ mergeParams: true });

// Mounted under /v1/services/:serviceId/incidents
incidentsRouter.get("/", asyncHandler(incidentsController.getIncidentsForService));

export { incidentsRouter };
