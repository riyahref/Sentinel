import { Router } from "express";
import * as incidentsController from "../controllers/incidentsController";
import { validateId } from "../validators/requestValidator";
import { asyncHandler } from "../utils/asyncHandler";

const incidentsRouter = Router({ mergeParams: true });

// Mounted under /v1/services/:serviceId/incidents
incidentsRouter.get("/", validateId("serviceId"), asyncHandler(incidentsController.getIncidentsForService));

export { incidentsRouter };
