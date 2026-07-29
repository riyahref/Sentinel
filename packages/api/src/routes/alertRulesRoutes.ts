import { Router } from "express";
import * as alertRulesController from "../controllers/alertRulesController";
import { validateCreateAlertRule, validateUpdateAlertRule } from "../validators/alertRulesValidator";
import { asyncHandler } from "../utils/asyncHandler";

const alertRulesRouter = Router({ mergeParams: true });

// Mounted under /v1/services/:serviceId/alert-rules or /v1/alert-rules
alertRulesRouter.post("/", validateCreateAlertRule, asyncHandler(alertRulesController.createAlertRule));
alertRulesRouter.get("/", asyncHandler(alertRulesController.getAlertRulesForService));

export { alertRulesRouter };

const singleAlertRuleRouter = Router();
singleAlertRuleRouter.get("/:id", asyncHandler(alertRulesController.getAlertRuleById));
singleAlertRuleRouter.patch("/:id", validateUpdateAlertRule, asyncHandler(alertRulesController.updateAlertRule));
singleAlertRuleRouter.delete("/:id", asyncHandler(alertRulesController.deleteAlertRule));

export { singleAlertRuleRouter };
