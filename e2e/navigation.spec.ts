import { expect, test } from "@playwright/test";
import { sendLogin, services, signIn } from "./helpers";

test("a link to a page still leads there after signing in, but signing out forgets it", async ({ page }) => {
  await page.goto("/incidents?show=all");
  await expect(page).toHaveURL(/\/login\?next=/);
  await sendLogin(page);
  await expect(page).toHaveURL(/\/incidents\?show=all$/);
  await expect(page.getByRole("heading", { level: 1, name: "Incidents" })).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("the sign-in never leads to another website", async ({ page, baseURL }) => {
  await signIn(page);
  // Signed in already, so the sign-in page sends on at once.
  for (const next of ["https://evil.example/", "//evil.example", "/\\evil.example", "/\t/evil.example", "javascript:alert(1)"]) {
    await page.goto(`/login?next=${encodeURIComponent(next)}`);
    await expect(page).toHaveURL(new URL("/overview", baseURL).href);
  }
});

test("an address that doesn't exist says so and offers a way back", async ({ page }) => {
  const response = await page.goto("/no/such/page");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This page doesn't exist");
  await page.getByRole("link", { name: "Home page" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("without a network the page says so, keeps its numbers, and recovers by itself", async ({ page, context }) => {
  await signIn(page);
  await context.setOffline(true);
  await page.getByRole("button", { name: "Refresh" }).click();
  const notices = page.getByRole("alert").filter({ hasText: "didn't load" });
  await expect(notices.first()).toContainText("The latest numbers didn't load");
  await expect(services(page)).toBeVisible();
  await context.setOffline(false);
  await expect(notices).toHaveCount(0);
});
