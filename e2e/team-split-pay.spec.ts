import { expect, test } from "@playwright/test";
import { mockBackend, visible } from "../tests/e2e/helpers";

const TEAMMATES = [
  "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  "GCEZWKCA5VLDNRLN3RPRJMRZOX3Z6G5CHCGSNFHEYVXM3XOJMDS674JZ",
  "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
];

test.describe("Team Split Pay creation and receipt (#756)", () => {
  test.beforeEach(async ({ page }) => {
    await mockBackend(page);
  });

  test("creates an equal team split from CSV and shows the receipt", async ({ page }) => {
    await page.goto("/?view=split");
    await visible(page.getByRole("button", { name: /Try Instant Demo/i })).click();

    await expect(page.getByRole("heading", { name: "Split Pay", exact: true })).toBeVisible();

    await page.getByLabel("Import CSV").fill(
      ["address,share", `${TEAMMATES[0]},33.34`, `${TEAMMATES[1]},33.33`, `${TEAMMATES[2]},33.33`].join(
        "\n",
      ),
    );
    await page.getByRole("button", { name: "Apply CSV" }).click();
    await page.getByRole("button", { name: "Equal Split" }).click();

    const addresses = page.getByPlaceholder("G... Stellar address");
    await expect(addresses).toHaveCount(3);
    await expect(addresses.nth(0)).toHaveValue(TEAMMATES[0]);

    await page.getByRole("button", { name: "Review Split" }).click();
    await expect(page.getByTestId("split-pay-review")).toBeVisible();
    await page.getByRole("button", { name: "Confirm Split" }).click();

    await expect(page.getByTestId("split-pay-receipt")).toBeVisible();
    await expect(page.getByText("Split Pay receipt")).toBeVisible();
  });
});
