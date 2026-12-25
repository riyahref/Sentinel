import { NextFunction, Request, RequestHandler, Response } from "express";
import * as limits from "../services/limits";
import { asyncHandler } from "../utils/asyncHandler";
import { AuthenticatedRequest } from "./apiKeyAuth";
import { AuthenticatedUserRequest } from "./requireAuth";

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const limitBy = (check: (req: Request) => Promise<void>): RequestHandler =>
  asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
    await check(req);
    next();
  });

// req.ip follows the "trust proxy" setting in app.ts.
const addressOf = (req: Request) => req.ip ?? "unknown";

/** After validateLogin. */
export const limitLogin = limitBy((req) => limits.limitLogin(addressOf(req), req.body.email));

export const limitRefresh = limitBy((req) => limits.limitRefresh(addressOf(req)));

/** After requireAuth. */
export const limitUser = limitBy((req: AuthenticatedUserRequest) =>
  limits.limitUser(req.user!.userId, !READ_METHODS.has(req.method))
);

/** After requireAuth. */
export const limitPasswordCheck = limitBy((req: AuthenticatedUserRequest) => limits.limitPasswordCheck(req.user!.userId));

/** After apiKeyAuth. */
export const limitErrorIngest = limitBy((req: AuthenticatedRequest) => limits.limitErrorIngest(req.service!.id));

/** After apiKeyAuth. */
export const limitDeployIngest = limitBy((req: AuthenticatedRequest) => limits.limitDeployIngest(req.service!.id));

/** After requireAuth. */
export const limitInvestigation = limitBy((req: AuthenticatedUserRequest) => limits.limitInvestigation(req.user!.userId));
