import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { env } from "../config/env";
import { UnauthorizedError } from "../utils/errors";
import * as usersRepository from "../repositories/usersRepository";
import { LoginInput, RefreshInput } from "@sentinel/shared";
import { logger } from "../config/logger";

export interface JwtPayload {
  userId: string;
  email: string;
  type?: "access" | "refresh";
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  user: {
    id: string;
    email: string;
  };
}

export async function login(input: LoginInput): Promise<AuthTokens> {
  const user = await usersRepository.findUserByEmail(input.email);
  if (!user) {
    throw new UnauthorizedError("Invalid email or password");
  }

  const isPasswordValid = await bcrypt.compare(input.password, user.password_hash);
  if (!isPasswordValid) {
    throw new UnauthorizedError("Invalid email or password");
  }

  const payload: JwtPayload = { userId: user.id, email: user.email, type: "access" };
  const refreshPayload: JwtPayload = { userId: user.id, email: user.email, type: "refresh" };

  const accessToken = jwt.sign(payload, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions["expiresIn"],
  });

  const refreshToken = jwt.sign(refreshPayload, env.JWT_REFRESH_SECRET, {
    expiresIn: env.JWT_REFRESH_EXPIRES_IN as jwt.SignOptions["expiresIn"],
  });

  const refreshTokenHash = await bcrypt.hash(refreshToken, 10);
  await usersRepository.updateRefreshTokenHash(user.id, refreshTokenHash);

  return {
    accessToken,
    refreshToken,
    user: {
      id: user.id,
      email: user.email,
    },
  };
}

export async function refresh(input: RefreshInput): Promise<{ accessToken: string }> {
  let decoded: JwtPayload;
  try {
    decoded = jwt.verify(input.refreshToken, env.JWT_REFRESH_SECRET) as JwtPayload;
  } catch (err) {
    throw new UnauthorizedError("Invalid or expired refresh token");
  }

  if (decoded.type && decoded.type !== "refresh") {
    throw new UnauthorizedError("Invalid token type");
  }

  const user = await usersRepository.findUserById(decoded.userId);
  if (!user || !user.refresh_token_hash) {
    throw new UnauthorizedError("Invalid refresh token session");
  }

  const isTokenMatching = await bcrypt.compare(input.refreshToken, user.refresh_token_hash);
  if (!isTokenMatching) {
    throw new UnauthorizedError("Invalid refresh token session");
  }

  const accessToken = jwt.sign(
    { userId: user.id, email: user.email, type: "access" },
    env.JWT_SECRET,
    { expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions["expiresIn"] }
  );

  return { accessToken };
}

export function verifyAccessToken(token: string): JwtPayload {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET) as JwtPayload;
    if (payload.type && payload.type !== "access") {
      throw new UnauthorizedError("Invalid token type");
    }
    return payload;
  } catch (err) {
    throw new UnauthorizedError("Invalid or expired access token");
  }
}

export async function ensureDefaultUser(): Promise<void> {
  const count = await usersRepository.countUsers();
  if (count === 0) {
    const defaultEmail = process.env.SENTINEL_ADMIN_EMAIL || "admin@sentinel.local";
    const defaultPassword = process.env.SENTINEL_ADMIN_PASSWORD || "sentinelpass123";
    const hash = await bcrypt.hash(defaultPassword, 10);
    await usersRepository.createUser(defaultEmail, hash, "admin");
    logger.info({ email: defaultEmail }, "Created default operator user account");
  }
}
