import { Router } from "express";
import * as alertRulesController from "../controllers/alertRulesController";
import { validateCreateAlertRule, validateUpdateAlertRule } from "../validators/alertRulesValidator";
import { validateId } from "../validators/requestValidator";
import { requireAdmin } from "../middlewares/requireAuth";
import { asyncHandler } from "../utils/asyncHandler";

const alertRulesRouter = Router({ mergeParams: true });
alertRulesRouter.use(validateId("serviceId"));

// Mounted under /v1/services/:serviceId/alert-rules or /v1/alert-rules
alertRulesRouter.post("/", requireAdmin, validateCreateAlertRule, asyncHandler(alertRulesController.createAlertRule));
alertRulesRouter.get("/", asyncHandler(alertRulesController.getAlertRulesForService));

export { alertRulesRouter };

const singleAlertRuleRouter = Router();
singleAlertRuleRouter.get("/:id", validateId("id"), asyncHandler(alertRulesController.getAlertRuleById));
singleAlertRuleRouter.patch("/:id", requireAdmin, validateId("id"), validateUpdateAlertRule, asyncHandler(alertRulesController.updateAlertRule));
singleAlertRuleRouter.delete("/:id", requireAdmin, validateId("id"), asyncHandler(alertRulesController.deleteAlertRule));

export { singleAlertRuleRouter };
