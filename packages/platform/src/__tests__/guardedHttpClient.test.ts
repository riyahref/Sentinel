import { spawnSync } from "child_process";
import http from "http";
import net, { AddressInfo } from "net";
import path from "path";
import { createAddressPolicy } from "../addressPolicy";
import { GuardedClientOptions, TargetNotAllowedError, createGuardedHttpClient } from "../guardedHttpClient";

type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => void;

let handler: Handler;
let requests: string[];
let port: number;
let secondPort: number;
const server = http.createServer((req, res) => {
  requests.push(`${req.headers.host}${req.url}`);
  handler(req, res);
});
const second = http.createServer((_req, res) => res.writeHead(418).end());

const listen = (target: http.Server, host: string) =>
  new Promise<number>((resolve) => target.listen(0, host, () => resolve((target.address() as AddressInfo).port)));

beforeAll(async () => {
  port = await listen(server, "127.0.0.1");
  secondPort = await listen(second, "127.0.0.1");
});
beforeEach(() => {
  requests = [];
  handler = (_req, res) => res.writeHead(204).end();
});
afterAll(async () => {
  server.closeAllConnections();
  await Promise.all([server, second].map((target) => new Promise((resolve) => target.close(resolve))));
});

const ADDRESSES: Record<string, string[]> = {
  "local.test": ["127.0.0.1"],
  "metadata.test": ["169.254.169.254"],
  "private.test": ["10.0.0.5"],
  "mixed.test": ["127.0.0.1", "169.254.169.254"],
  "postgres.internal": ["127.0.0.1"],
};
let lookups: string[];

function client(options: Partial<GuardedClientOptions> = {}) {
  lookups = [];
  return createGuardedHttpClient({
    policy: createAddressPolicy({ allowedPrivateCidrs: "127.0.0.0/8" }),
    resolve: async (hostname) => {
      lookups.push(hostname);
      const found = ADDRESSES[hostname];
      if (!found) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: "ENOTFOUND" });
      return found;
    },
    ...options,
  });
}
const get = (url: string, options?: Partial<GuardedClientOptions>, timeoutMs = 2000) => client(options).get(url, { timeoutMs });

describe("allowed targets", () => {
  it("connects to an address literal and to a name", async () => {
    expect((await get(`http://127.0.0.1:${port}/a?b=c`)).statusCode).toBe(204);
    expect((await get(`http://local.test:${port}/`)).statusCode).toBe(204);
    expect(requests).toEqual([`127.0.0.1:${port}/a?b=c`, `local.test:${port}/`]);
  });

  it("measures the time to the response headers, not the body", async () => {
    handler = (_req, res) => {
      res.writeHead(200);
      res.write("start");
      setTimeout(() => res.end("end"), 600);
    };
    const { statusCode, latencyMs } = await get(`http://127.0.0.1:${port}/`);
    expect(statusCode).toBe(200);
    expect(latencyMs).toBeLessThan(500);
  });

  it("doesn't download an endless body", async () => {
    let closed!: () => void;
    const disconnected = new Promise<void>((resolve) => (closed = resolve));
    handler = (_req, res) => {
      res.writeHead(200);
      const send = () => {
        while (!res.destroyed && res.write(Buffer.alloc(65_536)));
      };
      res.on("drain", send).on("close", closed);
      send();
    };
    const startedAt = Date.now();
    expect((await get(`http://127.0.0.1:${port}/`, {}, 60_000)).statusCode).toBe(200);
    await disconnected;
    // Far below the timeout, so it was the limit on the body that ended the connection.
    expect(Date.now() - startedAt).toBeLessThan(5000);
  });

  it("closes the connection after each check, whatever the server asks for", async () => {
    const keepAlive = http.createServer((_req, res) => res.writeHead(200, { "Keep-Alive": "timeout=600" }).end("ok"));
    // Its own limit is far away, so only the client can end the connection this early.
    keepAlive.keepAliveTimeout = 600_000;
    const closed = new Promise<void>((resolve) => keepAlive.on("connection", (socket) => socket.on("close", () => resolve())));
    const keepAlivePort = await listen(keepAlive, "127.0.0.1");
    await get(`http://local.test:${keepAlivePort}/`);
    await closed;
    await new Promise((resolve) => keepAlive.close(resolve));
  });
});

describe("blocked targets", () => {
  it.each([
    "http://169.254.169.254/latest/meta-data/",
    "http://[::ffff:169.254.169.254]/",
    "http://[fd00:ec2::254]/",
    "http://2852039166/",
    "http://0xa9fea9fe/",
    "http://0251.0376.0251.0376/",
    "http://169.254.43518/",
    "http://10.0.0.5/",
    "http://167772165/",
    "http://012.0.0.5/",
    "http://[::1]/",
    "http://0/",
    "http://metadata.test/",
    "http://private.test/",
    "http://mixed.test/",
  ])("%s", async (url) => {
    await expect(get(url)).rejects.toBeInstanceOf(TargetNotAllowedError);
    await expect(client().checkUrl(url)).rejects.toBeInstanceOf(TargetNotAllowedError);
  });

  it.each([
    ["another protocol", "ftp://local.test/"],
    ["a file", "file:///etc/passwd"],
    ["credentials", "http://user:pass@local.test/"],
    ["a user name", "http://user@local.test/"],
    ["over 2,048 characters", `http://local.test/${"a".repeat(2048)}`],
    ["not a URL", "nonsense"],
  ])("a URL with %s", async (_name, url) => {
    await expect(get(url)).rejects.toBeInstanceOf(TargetNotAllowedError);
    await expect(client().checkUrl(url)).rejects.toBeInstanceOf(TargetNotAllowedError);
    expect(requests).toEqual([]);
  });

  it("doesn't put the address into the message, because viewers can read it", async () => {
    await expect(get("http://private.test/secret?token=abc")).rejects.toThrow(/^Target is not allowed: private address$/);
  });
});

describe("a name that changes its address (rebinding)", () => {
  it("is refused at connect time after passing the check at creation", async () => {
    const answers = [["127.0.0.1"], ["169.254.169.254"]];
    const guarded = client({ resolve: async () => answers.shift()! });
    await guarded.checkUrl(`http://rebind.test:${port}/`);
    await expect(guarded.get(`http://rebind.test:${port}/`, { timeoutMs: 2000 })).rejects.toBeInstanceOf(TargetNotAllowedError);
    expect(requests).toEqual([]);
  });

  it("connects to the address it checked, with one lookup per connection", async () => {
    let count = 0;
    const response = await get(`http://rebind.test:${port}/`, {
      resolve: async () => (++count === 1 ? ["127.0.0.1"] : ["169.254.169.254"]),
    });
    expect(response.statusCode).toBe(204);
    expect(count).toBe(1);
  });
});

describe("redirects", () => {
  const redirectTo = (location: string | undefined, status = 302): Handler => (_req, res) =>
    res.writeHead(status, location === undefined ? {} : { Location: location }).end();

  it.each([301, 302, 303, 307, 308])("follows %i", async (status) => {
    handler = (req, res) =>
      req.url === "/" ? redirectTo("/next", status)(req, res) : res.writeHead(200).end();
    expect((await get(`http://local.test:${port}/`)).statusCode).toBe(200);
    expect(requests).toHaveLength(2);
  });

  it.each([
    "http://169.254.169.254/latest/meta-data/",
    "http://metadata.test/",
    "http://[::ffff:a9fe:a9fe]/",
    "//10.0.0.5/",
    "file:///etc/passwd",
    "http://user:pass@local.test/",
  ])("refuses one to %s", async (location) => {
    handler = redirectTo(location);
    await expect(get(`http://local.test:${port}/`)).rejects.toBeInstanceOf(TargetNotAllowedError);
    expect(requests).toHaveLength(1);
  });

  it("follows 3 and refuses the fourth", async () => {
    const chain = (length: number): Handler => (req, res) => {
      const step = Number(req.url!.slice(1));
      if (step < length) redirectTo(`/${step + 1}`)(req, res);
      else res.writeHead(200).end();
    };
    handler = chain(3);
    expect((await get(`http://local.test:${port}/0`)).statusCode).toBe(200);
    requests = [];
    handler = chain(4);
    await expect(get(`http://local.test:${port}/0`)).rejects.toThrow("Too many redirects");
    expect(requests).toHaveLength(4);
  });

  it("returns a redirect status without a location as it is", async () => {
    handler = redirectTo(undefined);
    expect((await get(`http://local.test:${port}/`)).statusCode).toBe(302);
  });

  it("applies one timeout to the whole chain", async () => {
    handler = (_req, res) => setTimeout(() => res.writeHead(302, { Location: "/again" }).end(), 200);
    await expect(get(`http://local.test:${port}/`, {}, 300)).rejects.toMatchObject({ name: "TimeoutError" });
  });
});

describe("Sentinel's own Postgres and Redis", () => {
  const own = (address = "postgres.internal") => ({ ownServices: [`postgres://u:p@${address}:${port}/db`] });

  it("are blocked by address and port, under any name", async () => {
    for (const host of ["127.0.0.1", "local.test", "postgres.internal", "127.0.0.2"]) {
      await expect(get(`http://${host}:${port}/`, own())).rejects.toThrow("Sentinel's own database");
      await expect(client(own()).checkUrl(`http://${host}:${port}/`)).rejects.toThrow("Sentinel's own database");
    }
    expect(requests).toEqual([]);
  });

  it("don't block other ports on the same address", async () => {
    expect((await get(`http://127.0.0.1:${secondPort}/`, own())).statusCode).toBe(418);
  });

  it("are recognised through this machine's other addresses", async () => {
    const external = Object.values(require("os").networkInterfaces() as NodeJS.Dict<import("os").NetworkInterfaceInfo[]>)
      .flat()
      .find((entry) => entry && !entry.internal && entry.family === "IPv4" && !entry.address.startsWith("169.254."));
    if (!external) return;
    const policy = createAddressPolicy({ allowedPrivateCidrs: undefined });
    await expect(get(`http://${external.address}:${port}/`, { ...own(), policy })).rejects.toThrow("Sentinel's own database");
  });

  it("use the default port when the URL has none", async () => {
    const guarded = client({ ownServices: ["redis://127.0.0.1", "postgres://127.0.0.1/db"] });
    await expect(guarded.checkUrl("http://127.0.0.1:6379/")).rejects.toThrow("Sentinel's own database");
    await expect(guarded.checkUrl("http://127.0.0.1:5432/")).rejects.toThrow("Sentinel's own database");
    await guarded.checkUrl("http://127.0.0.1:6380/");
  });

  it("are recognised by the ?host= and ?port= that pg accepts", async () => {
    for (const url of [
      `postgres://u:p@elsewhere.invalid/db?host=127.0.0.1&port=${port}`,
      `postgres://u:p@elsewhere.invalid:${port}/db?host=127.0.0.1`,
      `postgres://u:p@/db?host=127.0.0.1&port=${port}`,
    ]) {
      await expect(client({ ownServices: [url] }).checkUrl(`http://127.0.0.1:${port}/`)).rejects.toThrow("Sentinel's own database");
    }
  });

  it("stay blocked while their name can't be resolved for a moment", async () => {
    let resolvable = true;
    const guarded = client({
      ...own("db.internal"),
      resolve: async () => {
        if (!resolvable) throw new Error("EAI_AGAIN");
        return ["127.0.0.1"];
      },
    });
    await expect(guarded.checkUrl(`http://127.0.0.1:${port}/`)).rejects.toThrow("Sentinel's own database");
    resolvable = false;
    await expect(guarded.checkUrl(`http://127.0.0.1:${port}/`)).rejects.toThrow("Sentinel's own database");
  });
});

describe("Sentinel's own services with unusual settings", () => {
  it("are matched when their address is the unspecified one", async () => {
    const guarded = client({ ownServices: [`postgres://0.0.0.0:${port}/db`] });
    await expect(guarded.checkUrl(`http://127.0.0.1:${port}/`)).rejects.toThrow("Sentinel's own database");
  });

  it("block their port on every address until their name has resolved once", async () => {
    const guarded = client({ ownServices: [`postgres://unknown.internal:${port}/db`] });
    await expect(guarded.checkUrl(`http://127.0.0.1:${port}/`)).rejects.toThrow("Sentinel's own database");
    await guarded.checkUrl(`http://127.0.0.1:${secondPort}/`);
  });

  it("follow a name to its new address", async () => {
    let address = "127.0.0.9";
    const policy = createAddressPolicy({ allowedPrivateCidrs: undefined });
    const guarded = client({ policy, ownServices: ["postgres://db.internal:5999/db"], resolve: async () => [address] });
    await expect(guarded.checkUrl("http://127.0.0.1:5999/")).rejects.toThrow("Sentinel's own database");
    address = "10.0.0.7";
    await expect(guarded.checkUrl("http://10.0.0.7:5999/")).rejects.toThrow("Sentinel's own database");
    await guarded.checkUrl("http://10.0.0.8:5999/");
  });

  it("report an unreadable URL without its password", () => {
    let error: unknown;
    try {
      client({ ownServices: ["postgres://user:pa#ss-word@db:5432/x"] });
    } catch (caught) {
      error = caught;
    }
    expect(String(error)).toContain("DATABASE_URL or REDIS_URL");
    expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain("ss-word");
  });
});

describe("failures", () => {
  // In a process of its own, because Jest hides errors that would end the collector.
  it.each([
    ["a port that can't be connected to", "https://local.test:0/", "127.0.0.1"],
    ["an address without a route", "https://v6only.test/", "fd12:3456::1"],
    ["a name without addresses", "https://empty.test/", ""],
  ])("%s doesn't end the process", (_name, url, address) => {
    const script = `
      const { createAddressPolicy, createGuardedHttpClient } = require("./src");
      const client = createGuardedHttpClient({
        policy: createAddressPolicy({ allowedPrivateCidrs: undefined }),
        resolve: async () => ${JSON.stringify(address ? [address] : [])},
      });
      client.get(${JSON.stringify(url)}, { timeoutMs: 1000 }).then(
        () => console.log("answered"),
        () => setTimeout(() => console.log("survived"), 200)
      );`;
    const child = spawnSync(process.execPath, ["-r", "ts-node/register/transpile-only", "-e", script], {
      cwd: path.resolve(__dirname, "../.."),
      encoding: "utf8",
    });
    expect(child.stderr).toBe("");
    expect(child.stdout.trim()).toBe("survived");
  }, 30_000);

  it("times out with a recognisable error", async () => {
    handler = () => {};
    await expect(get(`http://127.0.0.1:${port}/`, {}, 200)).rejects.toMatchObject({ name: "TimeoutError" });
  });

  it("times out while a name resolves", async () => {
    await expect(get("http://slow.test/", { resolve: () => new Promise(() => {}) }, 200)).rejects.toMatchObject({
      name: "TimeoutError",
    });
  });

  it("reports a refused connection", async () => {
    const closed = net.createServer().listen(0, "127.0.0.1");
    await new Promise((resolve) => closed.once("listening", resolve));
    const { port: unused } = closed.address() as AddressInfo;
    await new Promise((resolve) => closed.close(resolve));
    await expect(get(`http://127.0.0.1:${unused}/`)).rejects.toMatchObject({ code: "ECONNREFUSED" });
  });

  it("reports a name that doesn't resolve, but accepts it at creation because the service may be down", async () => {
    await expect(get("http://nowhere.test/")).rejects.toMatchObject({ code: "ENOTFOUND" });
    await expect(client().checkUrl("http://nowhere.test/")).resolves.toBeUndefined();
  });

  it("accepts a name at creation when DNS takes too long, since every check looks again", async () => {
    const guarded = client({ resolve: () => new Promise(() => {}), checkTimeoutMs: 100 });
    await expect(guarded.checkUrl("http://slow.test/")).resolves.toBeUndefined();
  });
});
