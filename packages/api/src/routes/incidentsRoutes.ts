import { Router } from "express";
import * as incidentsController from "../controllers/incidentsController";
import { requireAdmin } from "../middlewares/requireAuth";
import { validateId } from "../validators/requestValidator";
import { asyncHandler } from "../utils/asyncHandler";

// Mounted under /v1/services/:serviceId/incidents
const serviceIncidentsRouter = Router({ mergeParams: true });
serviceIncidentsRouter.get("/", validateId("serviceId"), asyncHandler(incidentsController.getIncidentsForService));

const incidentsRouter = Router();
incidentsRouter.get("/", asyncHandler(incidentsController.listIncidents));
incidentsRouter.get("/:id", validateId("id"), asyncHandler(incidentsController.getIncident));
incidentsRouter.post("/:id/acknowledge", requireAdmin, validateId("id"), asyncHandler(incidentsController.acknowledgeIncident));

export { incidentsRouter, serviceIncidentsRouter };
