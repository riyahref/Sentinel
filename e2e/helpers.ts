import { Page, expect } from "@playwright/test";

export async function signIn(page: Page, email = process.env.E2E_EMAIL!, password = process.env.E2E_PASSWORD!) {
  await page.goto("/login");
  await page.locator("input[type=email]").fill(email);
  await page.locator("input[type=password]").fill(password);
  await page.getByRole("button", { name: /sign in/i }).click();
  await expect(page.getByRole("heading", { name: "Service Health & Monitoring" })).toBeVisible();
}
