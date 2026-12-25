import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("figures over 7 and 30 days are labelled as estimates, those of 24 hours are not", async ({ page }) => {
  await signIn(page, "viewer");
  await page.getByRole("link", { name: "Unreachable" }).click();
  const main = page.locator("main");
  const range = main.getByRole("combobox").first();
  await expect(main.getByText("95% of checks were faster. Last 24h")).toBeVisible();
  await expect(main.getByText(/Estimate/)).toHaveCount(0);

  for (const [value, text, step] of [["7d", "last 7 days", "30 minutes"], ["30d", "last 30 days", "2 hours"]]) {
    await range.selectOption(value);
    await expect(main.getByText(`95% of checks were faster. Estimate, ${text}`)).toBeVisible();
    await expect(main.getByText(`Estimated p95 per ${step}. Gaps had no checks.`)).toBeVisible();
    await expect(main.getByText(/^~\d+ ms$/)).toHaveCount(3);
  }
  await range.selectOption("24h");
  await expect(main.getByText(/Estimate/)).toHaveCount(0);
});
