import { Page, expect, test } from "@playwright/test";
import { signIn } from "./helpers";

/** Adds a service through the form and opens its page. */
async function addService(page: Page, name: string) {
  await page.getByRole("button", { name: "Add Monitored Service" }).click();
  await page.getByPlaceholder("e.g. Payment Gateway Service").fill(name);
  await page.getByPlaceholder("https://api.myapp.com/health").fill("http://not-registered.invalid/one");
  await page.getByRole("button", { name: "Save Service" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("link", { name }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

test("an admin edits a service, and is told what is wrong with a value", async ({ page }) => {
  await signIn(page);
  await addService(page, "Edited service");
  await page.getByTitle("Edit Service").click();
  const dialog = page.getByRole("dialog", { name: "Edit Service" });
  await dialog.getByLabel("Service Name").fill("Renamed service");
  await dialog.getByLabel("Endpoint URL").fill("http://not-registered.invalid/two");
  await dialog.getByLabel("Timeout (ms)").fill("45000");
  await dialog.getByRole("button", { name: "Save Changes" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("timeoutMs: timeoutMs must be below the check interval");

  await dialog.getByLabel("Timeout (ms)").fill("2000");
  await dialog.getByRole("button", { name: "Save Changes" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: "Renamed service" })).toBeVisible();
  await expect(page.getByText("http://not-registered.invalid/two")).toBeVisible();
});

test("an admin deletes a service only after typing its name", async ({ page }) => {
  await signIn(page);
  await addService(page, "Doomed service");
  await page.getByTitle("Delete Service").click();
  const dialog = page.getByRole("dialog", { name: "Delete Service" });
  const confirm = dialog.getByRole("button", { name: "Delete Forever" });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("textbox").fill("doomed service");
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("textbox").fill("Doomed service");
  await confirm.click();
  await expect(page.getByRole("heading", { name: "Service Health & Monitoring" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Doomed service" })).toBeHidden();
  await page.reload();
  await expect(page.getByRole("link", { name: "Unreachable" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Doomed service" })).toBeHidden();
});

test("a viewer sees no buttons to change anything", async ({ page }) => {
  await signIn(page, "viewer");
  await expect(page.getByRole("button", { name: "Add Monitored Service" })).toBeHidden();
  await page.getByRole("link", { name: "Unreachable" }).click();
  await expect(page.getByRole("heading", { name: "Unreachable" })).toBeVisible();
  await expect(page.getByTitle("Edit Service")).toBeHidden();
  await expect(page.getByTitle("Delete Service")).toBeHidden();
});
