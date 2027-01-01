/**
 * StormSale/StormSale#434 — role-based UI permission guards ("b2b RBAC").
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ROLE MAPPING (issue #434 seats → real StormSale organization roles)
 *
 *   Issue seat        | Codebase role   | Source
 *   ------------------+-----------------+------------------------------------
 *   Owner             | ADMIN           | ROLE_DEFINITIONS.ADMIN — "Full
 *                     |                 |   control over team members,
 *                     |                 |   permissions, campaigns, finances,
 *                     |                 |   and escrow." Only verified admins
 *                     |                 |   can switch role perspective.
 *   Billing Admin     | FINANCE         | ROLE_DEFINITIONS.FINANCE — "Process
 *                     |                 |   escrow refunds, authorize
 *                     |                 |   deposits, configure refill
 *                     |                 |   thresholds, view financial
 *                     |                 |   metrics."
 *   Campaign Manager  | CAMPAIGN_MANAGER| ROLE_DEFINITIONS.CAMPAIGN_MANAGER —
 *                     |                 |   "Create and manage campaigns,
 *                     |                 |   configure variants & links, log
 *                     |                 |   sales, and analyze marketing
 *                     |                 |   performance."
 *   Auditor           | VIEWER          | ROLE_DEFINITIONS.VIEWER —
 *                     |                 |   "Read-only access to campaign
 *                     |                 |   analytics, event ledger, and
 *                     |                 |   conversion metrics."
 *
 * The issue's seat names are NOT roles in this codebase; there is no separate
 * "Owner"/"Billing Admin"/"Auditor" role, no <PermissionGuard> component, and
 * permission checks go through `hasCapability()` / `assertCapability()` on
 * `ROLE_DEFINITIONS` (src/lib/teamPermissions.ts). UI gating lives in
 * src/components/advertiser/OrganizationManagement.tsx and
 * src/context/OrganizationContext.tsx.
 *
 * Real capabilities (OrganizationCapability):
 *   campaign:create, campaign:edit, sale:log, escrow:refund, escrow:refill,
 *   team:manage, analytics:view, audit:grant
 *
 * Real seat roles (OrganizationRole):
 *   ADMIN, MARKETING_MANAGER, CAMPAIGN_MANAGER, EDITOR, FINANCE, VIEWER, NONE
 *
 * See NOTES FOR REVIEWERS in the PR body for issue criteria this codebase
 * does not implement (no fake tests are written for them).
 * ─────────────────────────────────────────────────────────────────────────────
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { createElement, type ReactNode } from "react";

import {
  ROLE_DEFINITIONS,
  hasCapability,
  assertCapability,
  getRoleCapabilities,
} from "../lib/teamPermissions";
import type { OrganizationRole, OrganizationCapability } from "../types/organization";

// Real providers + real gated UI (nothing mocked).
import { OrganizationProvider } from "../context/OrganizationContext";
import { NotificationProvider } from "../context/NotificationContext";
import { Web3Provider } from "../context/Web3Context";
import { OrganizationManagement } from "../components/advertiser/OrganizationManagement";
import { AutoRefillConfigModal } from "../components/advertiser/AutoRefillConfigModal";
import { BrandCustomizer } from "../components/advertiser/BrandCustomizer";
import { MyCampaignsList } from "../components/advertiser/MyCampaignsList";
import { AuditorCompliancePortal } from "../components/auditor/AuditorCompliancePortal";

/** Issue #434 seat → real codebase role. */
type Seat = { seat: string; role: OrganizationRole };

const SEATS: Seat[] = [
  { seat: "Owner", role: "ADMIN" },
  { seat: "Billing Admin", role: "FINANCE" },
  { seat: "Campaign Manager", role: "CAMPAIGN_MANAGER" },
  { seat: "Auditor", role: "VIEWER" },
];

/** Every real capability in ROLE_DEFINITIONS. */
const ALL_CAPABILITIES: OrganizationCapability[] = [
  "campaign:create",
  "campaign:edit",
  "sale:log",
  "escrow:refund",
  "escrow:refill",
  "team:manage",
  "analytics:view",
  "audit:grant",
];

/**
 * Capability matrix expected per seat, taken from the real
 * ROLE_DEFINITIONS in src/lib/teamPermissions.ts (verified against it below).
 */
const EXPECTED_CAPABILITIES: Record<OrganizationRole, OrganizationCapability[]> = {
  ADMIN: [...ALL_CAPABILITIES],
  FINANCE: ["escrow:refund", "escrow:refill", "analytics:view"],
  CAMPAIGN_MANAGER: ["campaign:create", "campaign:edit", "sale:log", "analytics:view"],
  VIEWER: ["analytics:view"],
  MARKETING_MANAGER: ["campaign:create", "campaign:edit", "sale:log", "analytics:view"],
  EDITOR: ["campaign:create", "campaign:edit", "sale:log", "analytics:view"],
  NONE: [],
};

const FORBIDDEN_403 = /403 Forbidden/;

function renderWithSeat(ui: ReactNode, role: OrganizationRole) {
  const organization = createElement(OrganizationProvider, { initialRole: role, children: ui });
  const notifications = createElement(NotificationProvider, { children: organization });
  const web3 = createElement(Web3Provider, { children: notifications });
  return render(web3);
}

function element(testId: string): HTMLElement {
  return screen.getByTestId(testId);
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

/* ─────────────────────────────────────────────────────────────────────────
 * 1. Capability-matrix tests per seat
 * ──────────────────────────────────────────────────────────────────────── */

describe("#434 capability matrix per seat (real ROLE_DEFINITIONS)", () => {
  for (const { seat, role } of SEATS) {
    describe(`seat: ${seat} (role ${role})`, () => {
      const expected = EXPECTED_CAPABILITIES[role] ?? [];

      it("matches the real ROLE_DEFINITIONS for this role", () => {
        expect(getRoleCapabilities(role)).toEqual([...ROLE_DEFINITIONS[role].capabilities]);
        expect([...getRoleCapabilities(role)].sort()).toEqual([...expected].sort());
      });

      it("allowed capabilities return true via hasCapability()", () => {
        for (const cap of expected) {
          expect(hasCapability(role, cap)).toBe(true);
        }
      });

      it("forbidden capabilities return false via hasCapability()", () => {
        const forbidden = ALL_CAPABILITIES.filter((c) => !expected.includes(c));
        for (const cap of forbidden) {
          expect(hasCapability(role, cap)).toBe(false);
        }
      });

      it("assertCapability() does not throw for allowed capabilities", () => {
        for (const cap of expected) {
          expect(() => assertCapability(role, cap)).not.toThrow();
        }
      });

      it('assertCapability() throws "403 Forbidden" for forbidden capabilities', () => {
        const forbidden = ALL_CAPABILITIES.filter((c) => !expected.includes(c));
        for (const cap of forbidden) {
          expect(() => assertCapability(role, cap, "test-action")).toThrow(FORBIDDEN_403);
          expect(() => assertCapability(role, cap, "test-action")).toThrow(
            new RegExp(`Role '${role}' does not have capability '${cap.replace(/:/g, "\\:")}'`),
          );
        }
      });
    });
  }
});

/* ─────────────────────────────────────────────────────────────────────────
 * 2. Issue #434 acceptance criteria mapped to real capabilities
 * ──────────────────────────────────────────────────────────────────────── */

describe("#434 acceptance criteria on real roles", () => {
  const bySeat = (name: string) => SEATS.find((s) => s.seat === name)!;

  it("Owner (ADMIN): full access to member management + escrow + campaigns + audit grant", () => {
    const { role } = bySeat("Owner");
    for (const cap of ALL_CAPABILITIES) expect(hasCapability(role, cap)).toBe(true);
    expect(() => assertCapability(role, "team:manage", "invite member")).not.toThrow();
  });

  it("Billing Admin (FINANCE): escrow top-ups/refunds + analytics, cannot change campaign parameters", () => {
    const { role } = bySeat("Billing Admin");
    expect(hasCapability(role, "escrow:refill")).toBe(true); // escrow top-ups
    expect(hasCapability(role, "escrow:refund")).toBe(true);
    expect(hasCapability(role, "analytics:view")).toBe(true);
    expect(hasCapability(role, "campaign:edit")).toBe(false); // cannot change campaign parameters
    expect(hasCapability(role, "campaign:create")).toBe(false);
    expect(hasCapability(role, "sale:log")).toBe(false);
    expect(hasCapability(role, "team:manage")).toBe(false);
    expect(() => assertCapability(role, "campaign:edit", "change campaign parameters")).toThrow(
      FORBIDDEN_403,
    );
  });

  it("Campaign Manager (CAMPAIGN_MANAGER): can edit campaigns, cannot invite members or export audit logs", () => {
    const { role } = bySeat("Campaign Manager");
    expect(hasCapability(role, "campaign:edit")).toBe(true);
    expect(hasCapability(role, "campaign:create")).toBe(true);
    expect(hasCapability(role, "team:manage")).toBe(false); // cannot invite members
    expect(hasCapability(role, "audit:grant")).toBe(false); // cannot export audit logs
    expect(hasCapability(role, "escrow:refund")).toBe(false);
    expect(hasCapability(role, "escrow:refill")).toBe(false);
    expect(() => assertCapability(role, "team:manage", "invite member")).toThrow(FORBIDDEN_403);
    expect(() => assertCapability(role, "audit:grant", "export audit logs")).toThrow(FORBIDDEN_403);
  });

  it("Auditor (VIEWER): read-only; can view analytics; cannot mutate", () => {
    const { role } = bySeat("Auditor");
    expect(getRoleCapabilities(role)).toEqual(["analytics:view"]);
    for (const cap of ALL_CAPABILITIES.filter((c) => c !== "analytics:view")) {
      expect(hasCapability(role, cap)).toBe(false);
    }
  });
});

/* ─────────────────────────────────────────────────────────────────────────
 * 3. Render-level tests on the real gated UI (React Testing Library)
 * ──────────────────────────────────────────────────────────────────────── */

describe("#434 render-level tests on real gated UI per seat", () => {
  describe("member invite / management (OrganizationManagement, gated by team:manage)", () => {
    for (const { seat, role } of SEATS) {
      it(`seat ${seat} (${role})`, () => {
        renderWithSeat(createElement(OrganizationManagement), role);
        const canManage = hasCapability(role, "team:manage");

        // The invite + member-management form is always rendered...
        expect(element("b2b-invite-section")).toBeTruthy();
        // ...but its controls are enabled only for team:manage.
        const inviteEmail = element("input-invite-email") as HTMLInputElement;
        const walletInput = element("input-wallet-address") as HTMLInputElement;
        expect(inviteEmail.disabled).toBe(!canManage);
        expect(walletInput.disabled).toBe(!canManage);
        // "Admin Action Only" notice shown when forbidden.
        expect(screen.queryAllByText("Admin Action Only").length > 0).toBe(!canManage);
      });
    }
  });

  describe("escrow refund (MyCampaignsList, gated by escrow:refund)", () => {
    for (const { seat, role } of SEATS) {
      it(`seat ${seat} (${role})`, () => {
        renderWithSeat(createElement(MyCampaignsList), role);
        const canRefund = hasCapability(role, "escrow:refund");
        const unlocked = screen.queryAllByText(/Refund Unused Escrow/i);
        const locked = screen.queryAllByText(/Refund Locked/i);
        // Each campaign renders one of the two states; locked iff forbidden.
        if (canRefund) {
          expect(unlocked.length).toBeGreaterThan(0);
          expect(locked.length).toBe(0);
        } else {
          expect(locked.length).toBeGreaterThan(0);
          expect(unlocked.length).toBe(0);
        }
      });
    }
  });

  describe("escrow refill (AutoRefillConfigModal, gated by escrow:refill)", () => {
    for (const { seat, role } of SEATS) {
      it(`seat ${seat} (${role})`, () => {
        renderWithSeat(
          createElement(AutoRefillConfigModal, {
            isOpen: true,
            onClose: () => {},
            campaignId: "campaign-1",
            campaignName: "Campaign",
            currentBalanceXlm: 100,
            initialBudgetXlm: 1000,
          }),
          role,
        );
        const canRefill = hasCapability(role, "escrow:refill");
        // "Deposit Now" vs "Deposit Locked", disabled iff forbidden.
        expect(screen.queryByText(/Deposit Locked/i) !== null).toBe(!canRefill);
        expect(screen.queryByText(/Deposit Now/i) !== null).toBe(canRefill);
        // "Locked (<role>)" vs "Save Threshold"
        expect(screen.queryByText(/^Locked \(/i) !== null).toBe(!canRefill);
        expect(screen.queryByText(/Save Threshold/i) !== null).toBe(canRefill);
      });
    }
  });

  describe("campaign edit (BrandCustomizer, gated by campaign:edit)", () => {
    for (const { seat, role } of SEATS) {
      it(`seat ${seat} (${role})`, () => {
        renderWithSeat(createElement(BrandCustomizer), role);
        const canEdit = hasCapability(role, "campaign:edit");
        // Read-only notice shown iff forbidden; real controls stay mounted.
        expect(screen.queryByText(/Read-only preview mode/i) !== null).toBe(!canEdit);
      });
    }
  });

  describe("audit / evidence export", () => {
    it("audit:grant capability exists; only Owner (ADMIN) has it", () => {
      for (const { role } of SEATS) {
        expect(hasCapability(role, "audit:grant")).toBe(role === "ADMIN");
      }
      expect(() => assertCapability("VIEWER", "audit:grant", "export audit logs")).toThrow(
        FORBIDDEN_403,
      );
      expect(() => assertCapability("FINANCE", "audit:grant", "export audit logs")).toThrow(
        FORBIDDEN_403,
      );
      expect(() =>
        assertCapability("CAMPAIGN_MANAGER", "audit:grant", "export audit logs"),
      ).toThrow(FORBIDDEN_403);
      expect(() => assertCapability("ADMIN", "audit:grant", "export audit logs")).not.toThrow();
    });

    it("no role-gated evidence-export control exists on AuditorCompliancePortal (documented, not faked)", () => {
      // Renders for every seat; the Download Evidence Pack control is not
      // hidden/disabled per role in this codebase (see NOTES FOR REVIEWERS).
      for (const { role } of SEATS) {
        cleanup();
        renderWithSeat(createElement(AuditorCompliancePortal), role);
        expect(screen.queryByText(/Download Evidence Pack/i)).not.toBeNull();
      }
    });
  });
});
