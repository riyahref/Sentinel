import { createUserSchema, updateUserSchema } from "@sentinel/shared";
import { validateBody } from "./requestValidator";

export const validateCreateUser = validateBody(createUserSchema);
export const validateUpdateUser = validateBody(updateUserSchema);
