import { Router } from "express";
import { createApiKeySchema } from "@sentinel/shared";
import * as apiKeysController from "../controllers/apiKeysController";
import { requireAdmin } from "../middlewares/requireAuth";
import { asyncHandler } from "../utils/asyncHandler";
import { validateBody, validateId } from "../validators/requestValidator";

// Mounted under /v1/services/:serviceId/api-keys
const serviceApiKeysRouter = Router({ mergeParams: true });
serviceApiKeysRouter.use(requireAdmin, validateId("serviceId"));
serviceApiKeysRouter.get("/", asyncHandler(apiKeysController.listApiKeys));
serviceApiKeysRouter.post("/", validateBody(createApiKeySchema), asyncHandler(apiKeysController.createApiKey));

const apiKeysRouter = Router();
apiKeysRouter.delete("/:id", requireAdmin, validateId("id"), asyncHandler(apiKeysController.revokeApiKey));

export { apiKeysRouter, serviceApiKeysRouter };
