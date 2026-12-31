import { expect, test, type Page } from "@playwright/test";
import { assumeRole, connectWithDemoAccount, mockBackend, visible } from "./helpers";

async function getThemeState(page: Page) {
  return page.evaluate(() => {
    const html = document.documentElement;
    const body = document.body;
    const rootApp = document.getElementById("root")?.firstElementChild as HTMLElement | null;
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

  const toggled = await getThemeState(page);
  const bgChanged =
    toggled.bodyBg !== initial.bodyBg ||
    toggled.htmlBg !== initial.htmlBg ||
    toggled.appBg !== initial.appBg;
  expect(
    bgChanged,
    `${surfaceName}: expected computed backgroundColor to change on toggle (initial=${JSON.stringify(initial)}, toggled=${JSON.stringify(toggled)})`,
  ).toBe(true);

  // Toggle back and verify round-trip back to original class and computed background colors.
  await toggleBtn.click();

  await expect
    .poll(async () => (await getThemeState(page)).isDark, {
      message: `${surfaceName}: clicking ThemeToggle a second time should restore html.dark class`,
    })
    .toBe(initial.isDark);

  const restored = await getThemeState(page);
  expect(restored.bodyBg).toBe(initial.bodyBg);
  expect(restored.htmlBg).toBe(initial.htmlBg);
  expect(restored.appBg).toBe(initial.appBg);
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
