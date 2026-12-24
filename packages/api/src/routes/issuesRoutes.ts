import { Router } from "express";
import { updateIssueSchema } from "@sentinel/shared";
import * as issuesController from "../controllers/issuesController";
import { requireAdmin } from "../middlewares/requireAuth";
import { validateBody, validateId } from "../validators/requestValidator";
import { asyncHandler } from "../utils/asyncHandler";

// Mounted under /v1/services/:serviceId/issues
const serviceIssuesRouter = Router({ mergeParams: true });
serviceIssuesRouter.get("/", validateId("serviceId"), asyncHandler(issuesController.listIssues));

const issuesRouter = Router();
issuesRouter.get("/:id", validateId("id"), asyncHandler(issuesController.getIssue));
issuesRouter.get("/:id/events", validateId("id"), asyncHandler(issuesController.listEvents));
issuesRouter.patch("/:id", requireAdmin, validateId("id"), validateBody(updateIssueSchema), asyncHandler(issuesController.updateIssue));

export { issuesRouter, serviceIssuesRouter };
