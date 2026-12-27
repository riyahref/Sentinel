import { expect, test } from "@playwright/test";
import { openTab, serviceLink, signIn } from "./helpers";

// scripts/stack-test.js created "Unreachable", whose checks fail every 5 seconds.
test("an admin sets a rule, gets an incident live, acknowledges it and ends it by disabling the rule", async ({ page, context }) => {
  await signIn(page);
  const incidents = await context.newPage();
  await incidents.goto("/incidents");
  await expect(incidents.getByText("No incidents")).toBeVisible();

  await serviceLink(page, "Unreachable").click();
  await openTab(page, "Settings");
  const rules = page.getByRole("region", { name: "Alert rules" });
  await expect(rules.getByText("No rules yet")).toBeVisible();
  await rules.getByRole("button", { name: "Add rule" }).click();
  const dialog = page.getByRole("dialog", { name: "Add rule" });
  await dialog.getByLabel("Failures").fill("0");
  await dialog.getByRole("button", { name: "Save rule" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByLabel("Failures").fill("2");
  await dialog.getByRole("button", { name: "Save rule" }).click();
  await expect(rules.getByText("2 failed checks in a row")).toBeVisible();

  // Without a reload.
  await incidents.getByRole("link", { name: /Unreachable/ }).click({ timeout: 30_000 });
  await incidents.waitForURL(/\/incidents\/[0-9a-f-]+$/);
  const state = incidents.locator("main header");
  await expect(state.getByText("Open", { exact: true })).toBeVisible();
  await expect(incidents.getByRole("heading", { level: 1 })).toContainText("2 failed checks in a row");
  await incidents.getByRole("button", { name: "Acknowledge" }).click();
  const timeline = incidents.getByRole("region", { name: "Timeline" });
  await expect(timeline).toContainText(/Acknowledged by browser-\d+@/);
  await expect(incidents.getByRole("button", { name: "Acknowledge" })).toBeHidden();

  await rules.getByRole("button", { name: "Disable" }).click();
  await page.getByRole("dialog", { name: "Disable rule" }).getByRole("button", { name: "Disable" }).click();
  await expect(rules.getByText("Disabled")).toBeVisible();
  await expect(timeline).toContainText("The alert rule was disabled");
  await expect(state.getByText("Resolved", { exact: true })).toBeVisible();
  // This stack has no webhook, and that must not look like a delivery.
  // An idle notifier looks for work every 5 seconds.
  await expect(async () => {
    await incidents.reload();
    const failed = timeline.getByRole("listitem").filter({ hasText: "Slack was not told that the incident opened" });
    await expect(failed).toContainText("Failed after 1 attempt: SLACK_WEBHOOK_URL is not set", { timeout: 1000 });
  }).toPass({ timeout: 20_000 });

  await rules.getByTitle("Delete rule").click();
  await page.getByRole("dialog", { name: "Delete rule" }).getByRole("button", { name: "Delete" }).click();
  await expect(rules.getByText("No rules yet")).toBeVisible();
});

test("an admin replaces an API key without a gap", async ({ page }) => {
  await signIn(page);
  await serviceLink(page, "Unreachable").click();
  await openTab(page, "Settings");
  const keys = page.getByRole("region", { name: "API keys" });
  await keys.getByRole("button", { name: "Create key" }).click();
  const dialog = page.getByRole("dialog", { name: "Create API key" });
  await dialog.getByLabel("Name").fill("rotated");
  await dialog.getByRole("button", { name: "Create" }).click();
  const key = await keys.getByTestId("new-api-key").innerText();
  // From the page, because only the browser knows where the test's host name leads.
  const report = () =>
    page.evaluate(
      async (key) =>
        (
          await fetch("/v1/errors", {
            method: "POST",
            headers: { "X-Sentinel-Key": key, "Content-Type": "application/json" },
            body: JSON.stringify({ message: "from the browser test" }),
          })
        ).status,
      key
    );
  expect(await report()).toBe(201);

  await page.reload();
  await expect(keys.getByText("rotated")).toBeVisible();
  await expect(page.getByText(key)).toHaveCount(0);
  await keys.getByRole("listitem").filter({ hasText: "rotated" }).getByRole("button", { name: "Revoke" }).click();
  await page.getByRole("dialog", { name: "Revoke API key" }).getByRole("button", { name: "Revoke" }).click();
  await expect(keys.getByRole("listitem").filter({ hasText: "rotated" })).toContainText("Revoked");
  expect(await report()).toBe(401);
});

test("a viewer reads rules and incidents, but can't change them and sees no keys", async ({ page }) => {
  await signIn(page, "viewer");
  await serviceLink(page, "Unreachable").click();
  await openTab(page, "Settings");
  const rules = page.getByRole("region", { name: "Alert rules" });
  await expect(rules.getByText("No rules yet")).toBeVisible();
  await expect(rules.getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "API keys" })).toHaveCount(0);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Incidents" }).click();
  await page.getByRole("link", { name: /Unreachable/ }).first().click();
  await expect(page.getByRole("region", { name: "Timeline" })).toContainText("Acknowledged by a user");
});
