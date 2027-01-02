import { expect, test, type Page } from "@playwright/test";
import { assumeRole, connectWithDemoAccount, mockBackend, visible } from "./helpers";

async function getThemeState(page: Page) {
  return page.evaluate(() => {
    const html = document.documentElement;
    const body = document.body;
    const rootApp = (document.querySelector("#root > div.min-h-screen") ??
      document.getElementById("root")?.firstElementChild) as HTMLElement | null;
    return {
      isDark: html.classList.contains("dark"),
      bodyBg: window.getComputedStyle(body).backgroundColor,
      htmlBg: window.getComputedStyle(html).backgroundColor,
      appBg: rootApp ? window.getComputedStyle(rootApp).backgroundColor : "",
    };
  });
}

async function assertThemeToggleChangesStyles(page: Page, surfaceName: string) {
  const toggleBtn = visible(page.getByRole("button", { name: /Toggle dark mode/i }));
  await expect(toggleBtn).toBeVisible();

  const initial = await getThemeState(page);
  await toggleBtn.click();

  await expect
    .poll(async () => (await getThemeState(page)).isDark, {
      message: `${surfaceName}: clicking ThemeToggle should flip html.dark class`,
    })
    .toBe(!initial.isDark);

  await expect
    .poll(
      async () => {
        const toggled = await getThemeState(page);
        return (
          toggled.bodyBg !== initial.bodyBg ||
          toggled.htmlBg !== initial.htmlBg ||
          toggled.appBg !== initial.appBg
        );
      },
      {
        message: `${surfaceName}: expected computed backgroundColor to change on toggle`,
      },
    )
    .toBe(true);

  // Toggle back and verify round-trip back to original class and computed background colors.
  await toggleBtn.click();

  await expect
    .poll(async () => (await getThemeState(page)).isDark, {
      message: `${surfaceName}: clicking ThemeToggle a second time should restore html.dark class`,
    })
    .toBe(initial.isDark);

  // Poll computed background colors so CSS transition-colors finishes in Firefox & WebKit
  await expect
    .poll(async () => {
      const restored = await getThemeState(page);
      return { bodyBg: restored.bodyBg, htmlBg: restored.htmlBg, appBg: restored.appBg };
    })
    .toEqual({ bodyBg: initial.bodyBg, htmlBg: initial.htmlBg, appBg: initial.appBg });
}

test.describe("Tailwind v4 ThemeToggle light/dark mode (#759)", () => {
  test.beforeEach(async ({ page }) => {
    await mockBackend(page);
  });

  test("updates html.dark class and computed backgroundColor on Landing, Role Selection, and Affiliate dashboards", async ({
    page,
  }) => {
    // Landing page
    await page.goto("/");
    await expect(page.getByRole("status", { name: "Booting StormSale" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Try Instant Demo/i }).first()).toBeVisible();
    await assertThemeToggleChangesStyles(page, "Landing");

    // Role Selection
    await connectWithDemoAccount(page);
    await assertThemeToggleChangesStyles(page, "Role Selection");

    // Affiliate Dashboard
    await assumeRole(page, "Affiliate");
    await expect(visible(page.getByRole("button", { name: /Toggle dark mode/i }))).toBeVisible();
    await assertThemeToggleChangesStyles(page, "Affiliate Dashboard");
  });
});
