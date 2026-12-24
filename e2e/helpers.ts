import { Page, expect } from "@playwright/test";

type Role = "admin" | "viewer";
interface Account {
  email: string;
  password: string;
  role: Role;
}

/** Created by scripts/stack-test.js. One per test, because an account may only sign in 5 times a minute. */
const unused: Account[] = JSON.parse(process.env.E2E_ACCOUNTS ?? "[]");

export async function signIn(page: Page, role: Role = "admin") {
  const index = unused.findIndex((account) => account.role === role);
  if (index === -1) throw new Error(`No unused ${role} left. Raise the number in scripts/stack-test.js`);
  const [account] = unused.splice(index, 1);
  await page.goto("/login");
  await page.locator("input[type=email]").fill(account.email);
  await page.locator("input[type=password]").fill(account.password);
  await page.getByRole("button", { name: /sign in/i }).click();
  await expect(page.getByRole("heading", { name: "Service Health & Monitoring" })).toBeVisible();
}
