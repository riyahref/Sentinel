import { Router } from "express";
import { confirmCauseSchema } from "@sentinel/shared";
import * as incidentsController from "../controllers/incidentsController";
import { requireAdmin } from "../middlewares/requireAuth";
import { validateBody, validateId } from "../validators/requestValidator";
import { asyncHandler } from "../utils/asyncHandler";

// Mounted under /v1/services/:serviceId/incidents
const serviceIncidentsRouter = Router({ mergeParams: true });
serviceIncidentsRouter.get("/", validateId("serviceId"), asyncHandler(incidentsController.getIncidentsForService));

const incidentsRouter = Router();
incidentsRouter.get("/", asyncHandler(incidentsController.listIncidents));
incidentsRouter.get("/:id", validateId("id"), asyncHandler(incidentsController.getIncident));
incidentsRouter.post("/:id/acknowledge", requireAdmin, validateId("id"), asyncHandler(incidentsController.acknowledgeIncident));
incidentsRouter.put("/:id/confirmed-cause", requireAdmin, validateId("id"), validateBody(confirmCauseSchema), asyncHandler(incidentsController.confirmCause));

export { incidentsRouter, serviceIncidentsRouter };
