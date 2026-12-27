import { Page, expect, test } from "@playwright/test";
import { openTab, serviceLink, signIn } from "./helpers";

// Would show a dialog, an image or a link, or leave the page, if any of it became HTML.
const HOSTILE = `<img src=x onerror="window.hacked=1"><script>window.hacked=1</script><a href="javascript:window.hacked=1">click</a> {{7*7}}`;

/** With a key of its own, because the other tests replace theirs. */
async function createKey(page: Page): Promise<string> {
  await openTab(page, "Settings");
  const keys = page.getByRole("region", { name: "API keys" });
  await keys.getByRole("button", { name: "Create key" }).click();
  const dialog = page.getByRole("dialog", { name: "Create API key" });
  await dialog.getByLabel("Name").fill("issues");
  await dialog.getByRole("button", { name: "Create" }).click();
  return keys.getByTestId("new-api-key").innerText();
}

const report = (page: Page, key: string, message: string) =>
  page.evaluate(
    async ([key, message]) => {
      const response = await fetch("/v1/errors", {
        method: "POST",
        headers: { "X-Sentinel-Key": key, "Content-Type": "application/json" },
        body: JSON.stringify({ message, stackTrace: `Error: ${message}\n    at ${message} (/app/src/cart.ts:1:1)`, route: message, release: message.slice(0, 60) }),
      });
      return response.status;
    },
    [key, message]
  );

test("an issue shows hostile text as text, and an admin changes its status", async ({ page }) => {
  await signIn(page);
  await serviceLink(page, "Unreachable").click();
  const key = await createKey(page);
  expect(await report(page, key, HOSTILE)).toBe(201);
  expect(await report(page, key, HOSTILE)).toBe(201);

  await openTab(page, "Errors");
  const issues = page.getByRole("region", { name: "Errors" });
  // Another test reports an error too.
  const issue = issues.getByRole("link").filter({ hasText: HOSTILE.slice(0, 80) });
  await expect(issues.getByRole("listitem").filter({ hasText: HOSTILE.slice(0, 80) })).toContainText("2 events");
  await issue.click();
  await page.waitForURL(/\/issues\/[0-9a-f-]+$/);

  const main = page.locator("main");
  await expect(main.getByRole("heading", { level: 1 })).toContainText("<img src=x");
  const events = page.getByRole("region", { name: "Events" });
  await expect(events.getByRole("listitem")).toHaveCount(2);
  await expect(events.locator("pre").first()).toContainText(HOSTILE);
  await expect(main.locator("img, script, a[href^='javascript:']")).toHaveCount(0);
  expect(await page.evaluate(() => "hacked" in window)).toBe(false);

  await main.getByRole("button", { name: "Resolve" }).click();
  await expect(main.getByText("Resolved", { exact: true })).toBeVisible();
  // It happens again.
  expect(await report(page, key, HOSTILE)).toBe(201);
  await page.reload();
  await expect(main.getByText("Back again", { exact: true })).toBeVisible();
  await main.getByRole("button", { name: "Ignore" }).click();
  await expect(main.getByText("Ignored", { exact: true })).toBeVisible();
  await expect(main.getByText("Back again", { exact: true })).toBeHidden();
  await page.reload();
  await expect(main.getByText("Ignored", { exact: true })).toBeVisible();

  await main.getByRole("link", { name: "Errors of Unreachable" }).click();
  await expect(issue).toHaveCount(0);
  await issues.getByLabel("Show").selectOption("ignored");
  await expect(issue).toHaveCount(1);
});

test("a viewer reads an issue, but can't change it", async ({ page }) => {
  await signIn(page, "viewer");
  await serviceLink(page, "Unreachable").click();
  await openTab(page, "Errors");
  const issues = page.getByRole("region", { name: "Errors" });
  await issues.getByLabel("Show").selectOption("all");
  await issues.getByRole("link").first().click();
  await expect(page.getByRole("region", { name: "Events" }).getByRole("listitem").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Resolve|Ignore|Reopen/ })).toHaveCount(0);
});
