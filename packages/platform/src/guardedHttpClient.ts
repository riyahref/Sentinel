import dns from "dns";
import net from "net";
import os from "os";
import { Agent, Dispatcher, buildConnector, request } from "undici";
import { AddressPolicy, parseAddress } from "./addressPolicy";

const MAX_URL_LENGTH = 2048;
const MAX_REDIRECTS = 3;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const DISCARD_BYTES = 64 * 1024;
const DISCARD_MS = 1000;
const DEFAULT_PORTS: Record<string, number> = {
  "http:": 80, "https:": 443, "postgres:": 5432, "postgresql:": 5432, "redis:": 6379, "rediss:": 6379,
};

/** The reason never contains the address, because check results are visible to every signed-in user. */
export class TargetNotAllowedError extends Error {
  readonly code = "TARGET_NOT_ALLOWED";
  constructor(readonly reason: string) {
    super(`Target is not allowed: ${reason}`);
    this.name = "TargetNotAllowedError";
  }
}

export interface GuardedClientOptions {
  policy: AddressPolicy;
  /** URLs of Sentinel's own Postgres and Redis. Blocked by address and port, whatever the policy allows. */
  ownServices?: string[];
  /** Replaces DNS in tests. */
  resolve?: (hostname: string) => Promise<string[]>;
  /** How long checkUrl waits for DNS. */
  checkTimeoutMs?: number;
}

export interface GuardedResponse {
  statusCode: number;
  /** Time until the response headers of the last hop. */
  latencyMs: number;
}

export interface GuardedHttpClient {
  /** Fails with a TargetNotAllowedError, a TimeoutError or the network error. */
  get(url: string, options: { timeoutMs: number }): Promise<GuardedResponse>;
  /**
   * Early feedback when a URL is saved. Accepts a name that doesn't resolve, since the service may be
   * down. This is not the protection itself: get() checks again for every connection.
   */
  checkUrl(url: string): Promise<void>;
  close(): Promise<void>;
}

async function resolveWithDns(hostname: string): Promise<string[]> {
  return (await dns.promises.lookup(hostname, { all: true })).map(({ address }) => address);
}

const hostOf = (hostname: string) => hostname.replace(/^\[|\]$/g, "");

function parseTarget(url: string, base?: URL): URL {
  let target: URL;
  try {
    target = new URL(url, base);
  } catch {
    throw new TargetNotAllowedError("the URL is not valid");
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    throw new TargetNotAllowedError("only http and https are supported");
  }
  if (target.username || target.password) {
    throw new TargetNotAllowedError("the URL contains credentials");
  }
  if (target.href.length > MAX_URL_LENGTH) {
    throw new TargetNotAllowedError(`the URL is longer than ${MAX_URL_LENGTH} characters`);
  }
  return target;
}

/** Where a Postgres or Redis URL leads. pg lets ?host= and ?port= replace the ones in front, even when those are missing. */
function locationOf(value: string): { host: string; port: number } {
  const text = value.replace("@/", "@localhost/");
  if (!URL.canParse(text)) {
    // Without the value: it holds a password, and startup errors are printed.
    throw new Error("DATABASE_URL or REDIS_URL is not a valid URL. Percent-encode special characters in the password");
  }
  const url = new URL(text);
  const override = url.protocol.startsWith("postgres") ? url.searchParams : new URLSearchParams();
  return {
    host: hostOf(override.get("host") || decodeURIComponent(url.hostname)),
    port: Number(override.get("port") || url.port) || DEFAULT_PORTS[url.protocol],
  };
}

/** True for every address that reaches this machine's own ports. */
function isThisMachine(address: string): boolean {
  const parsed = parseAddress(address);
  if (!parsed) {
    return false;
  }
  return (
    parsed.range() === "loopback" ||
    parsed.range() === "unspecified" ||
    Object.values(os.networkInterfaces()).some((entries) =>
      entries?.some((entry) => parseAddress(entry.address.split("%")[0])?.toString() === parsed.toString())
    )
  );
}

function isSameHost(a: string, b: string): boolean {
  return parseAddress(a)?.toString() === parseAddress(b)?.toString() || (isThisMachine(a) && isThisMachine(b));
}

export function createGuardedHttpClient({
  policy,
  ownServices = [],
  resolve = resolveWithDns,
  checkTimeoutMs = 3000,
}: GuardedClientOptions): GuardedHttpClient {
  const own = ownServices.map((value) => ({ ...locationOf(value), lastKnown: null as string[] | null }));

  async function isOwnService(address: string, port: number): Promise<boolean> {
    for (const service of own.filter((candidate) => candidate.port === port)) {
      if (net.isIP(service.host)) {
        service.lastKnown = [service.host];
      } else {
        // Looked up every time, because a container gets a new address when it is recreated.
        service.lastKnown = await resolve(service.host).catch(() => service.lastKnown);
      }
      // Until the name has resolved once, any address could be the one, so the port stays blocked.
      if (!service.lastKnown || service.lastKnown.some((known) => isSameHost(known, address))) {
        return true;
      }
    }
    return false;
  }

  /** Returns the addresses a connection may use. One bad address refuses the name as a whole. */
  async function vet(hostname: string, port: number): Promise<string[]> {
    const host = hostOf(hostname);
    // Literals never reach DNS or a lookup hook, so they are handled here.
    const addresses = net.isIP(host) ? [host] : await resolve(host);
    if (addresses.length === 0) {
      throw new Error("The name has no addresses");
    }
    for (const address of addresses) {
      const reason = policy.check(address);
      if (reason) {
        throw new TargetNotAllowedError(reason);
      }
      if (await isOwnService(address, port)) {
        throw new TargetNotAllowedError("Sentinel's own database");
      }
    }
    return addresses;
  }

  const connect: buildConnector.connector = (options, callback) => {
    const port = Number(options.port) || DEFAULT_PORTS[options.protocol];
    vet(options.hostname, port).then(
      (addresses) => {
        const vetted = addresses.map((address) => ({ address, family: net.isIP(address) }));
        // The socket gets the vetted addresses instead of asking DNS again, which could answer differently.
        // It answers on the next tick, like DNS does. Otherwise a connection that fails at once emits its error
        // before undici listens for it, which ends the process.
        const lookup: net.LookupFunction = (_hostname, lookupOptions, done) =>
          process.nextTick(() =>
            lookupOptions.all ? done(null, vetted) : done(null, vetted[0].address, vetted[0].family)
          );
        buildConnector({ lookup, allowH2: false })(options, callback);
      }
    ).catch((error) => callback(error, null));
  };
  // pipelining: 0 closes each connection after its response. A target could otherwise ask to keep many open,
  // and every check should test DNS and the connection as well.
  const agent = new Agent({ connect, allowH2: false, pipelining: 0 });

  /** Reads a little, so a small response can finish normally, then gives up on the rest. */
  async function discard(body: Dispatcher.ResponseData["body"], signal: AbortSignal): Promise<void> {
    try {
      await body.dump({ limit: DISCARD_BYTES, signal: AbortSignal.any([signal, AbortSignal.timeout(DISCARD_MS)]) });
    } catch {
      // The status is already known. A body that breaks off doesn't change it.
    }
  }

  return {
    async get(url, { timeoutMs }) {
      const signal = AbortSignal.timeout(timeoutMs);
      const startedAt = performance.now();
      let target = parseTarget(url);
      for (let redirects = 0; ; redirects++) {
        const { statusCode, headers, body } = await request(target, {
          dispatcher: agent,
          signal,
          headers: { accept: "*/*", "user-agent": "sentinel" },
        });
        const latencyMs = Math.round(performance.now() - startedAt);
        await discard(body, signal);

        const location = Array.isArray(headers.location) ? headers.location[0] : headers.location;
        if (!REDIRECT_STATUSES.has(statusCode) || !location) {
          return { statusCode, latencyMs };
        }
        if (redirects === MAX_REDIRECTS) {
          throw new Error("Too many redirects");
        }
        target = parseTarget(location, target);
      }
    },

    async checkUrl(url) {
      const target = parseTarget(url);
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<void>((done) => (timer = setTimeout(done, checkTimeoutMs)));
      const check = vet(target.hostname, Number(target.port) || DEFAULT_PORTS[target.protocol]).then(
        () => undefined,
        (error) => {
          if (error instanceof TargetNotAllowedError) throw error;
        }
      );
      try {
        await Promise.race([check, timeout]);
      } finally {
        clearTimeout(timer);
      }
    },

    close: () => agent.destroy(),
  };
}
