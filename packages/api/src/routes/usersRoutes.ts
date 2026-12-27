import { Router } from "express";
import * as usersController from "../controllers/usersController";
import { requireAdmin } from "../middlewares/requireAuth";
import { asyncHandler } from "../utils/asyncHandler";
import { validateId } from "../validators/requestValidator";
import { validateCreateUser, validateUpdateUser } from "../validators/usersValidator";

const usersRouter = Router();

usersRouter.get("/", requireAdmin, asyncHandler(usersController.listUsers));
usersRouter.post("/", requireAdmin, validateCreateUser, asyncHandler(usersController.createUser));
usersRouter.patch("/:id", requireAdmin, validateId("id"), validateUpdateUser, asyncHandler(usersController.updateUser));

export { usersRouter };
