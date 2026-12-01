/**
 * StormSale/StormSale#433 — multi-seat organization switching and session isolation.
 *
 * WHAT IS TESTED, AND THROUGH WHICH CONTEXT
 *
 * The real org-switching model in this codebase is `AuditorTenancyProvider` +
 * `useAuditorTenancy()` (src/context/AuditorTenancyContext.tsx), backed by
 * `src/lib/auditorTenancy.ts` (AUDITOR_ORGANIZATIONS, TENANT_STORAGE_KEY,
 * persistence + in-memory session-key cache). These tests render the REAL
 * provider (React Testing Library `renderHook` inside `AuditorTenancyProvider`)
 * and drive it with `switchTenant`, `provisionDemoKey`, `lockSessionKeys`.
 * No source files are changed and nothing is mocked.
 *
 * Lib-level functions are intentionally NOT re-tested here:
 * `src/tests/auditor-tenancy.test.ts` already covers `isSaleIdInOrg`,
 * `recordsScopedToOrg`, `loadSelectedTenantId`, `persistSelectedTenantId`,
 * `registerDecryptionKey`, `clearTenantSessionKeys`, `getOrganization`, …
 * Only the context-level contract + criterion mapping is added.
 *
 * ISSUE #433 CRITERIA → REAL BEHAVIOR
 *
 * 1. "The org dropdown updates the active context" — real: `switchTenant(orgB)`
 *    changes `org`. Context part tested (a). Header part NOT implemented
 *    (no `X-Organization-Id` header anywhere) — see NOTES.
 * 2. "Query cache invalidation: Org A's cached data must not appear in Org B"
 *    — real hard boundary: `switchTenant` calls `clearTenantSessionKeys()`
 *    and resets `cachedKeyIds`; per-org `saleIds` scoping. Tested (b).
 * 3. "Redirect on unauthorized access when the user is not a member" — NOT
 *    implemented in the tenancy context (no membership model, no redirect);
 *    no fake test. See NOTES. (The separate `OrganizationContext` sets
 *    `currentRole="NONE"` for non-members, no redirect.)
 * 4. "localStorage persistence of the last active org per user account" —
 *    real: `TENANT_STORAGE_KEY` (`stormsale_auditor_tenant_v1`), global key;
 *    per-user-account keying NOT implemented. Global persistence tested (c).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { createElement, type ReactNode } from "react";

import { AuditorTenancyProvider, useAuditorTenancy } from "../context/AuditorTenancyContext";
import {
  AUDITOR_ORGANIZATIONS,
  TENANT_STORAGE_KEY,
  clearTenantSessionKeys,
  getCachedDecryptionKeys,
  recordsScopedToOrg,
  type AuditorOrganization,
} from "../lib/auditorTenancy";

const ORG_A: AuditorOrganization = AUDITOR_ORGANIZATIONS.find(
  (o) => o.id === "northwind-assurance",
)!;
const ORG_B: AuditorOrganization = AUDITOR_ORGANIZATIONS.find((o) => o.id === "helix-compliance")!;

function wrapper({ children }: { children: ReactNode }) {
  return createElement(AuditorTenancyProvider, { children });
}

function renderTenancy() {
  return renderHook(() => useAuditorTenancy(), { wrapper });
}

beforeEach(() => {
  localStorage.clear();
  clearTenantSessionKeys(); // wipe every tenant's in-memory session keys
});

describe("StormSale/StormSale#433 multi-seat organization switching and session isolation", () => {
  /* ------------------------------------------------------------------ *
   * (a) switchTenant changes the active org; no-ops are no-ops.        *
   * ------------------------------------------------------------------ */
  describe("a) switchTenant updates the active context (criterion 1, context part)", () => {
    it("starts on the persisted/default tenant and lists the real organizations", () => {
      const { result } = renderTenancy();
      expect(result.current.org.id).toBe(ORG_A.id);
      expect(result.current.organizations).toBe(AUDITOR_ORGANIZATIONS);
      expect(result.current.organizations.map((o) => o.id)).toEqual(
        AUDITOR_ORGANIZATIONS.map((o) => o.id),
      );
    });

    it("switchTenant(orgB) changes the active org", () => {
      const { result } = renderTenancy();
      act(() => result.current.switchTenant(ORG_B.id));
      expect(result.current.org.id).toBe(ORG_B.id);
      expect(result.current.org.name).toBe(ORG_B.name);
      expect(result.current.org.saleIds).toEqual(ORG_B.saleIds);
    });

    it("switching to an unknown id is a no-op", () => {
      const { result } = renderTenancy();
      act(() => result.current.switchTenant("rogue-corp-not-an-org"));
      expect(result.current.org.id).toBe(ORG_A.id);
    });

    it("switching to the current org is a no-op (and does not wipe keys)", () => {
      const { result } = renderTenancy();
      act(() => result.current.provisionDemoKey());
      const keysBefore = [...result.current.cachedKeyIds];
      expect(keysBefore.length).toBeGreaterThan(0);

      act(() => result.current.switchTenant(result.current.org.id));
      expect(result.current.org.id).toBe(ORG_A.id);
      expect(result.current.cachedKeyIds).toEqual(keysBefore); // no wipe
    });
  });

  /* ------------------------------------------------------------------ *
   * (b) Org A's cached data / keys cannot appear in Org B.             *
   * ------------------------------------------------------------------ */
  describe("b) session isolation across orgs (criterion 2)", () => {
    it("keys provisioned in Org A are gone after switching to B; cachedKeyIds empty in B", () => {
      const { result } = renderTenancy();
      expect(result.current.org.id).toBe(ORG_A.id);

      act(() => result.current.provisionDemoKey());
      expect(result.current.cachedKeyIds.length).toBeGreaterThan(0); // Org A has a key
      expect(getCachedDecryptionKeys(ORG_A.id).length).toBeGreaterThan(0);

      act(() => result.current.switchTenant(ORG_B.id));
      expect(result.current.org.id).toBe(ORG_B.id);
      expect(result.current.cachedKeyIds).toEqual([]); // cachedKeyIds empty in B
      expect(getCachedDecryptionKeys(ORG_A.id)).toEqual([]); // A's keys wiped
      expect(getCachedDecryptionKeys(ORG_B.id)).toEqual([]); // nothing leaked into B
    });

    it("switching back to Org A does not resurrect A's keys", () => {
      const { result } = renderTenancy();
      act(() => result.current.provisionDemoKey()); // key in A
      act(() => result.current.switchTenant(ORG_B.id)); // wipe
      act(() => result.current.switchTenant(ORG_A.id)); // back to A

      expect(result.current.org.id).toBe(ORG_A.id);
      expect(result.current.cachedKeyIds).toEqual([]);
      expect(getCachedDecryptionKeys(ORG_A.id)).toEqual([]);
    });

    it("keys provisioned in B after switching never include A's key ids", () => {
      const { result } = renderTenancy();
      act(() => result.current.provisionDemoKey()); // provisioned in A
      const keyInA = [...result.current.cachedKeyIds];
      act(() => result.current.switchTenant(ORG_B.id)); // wipe + switch
      act(() => result.current.provisionDemoKey()); // provision in B

      const bKeys = result.current.cachedKeyIds;
      expect(bKeys.length).toBeGreaterThan(0);
      for (const k of keyInA) expect(bKeys).not.toContain(k);
    });

    it("B's scoped records never include A's sale ids", () => {
      const { result } = renderTenancy();
      const mixed = [
        ...ORG_A.saleIds.map((saleId) => ({ saleId, org: "A" })),
        ...ORG_B.saleIds.map((saleId) => ({ saleId, org: "B" })),
      ];
      act(() => result.current.switchTenant(ORG_B.id));

      const active = result.current.org;
      // active org's own scope contains none of Org A's sale ids
      for (const saleId of ORG_A.saleIds) {
        expect(active.saleIds).not.toContain(saleId);
      }
      // scoped records filtered to the active tenant contain no Org A rows
      const scoped = recordsScopedToOrg(active.id, mixed);
      expect(scoped.length).toBe(ORG_B.saleIds.length);
      expect(scoped.every((r) => r.org === "B")).toBe(true);
      for (const saleId of ORG_A.saleIds) {
        expect(scoped.map((r) => r.saleId)).not.toContain(saleId);
      }
    });

    it("lockSessionKeys wipes keys for the current tenant", () => {
      const { result } = renderTenancy();
      act(() => result.current.provisionDemoKey());
      expect(result.current.cachedKeyIds.length).toBeGreaterThan(0);
      act(() => result.current.lockSessionKeys());
      expect(result.current.cachedKeyIds).toEqual([]);
      expect(getCachedDecryptionKeys(result.current.org.id)).toEqual([]);
    });
  });

  /* ------------------------------------------------------------------ *
   * (c) localStorage persistence of the active org.                     *
   * ------------------------------------------------------------------ */
  describe("c) localStorage persistence of the last active org (criterion 4)", () => {
    it("after a switch, the new org id is stored under TENANT_STORAGE_KEY", () => {
      const { result } = renderTenancy();
      act(() => result.current.switchTenant(ORG_B.id));
      const stored = localStorage.getItem(TENANT_STORAGE_KEY);
      expect(stored).not.toBeNull();
      expect(JSON.parse(stored!)).toBe(ORG_B.id);
    });

    it("a fresh provider mount restores the persisted org", () => {
      const first = renderTenancy();
      act(() => first.result.current.switchTenant(ORG_B.id));
      first.unmount();

      const second = renderTenancy(); // fresh mount, same jsdom localStorage
      expect(second.result.current.org.id).toBe(ORG_B.id);
    });

    it("a fresh mount on empty storage falls back to the default tenant", () => {
      const { result } = renderTenancy();
      expect(result.current.org.id).toBe(ORG_A.id); // ORG_A is DEFAULT_TENANT_ID
    });

    it("session keys are NOT persisted — only the org selection is", () => {
      const { result } = renderTenancy();
      act(() => result.current.provisionDemoKey());
      act(() => result.current.switchTenant(ORG_B.id));

      const raw = localStorage.getItem(TENANT_STORAGE_KEY);
      expect(JSON.parse(raw!)).toBe(ORG_B.id);
      // key material never appears in storage
      expect(localStorage.getItem(TENANT_STORAGE_KEY)).not.toContain("DECKEY");
      const allKeys = Object.keys(localStorage);
      expect(allKeys).toEqual([TENANT_STORAGE_KEY]);
    });
  });
});
