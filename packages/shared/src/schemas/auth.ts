import { z } from "zod";

export const loginSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: z.string().min(1, "Password is required"),
});

export type LoginInput = z.infer<typeof loginSchema>;

const BCRYPT_MAX_BYTES = 72;

export const newPasswordSchema = z
  .string()
  .min(12, "Use at least 12 characters")
  .refine((value) => new TextEncoder().encode(value).length <= BCRYPT_MAX_BYTES, "Use at most 72 bytes");

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "The current password is required"),
  newPassword: newPasswordSchema,
});

export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const userRoleSchema = z.enum(["admin", "viewer"]);

export type UserRole = z.infer<typeof userRoleSchema>;

export const createUserSchema = z.object({
  email: z.string().trim().max(255).email("Invalid email address"),
  password: newPasswordSchema,
  role: userRoleSchema,
});

export type CreateUserInput = z.infer<typeof createUserSchema>;

export const updateUserSchema = z
  .object({ role: userRoleSchema.optional(), disabled: z.boolean().optional() })
  .refine((change) => change.role !== undefined || change.disabled !== undefined, "Send role, disabled or both");

export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export const refreshSchema = z.object({
  refreshToken: z.string().min(1, "Refresh token is required"),
});

export type RefreshInput = z.infer<typeof refreshSchema>;
