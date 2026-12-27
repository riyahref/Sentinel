import { Page, expect } from "@playwright/test";

type Role = "admin" | "viewer";
interface Account {
  email: string;
  password: string;
  role: Role;
}

/** Created by scripts/stack-test.js. One per test, because an account may only sign in 5 times a minute. */
const unused: Account[] = JSON.parse(process.env.E2E_ACCOUNTS ?? "[]");

function takeAccount(role: Role): Account {
  const index = unused.findIndex((account) => account.role === role);
  if (index === -1) throw new Error(`No unused ${role} left. Raise the number in scripts/stack-test.js`);
  return unused.splice(index, 1)[0];
}

export async function signIn(page: Page, role: Role = "admin") {
  const account = takeAccount(role);
  await page.goto("/login");
  await submitLogin(page, account);
}

/** Fills in the form that is already open. Without an account it takes an unused admin. */
export async function submitLogin(page: Page, account: Account = takeAccount("admin")) {
  await sendLogin(page, account);
  await expect(page).toHaveURL(/\/overview$/);
  await expect(services(page)).toBeVisible();
}

export async function sendLogin(page: Page, account: Account = takeAccount("admin")) {
  await page.locator("input[type=email]").fill(account.email);
  await page.locator("input[type=password]").fill(account.password);
  await page.getByRole("button", { name: /sign in/i }).click();
}

/** The list on the overview, which only signed-in people see. */
export const services = (page: Page) => page.getByRole("region", { name: "Services" });

/** Opens a part of the service page, such as "Settings". */
export async function openTab(page: Page, name: string) {
  await page.getByRole("navigation", { name: "Parts of this service" }).getByRole("link", { name }).click();
  await expect(page).toHaveURL(new RegExp(`tab=${name.toLowerCase()}`));
}

/** The open incidents above the list link to the same service names. */
export const serviceLink = (page: Page, name: string) => services(page).getByRole("link", { name });
