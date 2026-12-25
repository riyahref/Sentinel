import { Router } from "express";
import { setDependenciesSchema } from "@sentinel/shared";
import * as dependenciesController from "../controllers/dependenciesController";
import { requireAdmin } from "../middlewares/requireAuth";
import { asyncHandler } from "../utils/asyncHandler";
import { validateBody, validateId } from "../validators/requestValidator";

// Mounted under /v1/services/:serviceId/dependencies
const dependenciesRouter = Router({ mergeParams: true });
dependenciesRouter.get("/", validateId("serviceId"), asyncHandler(dependenciesController.listDependencies));
dependenciesRouter.put(
  "/",
  requireAdmin,
  validateId("serviceId"),
  validateBody(setDependenciesSchema),
  asyncHandler(dependenciesController.setDependencies)
);

export { dependenciesRouter };
