import { expect, test } from "@playwright/test";
import { assumeRole, connectWithDemoAccount, mockBackend, visible } from "./helpers";

const nav = (page: import("@playwright/test").Page, label: string) =>
  visible(page.getByRole("button", { name: label }));

async function assertDesktopSidebarStickyOnScroll(
  page: import("@playwright/test").Page,
  scrollTarget = 800,
) {
  await page.setViewportSize({ width: 1280, height: 720 });

  // The collapse/expand button exists only inside the desktop Sidebar (hidden lg:flex).
  const sidebarToggle = page.getByRole("button", { name: /Collapse sidebar|Expand sidebar/i });
  await expect(sidebarToggle).toBeVisible();

  const sidebar = sidebarToggle.locator("..");
  await expect(sidebar).toBeVisible();
  await expect(sidebar).toHaveCSS("position", "sticky");
  await expect(sidebar).toHaveCSS("top", "0px");

  const initialBox = await sidebar.boundingBox();
  expect(initialBox).not.toBeNull();
  expect(Math.abs(initialBox!.y)).toBeLessThanOrEqual(1);

  const maxScroll = await page.evaluate(
    () => document.documentElement.scrollHeight - window.innerHeight,
  );
  expect(
    maxScroll,
    `Expected desktop dashboard to be scrollable by at least ${scrollTarget}px (maxScroll=${maxScroll})`,
  ).toBeGreaterThanOrEqual(scrollTarget);

  await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), scrollTarget);
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThanOrEqual(scrollTarget - 1);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );

  const afterBox = await sidebar.boundingBox();
  expect(afterBox).not.toBeNull();
  expect(Math.abs(afterBox!.y)).toBeLessThanOrEqual(1);
}

test.describe("Journey: role selection and dashboards", () => {
  test.beforeEach(async ({ page }) => {
    await mockBackend(page);
    await connectWithDemoAccount(page);
  });

  test("role card asks for consent before assuming the role and can be cancelled", async ({
    page,
  }) => {
    await page.getByRole("heading", { name: "Auditor", exact: true }).click();
    await expect(
      page.getByText(/Compliance verification access for authorized auditors/i),
    ).toBeVisible();

    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(
      page.getByText(/Compliance verification access for authorized auditors/i),
    ).toBeHidden();
    await expect(page.getByRole("heading", { name: "Select Your Role" })).toBeVisible();
  });

  test("advertiser opens the campaign form and returns to the role picker", async ({ page }) => {
    await assumeRole(page, "Advertiser");

    await expect(nav(page, "Create Campaign")).toBeVisible();
    await nav(page, "Create Campaign").click();
    await expect(page.getByRole("heading", { name: /Create/ }).first()).toBeVisible();

    await nav(page, "My Campaigns").click();
    await nav(page, "Log Encrypted Sale").click();
    const showAllBtn = page.getByRole("button", { name: /Show all tools/i });
    if (await showAllBtn.isVisible().catch(() => false)) {
      await showAllBtn.click();
    }
    await expect(nav(page, "Grant Audit Access")).toBeVisible();

    await visible(page.getByRole("button", { name: "Role Selector" })).click();
    await expect(page.getByRole("heading", { name: "Select Your Role" })).toBeVisible();
  });

  test("affiliate browses join, sales and payout screens", async ({ page }) => {
    await assumeRole(page, "Affiliate");

    await expect(nav(page, "Join Campaign")).toBeVisible();
    await nav(page, "Join Campaign").click();
    await expect(page.getByRole("heading", { name: /Join/ }).first()).toBeVisible();

    await nav(page, "My Sales & Commissions").click();
    await nav(page, "Claim Payouts").click();
    await expect(nav(page, "Dashboard Overview")).toBeVisible();
  });

  test("auditor walks through verify, history and compliance tabs", async ({ page }) => {
    await assumeRole(page, "Auditor");

    await expect(nav(page, "Verify Access")).toBeVisible();
    await nav(page, "Verify Access").click();
    await nav(page, "Audit History").click();
    await expect(page.getByRole("heading", { name: /History/i }).first()).toBeVisible();

    await nav(page, "Compliance Report").click();
    await expect(page.getByRole("heading", { name: /Compliance/i }).first()).toBeVisible();
  });

  test("advertiser desktop sidebar stays sticky at y=0 after scrolling 800px (#760)", async ({
    page,
  }) => {
    await assumeRole(page, "Advertiser");
    await expect(page.getByRole("heading", { name: "Advertiser Command Center" })).toBeVisible();

    await assertDesktopSidebarStickyOnScroll(page, 800);
  });

  test("affiliate desktop sidebar stays sticky at y=0 after scrolling 800px (#760)", async ({
    page,
  }) => {
    await assumeRole(page, "Affiliate");
    await expect(page.getByRole("heading", { name: "Affiliate Dashboard" })).toBeVisible();

    await assertDesktopSidebarStickyOnScroll(page, 800);
  });
});
