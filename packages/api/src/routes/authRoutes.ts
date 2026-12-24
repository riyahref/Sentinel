import { Router } from "express";
import * as authController from "../controllers/authController";
import { asyncHandler } from "../utils/asyncHandler";
import { validateChangePassword, validateLogin, validateRefresh } from "../validators/authValidator";
import { limitLogin, limitPasswordCheck, limitRefresh, limitUser } from "../middlewares/rateLimit";
import { requireAuth } from "../middlewares/requireAuth";

const authRouter = Router();

authRouter.post("/login", validateLogin, limitLogin, asyncHandler(authController.login));
authRouter.post("/refresh", limitRefresh, validateRefresh, asyncHandler(authController.refresh));
authRouter.post("/password", requireAuth as any, limitUser, validateChangePassword, limitPasswordCheck, asyncHandler(authController.changePassword));
authRouter.get("/me", requireAuth as any, limitUser, asyncHandler(authController.me));

export { authRouter };
