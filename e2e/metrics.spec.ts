import { expect, test } from "@playwright/test";
import { serviceLink, signIn } from "./helpers";

test("figures over 7 and 30 days are labelled as estimates, those of 24 hours are not", async ({ page }) => {
  await signIn(page, "viewer");
  await serviceLink(page, "Unreachable").click();
  const main = page.locator("main");
  const ranges = main.getByRole("group", { name: "Time range" });
  const today = main.getByLabel("Figures, last 24 hours");
  await expect(today).toContainText("95% were faster");
  await expect(main.getByText(/estimate/i)).toHaveCount(0);

  for (const [link, words] of [["7 days", "last 7 days"], ["30 days", "last 30 days"]]) {
    await ranges.getByRole("link", { name: link }).click();
    const figures = main.getByLabel(`Figures, ${words}`);
    await expect(figures.getByText("95% were faster, estimate")).toBeVisible();
    await expect(figures.getByText(/^~\d+ ms$/)).toHaveCount(3);
  }
  // The choice is in the address, so it survives a reload and can be shared.
  await page.reload();
  await expect(main.getByLabel("Figures, last 30 days")).toBeVisible();
  await ranges.getByRole("link", { name: "24 hours" }).click();
  await expect(today).toBeVisible();
  await expect(main.getByText(/estimate/i)).toHaveCount(0);
});

test("the chart can be read with the keyboard and as a table", async ({ page }) => {
  await signIn(page, "viewer");
  await serviceLink(page, "Unreachable").click();
  const chart = page.getByRole("slider", { name: "Response time" });
  await chart.focus();
  // The newest step: every check of this service fails.
  await expect(chart).toHaveAttribute("aria-valuetext", /failed$/);
  await page.keyboard.press("Home");
  await expect(chart).toHaveAttribute("aria-valuenow", "1");
  await expect(chart).toHaveAttribute("aria-valuetext", /No checks/);
  await page.getByText("Show as a table").click();
  const newest = page.getByRole("region", { name: "Response times as a table" }).getByRole("row").nth(1);
  await expect(newest.getByRole("cell").nth(3)).toHaveText(/^[1-9]/);
});
