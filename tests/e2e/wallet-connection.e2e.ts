import { expect, test } from "@playwright/test";
import {
  VALID_RECOVERY_PASSPHRASE,
  connectWithDemoAccount,
  installVirtualWebAuthn,
  mockBackend,
  visible,
} from "./helpers";

// Sign-in is passkey + recovery passphrase + demo account only; external
// wallets (Freighter, Albedo, xBull, Ledger, WalletConnect) were removed.
test.describe("Journey: sign-in session", () => {
  test.beforeEach(async ({ page }) => {
    await installVirtualWebAuthn(page);
    await mockBackend(page);
  });

  test("visitor opens the sign-in modal and closes it again", async ({ page }) => {
    await page.goto("/");
    await visible(page.getByRole("button", { name: /Sign Up \/ Log In|Sign In/i })).click();
    await expect(page.getByRole("heading", { name: "Sign Up or Log In" })).toBeVisible();
    await expect(page.getByRole("tab", { name: /Passkey Sign In/i })).toBeVisible();
    await expect(page.getByRole("tab", { name: /Recover with Passphrase/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Try Instant Demo Account/i })).toBeVisible();

    await page.getByRole("button", { name: "Close sign in dialog" }).click();
    await expect(page.getByRole("heading", { name: "Sign Up or Log In" })).toBeHidden();
  });

  test("visitor connects with the demo account and disconnects", async ({ page }) => {
    await connectWithDemoAccount(page);
    await expect(page.getByRole("button", { name: "Sign Out" })).toBeVisible();

    await page.getByRole("button", { name: "Sign Out" }).click();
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

  test("passphrase recovery rejects a malformed passphrase", async ({ page }) => {
    await page.goto("/");
    await visible(page.getByRole("button", { name: /Sign Up \/ Log In|Sign In/i })).click();
    await page.getByRole("tab", { name: /Recover with Passphrase/i }).click();
    await page.getByLabel("Word 1", { exact: true }).fill("not-a-valid-passphrase");
    await page.getByRole("button", { name: /Restore Identity & Bind Passkey/i }).click();

    const alert = page.getByRole("dialog").getByRole("alert");
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(
      /Passphrase must contain exactly 12 words|Unrecognized recovery word/i,
    );
    await expect(page.getByRole("heading", { name: "Select Your Role" })).toBeHidden();
  });

  test("passphrase recovery accepts a valid 12-word passphrase and binds a Passkey", async ({
    page,
  }) => {
    await page.goto("/");
    await visible(page.getByRole("button", { name: /Sign Up \/ Log In|Sign In/i })).click();
    await page.getByRole("tab", { name: /Recover with Passphrase/i }).click();
    await page.getByLabel("Word 1", { exact: true }).fill(VALID_RECOVERY_PASSPHRASE);
    await page.getByRole("button", { name: /Restore Identity & Bind Passkey/i }).click();

    await expect(page.getByRole("heading", { name: "Select Your Role" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign Out" })).toBeVisible();
  });
});
