import { Page, expect, test } from "@playwright/test";
import { openTab, serviceLink, services, signIn } from "./helpers";

/** Adds a service through the form and opens its page. */
async function addService(page: Page, name: string) {
  await page.getByRole("button", { name: "Add service" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill(name);
  await page.getByRole("dialog").getByLabel("URL to check").fill("http://not-registered.invalid/one");
  await page.getByRole("dialog").getByRole("button", { name: "Add service" }).click();
  await expect(page.getByTestId("new-service-key")).toHaveText(/\S{20,}/);
  await page.getByRole("button", { name: "Done" }).click();
  await serviceLink(page, name).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

test("an admin edits a service, and is told what is wrong with a value", async ({ page }) => {
  await signIn(page);
  await addService(page, "Edited service");
  await openTab(page, "Settings");
  await page.getByRole("button", { name: "Edit service" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit service" });
  await dialog.getByLabel("Name").fill("Renamed service");
  await dialog.getByLabel("URL to check").fill("http://not-registered.invalid/two");
  await dialog.getByLabel("Timeout (ms)").fill("45000");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Timeout must be below the check interval");

  await dialog.getByLabel("Timeout (ms)").fill("2000");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: "Renamed service" })).toBeVisible();
  await expect(page.locator("main header")).toContainText("http://not-registered.invalid/two");
});

test("an admin deletes a service only after typing its name", async ({ page }) => {
  await signIn(page);
  await addService(page, "Doomed service");
  await openTab(page, "Settings");
  await page.getByRole("button", { name: "Delete service" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete service" });
  const confirm = dialog.getByRole("button", { name: "Delete forever" });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("textbox").fill("doomed service");
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("textbox").fill("Doomed service");
  await confirm.click();
  await expect(services(page)).toBeVisible();
  await expect(serviceLink(page, "Doomed service")).toBeHidden();
  await page.reload();
  await expect(serviceLink(page, "Unreachable")).toBeVisible();
  await expect(serviceLink(page, "Doomed service")).toBeHidden();
});

test("a viewer sees no buttons to change anything", async ({ page }) => {
  await signIn(page, "viewer");
  await expect(page.getByRole("button", { name: "Add service" })).toBeHidden();
  await serviceLink(page, "Unreachable").click();
  await expect(page.getByRole("heading", { name: "Unreachable" })).toBeVisible();
  await openTab(page, "Settings");
  await expect(page.getByRole("region", { name: "Check", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Depends on" }).getByText("It needs no other service")).toBeVisible();
  await expect(page.locator("main").getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("switch")).toBeDisabled();
});
