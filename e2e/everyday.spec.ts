import { Page, expect, test } from "@playwright/test";
import { serviceLink, services, signIn } from "./helpers";

const HOSTILE = `<img src=x onerror="window.hacked=1"> [click](javascript:alert(1))`;

const sidewaysScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test("finds a failing service with the keyboard alone", async ({ page }) => {
  await signIn(page);
  await page.keyboard.press("Control+k");
  const search = page.getByRole("combobox", { name: "Search services and pages" });
  await expect(search).toBeFocused();
  await page.keyboard.type("unreach");
  await expect(page.getByRole("option", { name: /Unreachable/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Unreachable" })).toBeVisible();
  await expect(page.locator("main header")).toContainText("Down");

  // Along the tabs, without a mouse.
  await page.getByRole("link", { name: "All services" }).focus();
  for (let step = 0; step < 8; step++) {
    await page.keyboard.press("Tab");
    if (await page.evaluate(() => document.activeElement?.textContent === "Deploys")) break;
  }
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "Deploys" })).toContainText("No deploy was reported yet");

  // A dialog keeps the focus and gives it back.
  await page.goto("/overview");
  const add = page.getByRole("button", { name: "Add service" });
  await add.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(add).toBeFocused();
});

test("filters the list by status and by name", async ({ page }) => {
  await signIn(page, "viewer");
  await services(page).getByRole("group", { name: "Filter by status" }).getByRole("button", { name: /^Down/ }).click();
  await expect(serviceLink(page, "Unreachable")).toBeVisible();
  await services(page).getByRole("searchbox", { name: "Find a service" }).fill("no such name");
  await expect(services(page).getByText("No service matches “no such name”.")).toBeVisible();
  await services(page).getByRole("button", { name: "Show all services" }).click();
  await expect(serviceLink(page, "Unreachable")).toBeVisible();
});

test("works on a phone, with every screen in the menu and none wider than the screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, "viewer");
  expect(await sidewaysScroll(page)).toBe(0);
  for (const name of ["Incidents", "Runbooks", "Settings", "Overview"]) {
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name }).click();
    await expect(page).toHaveURL(new RegExp(`/${name.toLowerCase()}$`));
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main" })).toBeHidden();
    expect(await sidewaysScroll(page)).toBe(0);
  }
  await serviceLink(page, "Unreachable").click();
  const tabs = page.getByRole("navigation", { name: "Parts of this service" });
  for (const name of ["Incidents", "Errors", "Deploys", "Settings"]) {
    await tabs.getByRole("link", { name }).click();
    await expect(tabs.getByRole("link", { name })).toHaveAttribute("aria-current", "page");
    expect(await sidewaysScroll(page)).toBe(0);
  }
});

test("an admin writes, finds, changes and deletes a runbook, which stays text", async ({ page }) => {
  await signIn(page);
  await page.goto("/runbooks");
  await page.getByRole("link", { name: "Write a runbook" }).click();
  await page.getByLabel("Title").fill("Certificate of the shop");
  await page.getByLabel("What to do").fill(`# Look first\n\n1. Read the date\n2. ${HOSTILE}\n\n    openssl x509 -enddate`);
  await page.getByRole("checkbox", { name: "Failed checks in a row" }).check();
  await page.getByRole("checkbox", { name: "Unreachable" }).check();
  await page.getByRole("button", { name: "Save runbook" }).click();

  const text = page.getByRole("article", { name: "What to do" });
  await expect(text.getByRole("heading", { name: "Look first" })).toBeVisible();
  await expect(text).toContainText(HOSTILE);
  await expect(text.locator("img, a, script")).toHaveCount(0);
  expect(await page.evaluate(() => "hacked" in window)).toBe(false);
  await expect(page.locator("main").getByRole("link", { name: "Unreachable" })).toBeVisible();

  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Title").fill("Certificate has expired");
  await page.getByRole("button", { name: "Save runbook" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Certificate has expired" })).toBeVisible();

  await page.getByRole("link", { name: "All runbooks" }).click();
  await page.getByRole("searchbox", { name: "Search the runbooks" }).fill("certificate");
  await page.getByRole("list", { name: "Runbooks" }).getByRole("link", { name: "Certificate has expired" }).click();
  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("dialog", { name: "Delete runbook" }).getByRole("button", { name: "Delete" }).click();
  await expect(page).toHaveURL(/\/runbooks$/);
  await expect(page.getByText("No runbooks yet")).toBeVisible();
});

test("an admin adds a person, who changes the password; then loses access", async ({ page, browser }) => {
  const email = `new-${Date.now()}@sentinel.test`;
  await signIn(page);
  await page.goto("/settings");
  const people = page.getByRole("region", { name: "People" });
  await people.getByRole("button", { name: "Add person" }).click();
  const dialog = page.getByRole("dialog", { name: "Add person" });
  await dialog.getByLabel("Email").fill(email);
  await dialog.getByLabel("First password").fill("the first password");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  const row = people.getByRole("listitem").filter({ hasText: email });
  await expect(row).toBeVisible();

  const context = await browser.newContext({ ignoreHTTPSErrors: true, baseURL: new URL(page.url()).origin });
  const other = await context.newPage();
  const enter = async (password: string) => {
    await other.goto("/login");
    await other.locator("input[type=email]").fill(email);
    await other.locator("input[type=password]").fill(password);
    await other.getByRole("button", { name: /sign in/i }).click();
  };
  await enter("the first password");
  await expect(services(other)).toBeVisible();
  await other.goto("/settings");
  await expect(other.getByRole("region", { name: "People" })).toHaveCount(0);
  const password = other.getByRole("region", { name: "Your password" });
  await password.getByLabel("Current password").fill("not the password");
  await password.getByLabel("New password", { exact: true }).fill("a second password");
  await password.getByRole("button", { name: "Change password" }).click();
  await expect(password.getByRole("alert")).toBeVisible();
  await password.getByLabel("Current password").fill("the first password");
  await password.getByRole("button", { name: "Change password" }).click();
  await expect(other.getByRole("status").filter({ hasText: "Password changed" })).toBeVisible();
  // This session goes on.
  await other.reload();
  await expect(password).toBeVisible();

  await row.getByRole("combobox").selectOption("admin");
  await expect(page.getByRole("status").filter({ hasText: "is now an admin" })).toBeVisible();
  await row.getByRole("button", { name: "Disable" }).click();
  await page.getByRole("dialog", { name: "Disable account" }).getByRole("button", { name: "Disable" }).click();
  await expect(row).toContainText("Disabled");
  await enter("a second password");
  await expect(other.getByRole("alert").filter({ hasText: /./ })).toBeVisible();
  await expect(other).toHaveURL(/\/login$/);
  await context.close();
});

test("a viewer reads runbooks, but gets no way to write one", async ({ page }) => {
  await signIn(page, "viewer");
  await page.goto("/runbooks");
  await expect(page.getByText("No runbooks yet")).toBeVisible();
  await expect(page.getByRole("link", { name: "Write a runbook" })).toHaveCount(0);
  await page.goto("/runbooks/new");
  await expect(page.getByText("Only admins can write runbooks.")).toBeVisible();
});
