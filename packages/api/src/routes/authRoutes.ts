import { Router } from "express";
import * as authController from "../controllers/authController";
import { asyncHandler } from "../utils/asyncHandler";
import { validateLogin, validateRefresh } from "../validators/authValidator";
import { requireAuth } from "../middlewares/requireAuth";

const authRouter = Router();

authRouter.post("/login", validateLogin, asyncHandler(authController.login));
authRouter.post("/refresh", validateRefresh, asyncHandler(authController.refresh));
authRouter.get("/me", requireAuth as any, asyncHandler(authController.me));

export { authRouter };
