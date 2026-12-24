import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { randomBytes } from "crypto";
import { env } from "../config/env";
import { slowDownFailedLogin } from "./limits";
import { UnauthorizedError } from "../utils/errors";
import * as usersRepository from "../repositories/usersRepository";
import { UserRow } from "../repositories/usersRepository";
import { PASSWORD_HASH_ROUNDS, verifyPassword } from "../utils/passwords";
import { LoginInput, RefreshInput, UserRole } from "@sentinel/shared";

export interface AccessClaims {
  userId: string;
  email: string;
  role: UserRole;
}

interface JwtPayload {
  userId: string;
  email: string;
  type?: "access" | "refresh";
}

// Compared with when there is no such account, so that answer takes as long as a wrong password.
const NO_ACCOUNT_HASH = bcrypt.hashSync(randomBytes(16).toString("hex"), PASSWORD_HASH_ROUNDS);

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  user: {
    id: string;
    email: string;
    role: UserRole;
  };
}

export async function login(input: LoginInput): Promise<AuthTokens> {
  const user = await usersRepository.findUserByEmail(input.email);
  const isPasswordValid = await verifyPassword(input.password, user?.password_hash ?? NO_ACCOUNT_HASH);
  if (!user || user.disabled_at || !isPasswordValid) {
    await slowDownFailedLogin(input.email);
    throw new UnauthorizedError("Invalid email or password");
  }

  const refreshPayload: JwtPayload = { userId: user.id, email: user.email, type: "refresh" };

  const accessToken = signAccessToken(user);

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
      role: user.role,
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
  if (!user || user.disabled_at || !user.refresh_token_hash) {
    throw new UnauthorizedError("Invalid refresh token session");
  }

  const isTokenMatching = await bcrypt.compare(input.refreshToken, user.refresh_token_hash);
  if (!isTokenMatching) {
    throw new UnauthorizedError("Invalid refresh token session");
  }

  return { accessToken: signAccessToken(user) };
}

function signAccessToken({ id, email, role }: UserRow): string {
  return jwt.sign({ userId: id, email, role, type: "access" }, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions["expiresIn"],
  });
}

export function verifyAccessToken(token: string): AccessClaims {
  try {
    const claims = jwt.verify(token, env.JWT_SECRET, { algorithms: ["HS256"] }) as AccessClaims & { type?: string };
    if (claims.type === "access") {
      // Tokens from before Phase 0 have no role. They get the lower one until they expire.
      return { userId: claims.userId, email: claims.email, role: claims.role === "admin" ? "admin" : "viewer" };
    }
  } catch {
    // Every failure gets the same answer.
  }
  throw new UnauthorizedError("Invalid or expired access token");
}

/** Reads the account again, so the dashboard learns about a changed role. */
export async function getCurrentUser(userId: string) {
  const user = await usersRepository.findUserById(userId);
  if (!user || user.disabled_at) {
    throw new UnauthorizedError("This account can no longer sign in");
  }
  return { id: user.id, email: user.email, role: user.role };
}
