import { Router } from "express";
import * as servicesController from "../controllers/servicesController";
import { requireAdmin } from "../middlewares/requireAuth";
import { asyncHandler } from "../utils/asyncHandler";
import { validateId } from "../validators/requestValidator";
import { validateCreateService, validateUpdateService } from "../validators/servicesValidator";

const servicesRouter = Router();

servicesRouter.post("/", requireAdmin, validateCreateService, asyncHandler(servicesController.createService));
servicesRouter.get("/", asyncHandler(servicesController.listServices));
// Before /:id, which would take "daily" for an ID.
servicesRouter.get("/daily", asyncHandler(servicesController.getDailyMetrics));
servicesRouter.get("/:id", validateId("id"), asyncHandler(servicesController.getServiceDetails));
servicesRouter.get("/:id/metrics", validateId("id"), asyncHandler(servicesController.getServiceMetrics));
servicesRouter.patch("/:id", requireAdmin, validateId("id"), validateUpdateService, asyncHandler(servicesController.updateService));
servicesRouter.delete("/:id", requireAdmin, validateId("id"), asyncHandler(servicesController.deleteService));

export { servicesRouter };
