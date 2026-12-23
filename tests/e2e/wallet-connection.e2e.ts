import { expect, test } from "@playwright/test";
import { connectWithDemoAccount, mockBackend, visible } from "./helpers";

// Sign-in is passkey + recovery passphrase + demo account only; external
// wallets (Freighter, Albedo, xBull, Ledger, WalletConnect) were removed.
test.describe("Journey: sign-in session", () => {
  test.beforeEach(async ({ page }) => {
    await mockBackend(page);
  });

  test("visitor connects with the demo account and disconnects", async ({ page }) => {
    await connectWithDemoAccount(page);
    await expect(page.getByRole("button", { name: "Disconnect" })).toBeVisible();

    await page.getByRole("button", { name: "Disconnect" }).click();
    await expect(page.getByRole("heading", { name: "Select Your Role" })).toBeHidden();
    await expect(visible(page.getByRole("button", { name: /Sign Up \/ Log In/i }))).toBeVisible();
  });

  test("the sign-in dialog offers no external wallets", async ({ page }) => {
    await page.goto("/");
    await visible(page.getByRole("button", { name: /Sign Up \/ Log In|Sign In/i })).click();
    await expect(page.getByRole("heading", { name: "Sign Up or Log In" })).toBeVisible();
    for (const name of ["Freighter", "Albedo", "xBull", "Ledger", "WalletConnect"]) {
      await expect(page.getByText(name, { exact: true })).toHaveCount(0);
    }
  });
});
