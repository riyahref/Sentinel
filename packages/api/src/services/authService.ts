import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { randomBytes, randomUUID } from "crypto";
import { env } from "../config/env";
import { slowDownFailedLogin } from "./limits";
import { UnauthorizedError } from "../utils/errors";
import * as usersRepository from "../repositories/usersRepository";
import { UserRow } from "../repositories/usersRepository";
import { PASSWORD_HASH_ROUNDS, verifyPassword } from "../utils/passwords";
import { rotateSession, startSession } from "./sessionsService";
import { LoginInput, UserRole } from "@sentinel/shared";

export interface AccessClaims {
  userId: string;
  email: string;
  role: UserRole;
  /** Milliseconds since 1970. */
  expiresAt: number;
}

// Compared with when there is no such account, so that answer takes as long as a wrong password.
const NO_ACCOUNT_HASH = bcrypt.hashSync(randomBytes(16).toString("hex"), PASSWORD_HASH_ROUNDS);

const badCredentials = () => new UnauthorizedError("Invalid email or password");

export async function login(input: LoginInput) {
  const user = await usersRepository.findUserByEmail(input.email);
  const isPasswordValid = await verifyPassword(input.password, user?.password_hash ?? NO_ACCOUNT_HASH);
  if (!user || user.disabled_at || !isPasswordValid) {
    await slowDownFailedLogin(input.email);
    throw badCredentials();
  }
  const refreshToken = await startSession(user);
  if (!refreshToken) {
    throw badCredentials();
  }
  return {
    accessToken: signAccessToken(user),
    refreshToken,
    user: { id: user.id, email: user.email, role: user.role },
  };
}

export async function refresh(token: string | undefined) {
  const rotated = token ? await rotateSession(token) : null;
  if (!rotated) {
    throw new UnauthorizedError("The session has ended. Sign in again");
  }
  return { accessToken: signAccessToken(rotated.user), refreshToken: rotated.refreshToken };
}

function signAccessToken({ id, email, role }: UserRow): string {
  return jwt.sign({ userId: id, email, role, type: "access" }, env.JWT_SECRET, {
    // Two tokens from the same second would otherwise be identical, and a client couldn't tell that it got a new one.
    jwtid: randomUUID(),
    expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions["expiresIn"],
  });
}

export function verifyAccessToken(token: string): AccessClaims {
  try {
    const claims = jwt.verify(token, env.JWT_SECRET, { algorithms: ["HS256"] }) as AccessClaims & { type?: string; exp: number };
    if (claims.type === "access") {
      // Tokens from before Phase 0 have no role. They get the lower one until they expire.
      return { userId: claims.userId, email: claims.email, role: claims.role === "admin" ? "admin" : "viewer", expiresAt: claims.exp * 1000 };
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
