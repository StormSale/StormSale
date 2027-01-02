import { expect, test } from "@playwright/test";
import { assumeRole, connectWithDemoAccount, mockBackend, visible } from "../tests/e2e/helpers";

test.describe("E2E Advertiser Campaign Creation Journey (#483)", () => {
  test.beforeEach(async ({ page }) => {
    await mockBackend(page);
  });

  test("opens the campaign form, fills it, and keeps escrow locked for a demo account", async ({
    page,
  }) => {
    await connectWithDemoAccount(page);
    await assumeRole(page, "Advertiser");

    const createBtn = visible(page.getByRole("button", { name: "Create Campaign" }));
    await expect(createBtn).toBeVisible();
    await createBtn.click();

    // The single-page form (no wizard): offer, reward and budget.
    await expect(page.getByText("Create a campaign", { exact: true })).toBeVisible();
    await page.getByPlaceholder("e.g., Summer Sale 2024").fill("Summer Growth Campaign 2026");
    await page
      .getByLabel("Campaign Description")
      .fill("High-converting seasonal promotion for premium Web3 services.");
    await page.getByLabel("Product URL").fill("https://stormsale.io/promo");
    await page.getByPlaceholder("e.g., 15 for 15%").fill("10");
    await page.getByPlaceholder("e.g., 1000").fill("1000");
    await expect(page.getByTestId("campaign-summary")).toBeVisible();

    // Demo Sandbox accounts hold no verified team seat, so they can fill the
    // form but never fund an escrow or mint a fake campaign (#698).
    await expect(page.getByTestId("campaign-create-locked-banner")).toBeVisible();
    const submit = page.locator(
      '[data-testid="btn-create-campaign"], [data-testid="btn-approve-and-create"]',
    );
    await expect(submit).toBeDisabled();
    await expect(submit).toContainText(/Action Locked/i);
    await expect(page.getByTestId("escrow-confirmed-box")).toHaveCount(0);
  });
});
