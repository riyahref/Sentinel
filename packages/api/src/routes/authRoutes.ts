import { Router } from "express";
import * as authController from "../controllers/authController";
import { asyncHandler } from "../utils/asyncHandler";
import { validateChangePassword, validateLogin } from "../validators/authValidator";
import { limitLogin, limitPasswordCheck, limitRefresh, limitUser } from "../middlewares/rateLimit";
import { requireOrigin } from "../middlewares/requireOrigin";
import { requireAuth } from "../middlewares/requireAuth";

const authRouter = Router();

authRouter.post("/login", validateLogin, limitLogin, asyncHandler(authController.login));
authRouter.post("/refresh", limitRefresh, requireOrigin, asyncHandler(authController.refresh));
authRouter.post("/logout", limitRefresh, requireOrigin, asyncHandler(authController.logout));
authRouter.post("/password", requireAuth as any, limitUser, validateChangePassword, limitPasswordCheck, asyncHandler(authController.changePassword));
authRouter.get("/me", requireAuth as any, limitUser, asyncHandler(authController.me));

export { authRouter };
