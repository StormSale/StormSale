import { expect, test } from "@playwright/test";
import {
  connectWithDemoAccount,
  mockBackend,
  mockPasskeyAuthenticator,
  openAuthModal,
  visible,
} from "./helpers";

test.describe("Journey: wallet connection", () => {
  test.beforeEach(async ({ page }) => {
    await mockBackend(page);
  });

  test("visitor opens the auth modal and closes it again", async ({ page }) => {
    await page.goto("/");
    await openAuthModal(page);
    await expect(page.getByRole("tab", { name: /Passkey Sign In/i })).toBeVisible();
    await expect(page.getByRole("tab", { name: /Recover with Passphrase/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Continue with Passkey/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Try Instant Demo Account/i })).toBeVisible();

    await page.mouse.click(5, 5); // backdrop
    await expect(page.getByRole("heading", { name: "Sign Up or Log In" })).toBeHidden();
  });

  test("visitor connects with the demo account and disconnects", async ({ page }) => {
    await connectWithDemoAccount(page);
    await expect(page.getByRole("button", { name: "Disconnect" })).toBeVisible();

    await page.getByRole("button", { name: "Disconnect" }).click();
    await expect(page.getByRole("heading", { name: "Select Your Role" })).toBeHidden();
    await expect(visible(page.getByRole("button", { name: /Sign Up \/ Log In/i }))).toBeVisible();
  });

  test("recover with passphrase rejects an invalid recovery passphrase", async ({ page }) => {
    await page.goto("/");
    await openAuthModal(page);
    await page.getByRole("tab", { name: /Recover with Passphrase/i }).click();
    await page.getByLabel("Word 1", { exact: true }).fill("not a valid passphrase");
    await page.getByRole("button", { name: /Restore Identity & Bind Passkey/i }).click();

    await expect(
      page.getByRole("alert").filter({ hasText: /12 words|Unrecognized recovery word/i }),
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "Recover with Passphrase" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Select Your Role" })).toBeHidden();
  });

  test("recover with passphrase restores identity and binds a passkey", async ({ page }) => {
    await mockPasskeyAuthenticator(page);
    await page.goto("/");
    await openAuthModal(page);
    await page.getByRole("tab", { name: /Recover with Passphrase/i }).click();
    await page
      .getByLabel("Word 1", { exact: true })
      .fill(Array.from({ length: 12 }, () => "able").join(" "));
    await page.getByRole("button", { name: /Restore Identity & Bind Passkey/i }).click();

    await expect(page.getByRole("heading", { name: "Select Your Role" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Disconnect" })).toBeVisible();
  });
});
