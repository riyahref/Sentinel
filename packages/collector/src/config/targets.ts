import { createAddressPolicy, createGuardedHttpClient } from "@sentinel/platform";
import { env } from "./env";
import { logger } from "./logger";

const policy = createAddressPolicy({ allowedPrivateCidrs: env.MONITOR_ALLOWED_PRIVATE_CIDRS });

export const targetClient = createGuardedHttpClient({
  policy,
  ownServices: [env.DATABASE_URL, env.REDIS_URL],
});

export function warnIfPrivateTargetsAreOpen(): void {
  if (policy.allowsAllPrivate) {
    logger.warn(
      "MONITOR_ALLOWED_PRIVATE_CIDRS is not set, so services on private networks can be monitored. " +
        "The next release will block them by default. List the ranges you need, or set it to an empty value to block all."
    );
  }
}
