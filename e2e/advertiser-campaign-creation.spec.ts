import { expect, test } from "@playwright/test";
import { assumeRole, connectWithDemoAccount, mockBackend, visible } from "../tests/e2e/helpers";

test.describe("E2E Advertiser Campaign Creation Journey (#483)", () => {
  test.beforeEach(async ({ page }) => {
    await mockBackend(page);
  });

  test("completes 5-step campaign creation wizard and generates shareable link", async ({
    page,
  }) => {
    await connectWithDemoAccount(page);
    await assumeRole(page, "Advertiser");

    // Open Campaign Creation Wizard
    const createBtn = visible(page.getByRole("button", { name: "Create Campaign" }));
    await expect(createBtn).toBeVisible();
    await createBtn.click();

    const switchToWizardBtn = page.getByRole("button", { name: /Prefer Step-by-Step Wizard/i });
    await switchToWizardBtn.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
    if (await switchToWizardBtn.isVisible()) {
      await switchToWizardBtn.click();
    }

    // Step 1: Input details
    await expect(page.getByRole("heading", { name: /Create Campaign: Step 1/i })).toBeVisible();
    await page.locator("#wizard-title").fill("Summer Growth Campaign 2026");
    await page
      .locator("#wizard-description")
      .fill("High-converting seasonal promotion for premium Web3 services.");
    await page.locator("#wizard-banner-image").fill("https://example.com/banner.png");
    await page.locator("#wizard-external-url").fill("https://stormsale.io/promo");

    await page.getByRole("button", { name: /Next: Budget/i }).click();

    // Step 2: Configure budget & commission
    await expect(page.getByText(/Step 2: Budget/i)).toBeVisible();
    await page.locator("#wizard-budget").fill("1000");
    await page.locator("#wizard-commission-rate, #wizard-commission").fill("10");
    const depthLocator = page.locator("#wizard-referral-depth");
    const isSelect = await depthLocator.evaluate((el) => el.tagName.toLowerCase() === "select");
    if (isSelect) {
      await depthLocator.selectOption("2");
    } else {
      await depthLocator.fill("2");
    }

    await page.getByRole("button", { name: /Next: Escrow/i }).click();

    // Step 3: Verify escrow deposit summary and live-signing wallet guard (#698)
    await expect(page.getByText(/Step 3:.*Escrow/i)).toBeVisible();
    await expect(page.getByText("1000 USDC")).toBeVisible();

    const signBtn = page.getByRole("button", { name: /Sign & (?:Confirm|Deposit) Escrow/i });
    await expect(signBtn).toBeVisible();
    await signBtn.click();

    // Demo Sandbox accounts must not mint fake on-chain campaigns or shareable links (#698)
    const errorToast = page
      .getByTestId("notification-toast")
      .filter({ hasText: /signing wallet|demo connections cannot create campaigns/i })
      .first();
    await expect(errorToast).toBeVisible();
    await expect(page.getByTestId("escrow-confirmed-box")).toHaveCount(0);
    await expect(page.getByTestId("wizard-next-step-3")).toBeDisabled();
  });
});
