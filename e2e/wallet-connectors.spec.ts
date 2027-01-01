import { expect, test } from "@playwright/test";
import {
  assumeRole,
  connectWithDemoAccount,
  installVirtualWebAuthn,
  mockBackend,
  visible,
} from "../tests/e2e/helpers";

test.describe("E2E Automated Smoke Tests: Passkey-Only Auth, Passphrase Backup & Recovery (#775)", () => {
  test.beforeEach(async ({ page }) => {
    await installVirtualWebAuthn(page);
    await mockBackend(page);
  });

  test("Passkey auth modal shows Passkey Sign In and Recover with Passphrase tabs with zero external wallets", async ({
    page,
  }) => {
    await page.goto("/");
    await visible(page.getByRole("button", { name: /Sign Up \/ Log In|Sign In/i })).click();

    await expect(page.getByRole("heading", { name: "Sign Up or Log In" })).toBeVisible();
    await expect(page.getByRole("tab", { name: /Passkey Sign In/i })).toBeVisible();
    await expect(page.getByRole("tab", { name: /Recover with Passphrase/i })).toBeVisible();

    // Zero external wallet connection prompts remain in the flow
    await expect(page.getByText("Freighter")).toHaveCount(0);
    await expect(page.getByText("Albedo")).toHaveCount(0);
    await expect(page.getByText("xBull")).toHaveCount(0);
    await expect(page.getByText("Ledger")).toHaveCount(0);
  });

  test("Passkey sign-up -> Passphrase backup verification -> Sign Out -> Passphrase recovery restores exact G... address", async ({
    page,
  }) => {
    await page.goto("/");
    await visible(page.getByRole("button", { name: /Sign Up \/ Log In|Sign In/i })).click();

    await page.getByRole("button", { name: /Continue with Passkey/i }).click();

    // Open Passphrase Backup Onboarding modal (shown automatically or via reminder pill on Dashboard)
    const backupHeading = page.getByRole("heading", { name: "Save Your 12-Word Passphrase" });
    const backupPill = page.getByTestId("backup-reminder-pill");
    await expect(backupHeading.or(backupPill)).toBeVisible();
    if (await backupPill.isVisible()) {
      await backupPill.click();
    }
    await expect(backupHeading).toBeVisible();

    await page.getByRole("button", { name: /Click to reveal passphrase/i }).click();
    const wordGrid = page.getByTestId("passphrase-word-grid");
    await expect(wordGrid).toBeVisible();

    const words = await wordGrid.locator("span.font-semibold").allInnerTexts();
    expect(words).toHaveLength(12);

    // Advance to 3-word verification check
    await page.getByRole("button", { name: /I've Saved It — Verify 3 Words/i }).click();
    await expect(
      page.getByRole("heading", { name: "Verify 3 Words to Confirm" }),
    ).toBeVisible();

    const inputs = page.locator('input[id^="verify-word-"]');
    const count = await inputs.count();
    expect(count).toBe(3);

    for (let i = 0; i < count; i++) {
      const input = inputs.nth(i);
      const id = await input.getAttribute("id");
      const wordIndex = Number(id?.replace("verify-word-", ""));
      await input.fill(words[wordIndex]);
    }

    await page.getByRole("button", { name: /Confirm Backup/i }).click();

    // User is signed in with no backup reminder pill (already verified)
    const menuTrigger = page.getByRole("button", { name: /Account menu for/i });
    await expect(menuTrigger).toBeVisible();
    const originalLabel = await menuTrigger.getAttribute("aria-label");

    // Sign out
    await menuTrigger.click();
    await page.getByRole("button", { name: /Disconnect wallet/i }).click();

    // Recover with Passphrase
    await visible(page.getByRole("button", { name: /Sign Up \/ Log In|Sign In/i })).click();
    await page.getByRole("tab", { name: /Recover with Passphrase/i }).click();
    await page.getByLabel("Word 1", { exact: true }).fill(words.join(" "));
    await page.getByRole("button", { name: /Restore Identity & Bind Passkey/i }).click();

    const recoveredTrigger = page.getByRole("button", { name: /Account menu for/i });
    await expect(recoveredTrigger).toBeVisible();
    expect(await recoveredTrigger.getAttribute("aria-label")).toBe(originalLabel);
  });

  test("demo account connects and navigates to role selection", async ({ page }) => {
    await connectWithDemoAccount(page);
    await expect(page.getByRole("heading", { name: "Select Your Role" })).toBeVisible();
  });

  test("campaign view is accessible from advertiser dashboard", async ({ page }) => {
    await connectWithDemoAccount(page);
    await assumeRole(page, "Advertiser");
    await expect(page.getByRole("heading", { name: "Advertiser Command Center" })).toBeVisible();

    const createBtn = visible(page.getByRole("button", { name: "Create Campaign" }));
    await expect(createBtn).toBeVisible();
    await createBtn.click();
    await expect(page.getByRole("heading", { name: /Create/i }).first()).toBeVisible();
  });
});
