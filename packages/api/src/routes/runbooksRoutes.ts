import { Router } from "express";
import { createRunbookSchema, updateRunbookSchema } from "@sentinel/shared";
import * as runbooksController from "../controllers/runbooksController";
import { requireAdmin } from "../middlewares/requireAuth";
import { asyncHandler } from "../utils/asyncHandler";
import { validateBody, validateId } from "../validators/requestValidator";

const runbooksRouter = Router();
runbooksRouter.get("/", asyncHandler(runbooksController.listRunbooks));
runbooksRouter.get("/:id", validateId("id"), asyncHandler(runbooksController.getRunbook));
runbooksRouter.post("/", requireAdmin, validateBody(createRunbookSchema), asyncHandler(runbooksController.createRunbook));
runbooksRouter.put("/:id", requireAdmin, validateId("id"), validateBody(updateRunbookSchema), asyncHandler(runbooksController.updateRunbook));
runbooksRouter.delete("/:id", requireAdmin, validateId("id"), asyncHandler(runbooksController.deleteRunbook));

export { runbooksRouter };
