import { Request, Response, NextFunction } from "express";
import { verifyAccessToken, JwtPayload } from "../services/authService";
import { UnauthorizedError } from "../utils/errors";

export interface AuthenticatedUserRequest extends Request {
  user?: JwtPayload;
}

export function requireAuth(
  req: AuthenticatedUserRequest,
  _res: Response,
  next: NextFunction
): void {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      throw new UnauthorizedError("Authentication token is required");
    }

    const token = authHeader.substring(7).trim();
    if (!token) {
      throw new UnauthorizedError("Authentication token is required");
    }

    const payload = verifyAccessToken(token);
    req.user = payload;
    next();
  } catch (error) {
    next(error);
  }
}
