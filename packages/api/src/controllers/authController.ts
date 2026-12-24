import { CookieOptions, Request, Response } from "express";
import { AuthenticatedUserRequest } from "../middlewares/requireAuth";
import * as accountsService from "../services/accountsService";
import * as authService from "../services/authService";
import { RefreshToken, endSession } from "../services/sessionsService";

const REFRESH_COOKIE = "sentinel_refresh";
const COOKIE_OPTIONS: CookieOptions = { httpOnly: true, secure: true, sameSite: "strict", path: "/v1/auth" };

const refreshTokenOf = (req: Request): string | undefined => req.cookies?.[REFRESH_COOKIE];

function setRefreshCookie(res: Response, { value, maxAgeSeconds }: RefreshToken): void {
  res.cookie(REFRESH_COOKIE, value, { ...COOKIE_OPTIONS, maxAge: maxAgeSeconds * 1000 });
}

export async function login(req: Request, res: Response): Promise<void> {
  const { refreshToken, ...body } = await authService.login(req.body);
  setRefreshCookie(res, refreshToken);
  res.status(200).json(body);
}

export async function refresh(req: Request, res: Response): Promise<void> {
  const { refreshToken, accessToken } = await authService.refresh(refreshTokenOf(req));
  if (refreshToken) {
    setRefreshCookie(res, refreshToken);
  }
  res.status(200).json({ accessToken });
}

export async function logout(req: Request, res: Response): Promise<void> {
  await endSession(refreshTokenOf(req));
  res.clearCookie(REFRESH_COOKIE, COOKIE_OPTIONS);
  res.status(204).send();
}

export async function changePassword(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  await accountsService.changePassword(req.user!.userId, req.body, refreshTokenOf(req));
  res.status(204).send();
}

export async function me(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  res.status(200).json({ user: await authService.getCurrentUser(req.user!.userId) });
}
