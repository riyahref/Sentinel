import { networkOf } from "@sentinel/platform";
import { env } from "../config/env";
import { logger } from "../config/logger";
import { RateLimitedError } from "../utils/errors";
import { Limit, RateLimiter } from "./rateLimiter";

const perMinute = (name: string, count: number, burst = count): Limit => ({ name, perMinute: count, burst });

const LOGIN_PER_ACCOUNT_AND_NETWORK = perMinute("login", 5);
const LOGIN_PER_NETWORK = perMinute("login-network", 20);
const REFRESH_PER_NETWORK = perMinute("refresh", 30);
const READS_PER_USER = perMinute("read", 300);
const WRITES_PER_USER = perMinute("write", 60);
const PASSWORD_CHECKS_PER_USER = perMinute("password", 5);
const ERRORS_PER_KEY = perMinute("errors", 600, 100);
const DEPLOYS_PER_KEY = perMinute("deploys", 30);
const INVESTIGATIONS_PER_USER = perMinute("investigations", 5 / 60, 5);

// Twice what one network may try, so only several of them together can exhaust it.
const FAILURES_PER_ACCOUNT = perMinute("login-failures", 10);
const ALERTS_PER_ACCOUNT = perMinute("login-alerts", 0.2, 1);
const ATTACK_DELAY_MS = 1000;

export const limitsRedis = RateLimiter.connect(env.REDIS_URL);
const limiter = new RateLimiter(limitsRedis);

async function enforce(limit: Limit, caller: string): Promise<void> {
  const waitMs = await limiter.consume(limit, caller);
  if (waitMs > 0) {
    throw new RateLimitedError(Math.ceil(waitMs / 1000));
  }
}

const accountKey = (email: string) => email.trim().toLowerCase();

export async function limitLogin(address: string, email: string): Promise<void> {
  const network = networkOf(address);
  await enforce(LOGIN_PER_NETWORK, network);
  await enforce(LOGIN_PER_ACCOUNT_AND_NETWORK, `${network} ${accountKey(email)}`);
}

/**
 * Slows down an attack on one account from many networks, and logs an alert for it. The account is
 * never locked and the right password is never delayed, or a stranger could keep its owner out.
 */
export async function slowDownFailedLogin(email: string): Promise<void> {
  const account = accountKey(email);
  if ((await limiter.consume(FAILURES_PER_ACCOUNT, account)) === 0) {
    return;
  }
  if ((await limiter.consume(ALERTS_PER_ACCOUNT, account)) === 0) {
    logger.error({ event: "login_attack", email: account }, "Many addresses are failing to sign in to one account");
  }
  await new Promise((resolve) => setTimeout(resolve, ATTACK_DELAY_MS));
}

export const limitRefresh = (address: string) => enforce(REFRESH_PER_NETWORK, networkOf(address));

export const limitUser = (userId: string, writes: boolean) => enforce(writes ? WRITES_PER_USER : READS_PER_USER, userId);

export const limitPasswordCheck = (userId: string) => enforce(PASSWORD_CHECKS_PER_USER, userId);

export const limitErrorIngest = (serviceId: string) => enforce(ERRORS_PER_KEY, serviceId);

export const limitDeployIngest = (serviceId: string) => enforce(DEPLOYS_PER_KEY, serviceId);

export const limitInvestigation = (userId: string) => enforce(INVESTIGATIONS_PER_USER, userId);
