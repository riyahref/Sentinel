import { Page, expect, test } from "@playwright/test";
import { serviceLink, services, signIn, submitLogin } from "./helpers";

const REFRESH = "**/v1/auth/refresh";

/** Counts refresh requests from now on. */
function countRefreshes(page: Page) {
  const seen: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/v1/auth/refresh") seen.push(request.method());
  });
  return seen;
}

/** Answers with 401 as long as the request carries `token`, like an API for which it has expired. */
async function expireToken(page: Page) {
  let expired: string | undefined;
  await page.route("**/v1/services**", async (route) => {
    const token = route.request().headers().authorization;
    expired ??= token;
    if (token === expired) {
      await route.fulfill({ status: 401, json: { error: { code: "UNAUTHORIZED", message: "expired" } } });
    } else {
      await route.fallback();
    }
  });
}

test("the login form holds no default credentials", async ({ page }) => {
  await page.goto("/overview");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.locator("input[type=email]")).toHaveValue("");
  await expect(page.locator("input[type=password]")).toHaveValue("");
});

test("signs in, stays signed in after a reload, and signs out for good", async ({ page, context }) => {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (/Content Security Policy/i.test(message.text())) problems.push(message.text());
  });
  await signIn(page);
  await page.reload();
  await expect(services(page)).toBeVisible();
  expect(problems).toEqual([]);

  const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));
  expect(stored).toBe('[{},{},""]');
  const [cookie] = await context.cookies(new URL("/v1/auth/refresh", page.url()).href);
  expect(cookie).toMatchObject({ name: "sentinel_refresh", httpOnly: true, secure: true, sameSite: "Strict", path: "/v1/auth" });

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  // The old cookie is worthless even for someone who kept a copy.
  await context.addCookies([cookie]);
  await page.goto("/overview");
  await expect(page).toHaveURL(/\/login$/);
});

test("parallel 401s cause one refresh, and every request succeeds afterwards", async ({ page }) => {
  await signIn(page);
  const link = serviceLink(page, "Unreachable");
  await expect(link).toBeVisible();
  await expireToken(page);
  const refreshes = countRefreshes(page);
  const answers: number[] = [];
  page.on("response", (response) => {
    if (/\/v1\/services\/[^/]+/.test(response.url())) answers.push(response.status());
  });
  await link.click(); // The detail page sends 4 requests at once.
  await expect(page.getByText("The service didn't load.")).toBeHidden();
  await expect.poll(() => answers.filter((status) => status === 200).length).toBeGreaterThanOrEqual(4);
  expect(answers.filter((status) => status === 401).length).toBeGreaterThanOrEqual(4);
  expect(refreshes).toEqual(["POST"]);
  await expect(page).toHaveURL(/\/services\//);
});

test("two tabs reloading together both stay signed in", async ({ page, context }) => {
  await signIn(page);
  const second = await context.newPage();
  await second.goto("/overview");
  for (let round = 0; round < 3; round++) {
    await Promise.all([page.reload(), second.reload()]);
    await expect(services(page)).toBeVisible();
    await expect(services(second)).toBeVisible();
  }
});

test("an API outage doesn't sign anyone out, an ended session does", async ({ page }) => {
  await signIn(page);
  await page.route(REFRESH, (route) => route.fulfill({ status: 503, json: { error: { code: "UNAVAILABLE", message: "down" } } }));
  await page.reload();
  await page.waitForResponse(REFRESH);
  await expect(page).not.toHaveURL(/\/login$/);
  await page.unroute(REFRESH);
  await expect(services(page)).toBeVisible();

  await page.route(REFRESH, (route) => route.fulfill({ status: 401, json: { error: { code: "UNAUTHORIZED", message: "ended" } } }));
  await expireToken(page);
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("a slow 401 from before the login doesn't end the new session", async ({ page }) => {
  let answered = false;
  await page.route(
    REFRESH,
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 4000));
      await route.fulfill({ status: 401, json: { error: { code: "UNAUTHORIZED", message: "no session" } } });
      answered = true;
    },
    { times: 1 }
  );
  await page.goto("/login");
  await submitLogin(page);
  expect(answered).toBe(false);

  await expect.poll(() => answered, { timeout: 10_000 }).toBe(true);
  // The token must still be there as well: without it this request would need another refresh.
  const refreshes = countRefreshes(page);
  const reload = page.waitForResponse((response) => new URL(response.url()).pathname === "/v1/services");
  await page.getByRole("button", { name: "Refresh" }).click();
  expect((await reload).status()).toBe(200);
  expect(refreshes).toEqual([]);
  await expect(services(page)).toBeVisible();
  await expect(page).not.toHaveURL(/\/login$/);
});

test("live updates change the page, and return with a new token after the server ends the connection", async ({ page }) => {
  // Without WebSockets everything goes through requests that the test can see and answer.
  await page.routeWebSocket(/\/socket\.io\//, (socket) => socket.close());
  const tokens: string[] = [];
  let endConnection = false;
  await page.route(/\/socket\.io\/.*transport=polling/, async (route) => {
    const token = /"token":"([^"]+)"/.exec(route.request().postData() ?? "")?.[1];
    if (token) tokens.push(token);
    if (endConnection && route.request().method() === "GET") {
      endConnection = false;
      // Socket.IO's own "disconnected by the server", as the API sends it when a token expires.
      await route.fulfill({ contentType: "text/plain", body: "41" });
    } else {
      await route.continue();
    }
  });
  await signIn(page);

  // The stack test's service is checked every 5 seconds.
  const lastCheck = services(page)
    .getByRole("listitem")
    .filter({ has: page.getByRole("link", { name: "Unreachable" }) })
    .getByTestId("last-check")
    .locator("time");
  await expect(lastCheck).toHaveAttribute("datetime", /\d/);
  const waitForLiveChange = async () => {
    let loads = 0;
    const count = (request: { url(): string }) => void (new URL(request.url()).pathname === "/v1/services" && loads++);
    page.on("request", count);
    // Not the text: "5 s ago" changes by itself.
    const before = (await lastCheck.getAttribute("datetime"))!;
    await expect(lastCheck).not.toHaveAttribute("datetime", before, { timeout: 30_000 });
    page.off("request", count);
    expect(loads).toBe(0);
  };
  await waitForLiveChange();
  expect(tokens).toHaveLength(1);

  // What happened in between was missed, so the page loads everything once more.
  const reload = page.waitForResponse((response) => new URL(response.url()).pathname === "/v1/services");
  endConnection = true;
  await expect.poll(() => tokens.length, { timeout: 30_000 }).toBe(2);
  expect(tokens[1]).not.toBe(tokens[0]);
  expect((await reload).status()).toBe(200);
  await waitForLiveChange();
});
