import { Request, Response, NextFunction } from "express";
import * as usersRepository from "../repositories/usersRepository";
import { AccessClaims, verifyAccessToken } from "../services/authService";
import { ForbiddenError, UnauthorizedError } from "../utils/errors";

export interface AuthenticatedUserRequest extends Request {
  user?: AccessClaims;
}

/** For reads. Trusts the access token until it expires. */
export function requireAuth(req: AuthenticatedUserRequest, _res: Response, next: NextFunction): void {
  try {
    const [scheme, token] = (req.headers.authorization ?? "").split(" ");
    if (scheme !== "Bearer" || !token) {
      throw new UnauthorizedError("Authentication token is required");
    }
    req.user = verifyAccessToken(token);
    next();
  } catch (error) {
    next(error);
  }
}

/** For writes, after requireAuth. Asks the database, so a lost role counts at once and not at token expiry. */
export async function requireAdmin(req: AuthenticatedUserRequest, _res: Response, next: NextFunction): Promise<void> {
  try {
    const user = req.user && (await usersRepository.findUserById(req.user.userId));
    if (!user || user.disabled_at) {
      throw new UnauthorizedError("This account can no longer sign in");
    }
    if (user.role !== "admin") {
      throw new ForbiddenError("This needs the admin role");
    }
    next();
  } catch (error) {
    next(error);
  }
}
