import { expect, test } from "@playwright/test";

test("the home page opens without signing in, asks the API for nothing, and leads to the sign-in", async ({ page }) => {
  const calls: string[] = [];
  const problems: string[] = [];
  page.on("request", (request) => {
    if (/^\/(v1|socket\.io)\//.test(new URL(request.url()).pathname)) calls.push(request.url());
  });
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Know what broke.");
  for (const part of ["Checks that survive crashes", "Many errors, one issue", "Causes with evidence", "What you need when something breaks", "Numbers you can check yourself", "One layer behind another", "Try it on your computer"]) {
    const heading = page.getByRole("heading", { level: 2, name: part });
    await heading.scrollIntoViewIfNeeded();
    await expect(heading).toBeVisible();
  }
  await expect(page.getByText("Measured on one laptop, not in production.")).toBeVisible();
  // The stack's own service must not be on a public page.
  await expect(page.locator("body")).not.toContainText("Unreachable");
  expect(calls).toEqual([]);
  expect(problems).toEqual([]);

  await page.getByRole("navigation").getByRole("link", { name: "Open dashboard" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("with reduced motion the art is a finished picture", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const hero = page.locator("[data-scene]").first();
  await expect(hero).toHaveAttribute("data-scene", "playing");
  expect(await page.evaluate(() => document.getAnimations().filter(({ playState }) => playState === "running").length)).toBe(0);
  await expect(hero.getByText("Checkout is back")).toBeVisible();
  await expect(page.getByRole("button", { name: "Replay" })).toBeHidden();
});
