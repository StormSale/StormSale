import { expect, test } from "@playwright/test";
import { mockBackend, connectWithDemoAccount, visible, DEMO_ADDRESS_SHORT } from "./helpers";

test.describe("Automated Passkey-Only Auth & Dashboard Entry (#775)", () => {
  test.beforeEach(async ({ page }) => {
    await mockBackend(page);
  });

  test("automated passkey auth modal opens without external wallet prompts", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle(/StormSale/i);

    await visible(page.getByRole("button", { name: /Sign Up \/ Log In|Sign In/i })).click();
    await expect(page.getByRole("heading", { name: "Sign Up or Log In" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Continue with Passkey/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Try Instant Demo Account/i })).toBeVisible();

    // Verify zero external wallet prompts remain
    await expect(page.getByText("Freighter")).toHaveCount(0);
    await expect(page.getByText("Albedo")).toHaveCount(0);
    await expect(page.getByText("xBull")).toHaveCount(0);
    await expect(page.getByText("Ledger")).toHaveCount(0);

    await page.getByRole("button", { name: /Try Instant Demo Account/i }).click();
    const accountMenu = page.getByRole("button", {
      name: new RegExp(`Account menu for ${DEMO_ADDRESS_SHORT}`, "i"),
    });
    await expect(accountMenu).toBeVisible();
  });

  test("successful dashboard entry and role configuration test", async ({ page }) => {
    await connectWithDemoAccount(page);

    await expect(page.getByRole("heading", { name: "Select Your Role" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Advertiser", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Affiliate", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Auditor", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Admin", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Sign Out" }).first().click();
    await expect(visible(page.getByRole("button", { name: /Sign Up \/ Log In/i }))).toBeVisible();
  });

  test("admin route is gated: a demo account cannot reach the emergency pause", async ({
    page,
  }) => {
    await connectWithDemoAccount(page);
    await expect(page.getByRole("heading", { name: "Select Your Role" })).toBeVisible();

    await page.getByRole("heading", { name: "Admin", exact: true }).click();
    await page.getByRole("button", { name: "Enter Admin" }).click();

    // Admin access comes from the contract's Admin role or the backend's admin
    // list; picking the Admin card cannot self-assign it.
    await expect(page.getByRole("heading", { name: "Admin access required" })).toBeVisible();
    await expect(page.getByText(/can't be self-assigned/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /Pause contract/i })).toHaveCount(0);

    await page.getByRole("button", { name: /Return to dashboard/i }).click();
    await expect(page.getByRole("heading", { name: "Admin access required" })).toHaveCount(0);
  });
});
