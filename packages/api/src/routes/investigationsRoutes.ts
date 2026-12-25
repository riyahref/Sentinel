import { Router } from "express";
import { investigationFeedbackSchema } from "@sentinel/shared";
import * as investigationsController from "../controllers/investigationsController";
import { limitInvestigation } from "../middlewares/rateLimit";
import { requireAdmin } from "../middlewares/requireAuth";
import { validateBody, validateId } from "../validators/requestValidator";
import { asyncHandler } from "../utils/asyncHandler";

// Mounted under /v1/incidents
const incidentInvestigationsRouter = Router();
incidentInvestigationsRouter.get("/:id/investigations", validateId("id"), asyncHandler(investigationsController.listInvestigations));
incidentInvestigationsRouter.post(
  "/:id/investigations", requireAdmin, validateId("id"), limitInvestigation, asyncHandler(investigationsController.requestInvestigation)
);

const investigationsRouter = Router();
investigationsRouter.get("/:id", validateId("id"), asyncHandler(investigationsController.getInvestigation));
investigationsRouter.put(
  "/:id/feedback", requireAdmin, validateId("id"), validateBody(investigationFeedbackSchema), asyncHandler(investigationsController.setFeedback)
);

export { incidentInvestigationsRouter, investigationsRouter };
