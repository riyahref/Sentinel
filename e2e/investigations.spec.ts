import { expect, test } from "@playwright/test";
import { openTab, serviceLink, signIn } from "./helpers";

// The model is scripts/lib/fakeGroq.js. Its report holds HTML, a link and a claim with invented evidence.
test("an admin switches AI on, reads the report with its evidence, judges it and confirms the cause", async ({ page, context }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Add service" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill("Investigated");
  await page.getByRole("dialog").getByLabel("URL to check").fill("http://not-registered.invalid/three");
  await page.getByLabel("Check every (seconds)").fill("5");
  await page.getByRole("dialog").getByRole("button", { name: "Add service" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await serviceLink(page, "Investigated").click();

  await openTab(page, "Settings");
  const ai = page.getByRole("switch", { name: /Let AI look into incidents/ });
  await expect(ai).not.toBeChecked();
  await ai.click();
  await expect(page.getByRole("status").filter({ hasText: "AI investigations switched on" })).toBeVisible();
  await expect(ai).toBeChecked();

  const rules = page.getByRole("region", { name: "Alert rules" });
  await rules.getByRole("button", { name: "Add rule" }).click();
  await page.getByRole("dialog", { name: "Add rule" }).getByRole("button", { name: "Save rule" }).click();
  const incident = await context.newPage();
  await incident.goto("/incidents");
  await incident.getByRole("link", { name: /Investigated/ }).click({ timeout: 40_000 });
  await incident.waitForURL(/\/incidents\/[0-9a-f-]+$/);

  const analysis = incident.getByRole("region", { name: "Analysis" });
  await expect(analysis).toContainText("about a minute after the incident opened");
  await analysis.getByRole("button", { name: "Investigate with AI" }).click();
  // Arrives without a reload.
  await expect(analysis).toContainText("Written by AI (openai/gpt-oss-120b)", { timeout: 40_000 });
  await expect(analysis).toContainText("Experimental, can be wrong");
  await expect(analysis).toContainText("Likely cause: A bug in the application");
  await expect(analysis).toContainText("Confidence: medium");

  // Shown as the text it is: no image, no script and no link.
  await expect(analysis).toContainText("<img src=x onerror=alert(1)> [a link](https://evil.example)");
  await expect(analysis.locator("img, a, script, iframe")).toHaveCount(0);
  await expect(analysis).not.toContainText("INVENTED CLAIM");

  const finding = analysis.getByRole("list", { name: "Findings" }).getByRole("listitem");
  await expect(finding).toHaveCount(1);
  await expect(finding.getByText(/Checks of Investigated/)).toBeHidden();
  await finding.getByText(/^Evidence E\d+, checks/).click();
  await expect(finding.getByText(/Checks of Investigated .* failed/)).toBeVisible();
  await analysis.getByText(/What the model looked up \(1\)/).click();
  await expect(analysis).toContainText("get_check_history");
  await expect(incident.getByRole("region", { name: "Timeline" })).toContainText("Analysed by AI");

  const partly = analysis.getByRole("button", { name: "Partly" });
  await partly.click();
  await expect(partly).toHaveAttribute("aria-pressed", "true");
  await analysis.getByRole("button", { name: "Confirm the cause" }).click();
  const dialog = incident.getByRole("dialog", { name: "Confirm the cause" });
  await dialog.getByLabel("Category").selectOption({ label: "Network, DNS or a certificate" });
  await dialog.getByLabel("What happened").fill("The domain <b>expired</b>");
  await dialog.getByRole("button", { name: "Save cause" }).click();
  await expect(analysis).toContainText("Confirmed cause: Network, DNS or a certificate. The domain <b>expired</b>");
  await incident.reload();
  await expect(partly).toHaveAttribute("aria-pressed", "true");
  await expect(analysis).toContainText("Confirmed cause:");
});

test("a viewer reads the analysis, but can't start, judge or confirm one, and sees no steps", async ({ page }) => {
  await signIn(page, "viewer");
  await page.goto("/incidents");
  await page.getByRole("link", { name: /Investigated/ }).first().click();
  const analysis = page.getByRole("region", { name: "Analysis" });
  await expect(analysis).toContainText("Written by AI");
  await expect(analysis).toContainText("An admin says: partly");
  await expect(analysis.getByRole("button")).toHaveCount(0);
  await expect(analysis).not.toContainText("What the model looked up");
});

// Its AI is off. The fixed rules look at every incident, a minute after it opened.
test("an incident of a service without AI gets the report of the fixed rules", async ({ page }) => {
  test.setTimeout(150_000);
  await signIn(page);
  await serviceLink(page, "Unreachable").click();
  await openTab(page, "Settings");
  const rules = page.getByRole("region", { name: "Alert rules" });
  await rules.getByRole("button", { name: "Add rule" }).click();
  await page.getByRole("dialog", { name: "Add rule" }).getByRole("button", { name: "Save rule" }).click();
  await page.goto("/incidents");
  await page.getByRole("listitem").filter({ hasText: "Open" }).getByRole("link", { name: "Unreachable" }).first().click({ timeout: 40_000 });
  const analysis = page.getByRole("region", { name: "Analysis" });
  await analysis.getByRole("button", { name: "Investigate with AI" }).click();
  await expect(analysis.getByRole("alert")).toContainText("switched off");
  await expect(analysis).toContainText("Found by fixed rules, without AI. They can be wrong. AI investigations are switched off", { timeout: 100_000 });
  await expect(analysis).toContainText("Likely cause: Network, DNS or a certificate");
});
