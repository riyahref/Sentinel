import { Router } from "express";
import * as servicesController from "../controllers/servicesController";
import { asyncHandler } from "../utils/asyncHandler";
import { validateId } from "../validators/requestValidator";
import { validateCreateService } from "../validators/servicesValidator";

const servicesRouter = Router();

servicesRouter.post("/", validateCreateService, asyncHandler(servicesController.createService));
servicesRouter.get("/", asyncHandler(servicesController.listServices));
servicesRouter.get("/:id", validateId("id"), asyncHandler(servicesController.getServiceDetails));

export { servicesRouter };
