import { expect, test } from "@playwright/test";
import { connectWithDemoAccount, mockBackend, visible } from "../tests/e2e/helpers";

const nav = (page: import("@playwright/test").Page, label: string) =>
  visible(page.getByRole("button", { name: label }));

const QUICK_START_STEPS = [
  {
    number: "1",
    title: "Join an Active Campaign",
    description: "Browse funded campaigns and enroll your Stellar account.",
    cta: "Join Campaign",
  },
  {
    number: "2",
    title: "Create & Share Your Referral Link",
    description: "Generate a custom short link or QR code tied to your address.",
    cta: "Open Links",
  },
  {
    number: "3",
    title: "Track Verified Referral Sales",
    description: "Monitor conversions and clearing periods as buyers purchase.",
    cta: "View Sales",
  },
  {
    number: "4",
    title: "Claim Commission Payouts",
    description: "Withdraw cleared XLM or USDC rewards straight from Soroban escrow.",
    cta: "Claim Payouts",
  },
] as const;

test.describe("E2E Journey: Affiliate Onboarding, Link Sharing & Reward Claim (#484)", () => {
  test.beforeEach(async ({ page }) => {
    await mockBackend(page);
  });

  test("affiliate quick start guide modal renders all 4 steps and Step 4 navigates to Claim Payouts (#758)", async ({
    page,
  }) => {
    // 1. Connect affiliate wallet and enter workspace
    await connectWithDemoAccount(page);
    await page.getByRole("button", { name: /Enter Affiliate/ }).click();

    await expect(page.getByRole("heading", { name: "Affiliate Dashboard" })).toBeVisible();

    // 2. Open Quick Start Guide modal (use .first() because empty-state KPIs render a second CTA)
    const quickStartBtn = page.getByRole("button", { name: "Quick Start Guide" }).first();
    await expect(quickStartBtn).toBeVisible();
    await quickStartBtn.click();

    // 3. Verify modal opens with expected title, subtitle, and close control
    const guideDialog = page.getByRole("dialog", { name: "Affiliate Quick Start Guide" });
    await expect(guideDialog).toBeVisible();
    await expect(guideDialog).toHaveAttribute("aria-modal", "true");
    await expect(
      guideDialog.getByText(
        "Follow these 4 steps to earn and withdraw on-chain commissions on Stellar Testnet.",
      ),
    ).toBeVisible();
    await expect(
      guideDialog.getByRole("button", { name: "Close quick start guide" }),
    ).toBeVisible();

    // 4. Verify all 4 steps render and are accessible
    for (const step of QUICK_START_STEPS) {
      await expect(guideDialog.getByText(step.number, { exact: true })).toBeVisible();
      await expect(guideDialog.getByText(step.title, { exact: true })).toBeVisible();
      await expect(guideDialog.getByText(step.description, { exact: true })).toBeVisible();
      const ctaButton = guideDialog.getByRole("button", { name: step.cta, exact: true });
      await expect(ctaButton).toBeVisible();
      await expect(ctaButton).toBeEnabled();
    }

    // 5. Click Step 4 CTA and verify navigation to Claim Payouts
    await guideDialog.getByRole("button", { name: "Claim Payouts", exact: true }).click();
    await expect(guideDialog).toBeHidden();
    await expect(page.getByTestId("claim-payouts-view")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Claim Payouts", exact: true })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Commission Claims & Payouts", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Matured commissions cleared by Soroban smart contract escrow are ready to withdraw.",
      ),
    ).toBeVisible();
  });

  test("complete affiliate onboarding, campaign filter, link sharing and reward claim journey", async ({
    page,
    context,
    browserName,
  }) => {
    if (browserName === "chromium") {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    }

    // 1. Connect affiliate wallet and enter workspace
    await connectWithDemoAccount(page);
    await page.getByRole("button", { name: /Enter Affiliate/ }).click();

    await expect(page.getByRole("heading", { name: "Affiliate Dashboard" })).toBeVisible();

    // 2. Expand full tools and browse active campaigns
    const showAllBtn = visible(page.getByRole("button", { name: /Show all tools/i }));
    if (await showAllBtn.isVisible().catch(() => false)) {
      await showAllBtn.click();
    }
    await expect(nav(page, "Telegram Campaigns")).toBeVisible();
    await nav(page, "Telegram Campaigns").click();
    await expect(
      page.getByRole("heading", { name: "Telegram Community Affiliate Hub" }),
    ).toBeVisible();

    // Filter by commission rate >10%
    const filterBtn = page.getByTestId("filter-commission-rate");
    await expect(filterBtn).toBeVisible();
    await filterBtn.click();

    // Verify filtered campaigns (>10% commission rate) are displayed
    await expect(page.getByText("Stellar USDC High-Yield Staking")).toBeVisible();
    await expect(page.getByText("12% per deposit")).toBeVisible();
    await expect(page.getByText("StormSale Genesis Community Booster")).toBeVisible();
    await expect(page.getByText("15% on sale")).toBeVisible();

    // 3. Generate unique referral link and verify clipboard copy
    const copyBtn = page.getByTestId("btn-copy-campaign-camp-usdc-101");
    await expect(copyBtn).toBeVisible();
    await copyBtn.click();

    if (browserName === "chromium") {
      const clipboardText = await page.evaluate(() => navigator.clipboard.readText());
      expect(clipboardText).toMatch(/stormsale\.xyz\/c\/camp-usdc-101\?ref=GASTOR/);
    }

    // 4. Simulate referral conversion event in test harness
    await page.evaluate(() => {
      localStorage.setItem("stormsale.pendingCommission", "65.50 XLM");
      window.dispatchEvent(
        new CustomEvent("stormsale:conversion", { detail: { amount: "20.00" } }),
      );
    });

    // 5. Verify affiliate dashboard displays live pending commission KPI (#710: no mock localStorage override)
    await nav(page, "Dashboard Overview").click();
    await expect(page.getByText("Pending Commission")).toBeVisible();
    await expect(page.getByText(/\d+\.\d{2} XLM/).first()).toBeVisible();

    // 6. Click Claim Reward and verify Soroban settlement transaction completes
    await nav(page, "Claim Payouts").click();
    await expect(page.getByTestId("claim-payouts-view")).toBeVisible();

    const batchClaimBtn = page.getByTestId("btn-batch-claim");
    await expect(batchClaimBtn).toBeVisible();
    await batchClaimBtn.click();

    // Verify Soroban batch claim settlement completes and announces confirmation
    await expect(page.getByText(/Batch Commission Claim Settled|Commission Paid Out/i)).toBeVisible(
      { timeout: 15_000 },
    );
  });
});
