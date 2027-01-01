// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * #716: private campaign applications across devices. A fake
 * `/api/applications` backend holds the shared state; clearing localStorage
 * between steps stands in for switching device.
 */

const wallet = vi.hoisted(() => ({
  userAddress: null as string | null,
  connectorType: "freighter" as string | null,
}));
const notify = vi.hoisted(() => vi.fn());

vi.mock("../hooks/useWeb3", () => ({
  useWeb3: () => ({
    userAddress: wallet.userAddress,
    isConnected: Boolean(wallet.userAddress),
    connectorType: wallet.connectorType,
  }),
}));
vi.mock("../lib/stellar", () => ({
  formatStellarAddress: (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`,
}));
vi.mock("../context/NotificationContext", () => ({
  useNotification: () => ({ showNotification: notify }),
}));

import { AffiliateApplicationsQueue } from "../components/advertiser/AffiliateApplicationsQueue";
import { CampaignApplication } from "../components/affiliate/CampaignApplication";
import {
  parseApplication,
  parsePolicy,
  publishCampaignPolicy,
  reviewApplicationLive,
  submitApplicationLive,
  syncAccessState,
  syncCampaignPolicy,
} from "../lib/applicationsApi";
import {
  getAffiliateAccess,
  getApplication,
  mergeRemoteAccessState,
  setCampaignVisibility,
} from "../lib/campaignAccess";
import { getLocalStorage } from "../lib/storage";

const ADVERTISER = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const AFFILIATE = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";

const json = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

/** An in-memory /api/applications, shared by every "device". */
function fakeBackend() {
  const policies = new Map<string, Record<string, unknown>>();
  const applications = new Map<string, Record<string, unknown>>();
  let seq = 0;
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://x");
    const path = url.pathname.replace(/^.*\/applications/, "");
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const policyMatch = path.match(/^\/policies\/(\d+)$/);
    if (policyMatch && method === "GET") {
      const p = policies.get(policyMatch[1]);
      return p ? json(200, p) : json(404, { error: "Not found" });
    }
    if (policyMatch && method === "PUT") {
      const p = { campaignId: policyMatch[1], ...body, updatedAt: "2026-12-18T00:00:00Z" };
      policies.set(policyMatch[1], p);
      return json(200, p);
    }
    if (path === "" && method === "GET") {
      const affiliate = url.searchParams.get("affiliate");
      const advertiser = url.searchParams.get("advertiser");
      const owned = [...policies.values()].filter((p) => p.advertiser === advertiser);
      const apps = [...applications.values()].filter((a) =>
        affiliate ? a.affiliate === affiliate : owned.some((p) => p.campaignId === a.campaignId),
      );
      const related = affiliate
        ? [...policies.values()].filter((p) => apps.some((a) => a.campaignId === p.campaignId))
        : owned;
      return json(200, { applications: apps, policies: related });
    }
    if (path === "" && method === "POST") {
      const app = {
        id: `srv-${++seq}`,
        ...body,
        status: "pending",
        submittedAt: "2026-12-18T10:00:00Z",
      };
      applications.set(app.id, app);
      return json(201, app);
    }
    const appMatch = path.match(/^\/([^/]+)$/);
    if (appMatch && method === "PATCH") {
      const app = applications.get(decodeURIComponent(appMatch[1]));
      if (!app) return json(404, { error: "Application not found" });
      const updated: Record<string, unknown> = {
        ...app,
        status: body.status,
        reviewedBy: body.reviewer,
        reviewedAt: Date.now(),
      };
      applications.set(String(updated.id), updated);
      return json(200, updated);
    }
    return json(500, { error: "unhandled" });
  });
  return { fetchFn, policies, applications };
}

const switchDevice = () => {
  cleanup();
  getLocalStorage().clear();
};

let backend: ReturnType<typeof fakeBackend>;

beforeEach(() => {
  getLocalStorage().clear();
  notify.mockReset();
  wallet.userAddress = null;
  wallet.connectorType = "freighter";
  backend = fakeBackend();
  vi.spyOn(globalThis, "fetch").mockImplementation(backend.fetchFn as typeof fetch);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function lookUp(id: string) {
  fireEvent.change(screen.getByPlaceholderText(/Campaign ID/), { target: { value: id } });
  fireEvent.click(screen.getByRole("button", { name: "Check Access" }));
}

describe("private campaign applications across devices (#716)", () => {
  it("an application from device A reaches the advertiser on device B, and approval unlocks the link", async () => {
    // Advertiser's device: the campaign is created private.
    await publishCampaignPolicy(7, ADVERTISER, "private");

    // Affiliate's device: nothing stored locally; the policy comes from the backend.
    switchDevice();
    wallet.userAddress = AFFILIATE;
    render(<CampaignApplication />);
    lookUp("7");
    expect(await screen.findByText("Private campaign — application required")).toBeTruthy();
    fireEvent.change(screen.getAllByPlaceholderText(/https/)[0], {
      target: { value: "https://example.com/blog" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Submit Application/ }));
    });
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Application Submitted" }),
    );
    expect(backend.applications.size).toBe(1);
    expect(await screen.findByText("Application under review")).toBeTruthy();

    // Advertiser's device: the queue loads it from the backend and approves.
    switchDevice();
    wallet.userAddress = ADVERTISER;
    render(<AffiliateApplicationsQueue />);
    const approve = await screen.findByRole("button", { name: /Approve/ });
    await act(async () => {
      fireEvent.click(approve);
    });
    expect(backend.applications.get("srv-1")?.status).toBe("approved");
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: "Affiliate Approved" }));

    // Affiliate's device again: the approval arrives and the link unlocks.
    switchDevice();
    wallet.userAddress = AFFILIATE;
    render(<CampaignApplication />);
    lookUp("7");
    fireEvent.click(await screen.findByRole("button", { name: /Generate Tracking Link/ }));
    const link = (screen.getByLabelText("Your tracking link") as HTMLInputElement).value;
    expect(link).toContain("campaign=7");
    expect(link).toContain(AFFILIATE);
  });

  it("polls so an approval made elsewhere unlocks the open page", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await publishCampaignPolicy(7, ADVERTISER, "private");
      const app = await submitApplicationLive({
        campaignId: 7,
        affiliate: AFFILIATE,
        channels: ["https://example.com"],
      });
      wallet.userAddress = AFFILIATE;
      render(<CampaignApplication />);
      lookUp("7");
      expect(await screen.findByText("Application under review")).toBeTruthy();

      // The advertiser approves on their device (straight to the backend).
      backend.applications.set(app.id, { ...backend.applications.get(app.id), status: "approved" });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(await screen.findByRole("button", { name: /Generate Tracking Link/ })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports backend failures instead of saving locally", async () => {
    backend.fetchFn.mockImplementation(async () => json(503, {}));
    wallet.userAddress = ADVERTISER;
    render(<AffiliateApplicationsQueue />);
    expect((await screen.findByTestId("applications-sync-error")).textContent).toMatch(/HTTP 503/);

    backend.fetchFn.mockImplementation(async () => json(200, { applications: [] }));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByTestId("applications-sync-error")).toBeNull());
  });

  it("shows the affiliate a sync error and a failed policy lookup", async () => {
    backend.fetchFn.mockImplementation(async () => json(500, { error: "Service down" }));
    wallet.userAddress = AFFILIATE;
    render(<CampaignApplication />);
    expect((await screen.findByTestId("application-sync-error")).textContent).toMatch(
      /Service down/,
    );
    lookUp("7");
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Could Not Load Campaign Access" }),
      ),
    );
  });

  it("keeps the mock connector on local storage only", async () => {
    wallet.connectorType = "mock";
    setCampaignVisibility(7, ADVERTISER, "private");
    wallet.userAddress = AFFILIATE;
    render(<CampaignApplication />);
    lookUp("7");
    fireEvent.change(screen.getAllByPlaceholderText(/https/)[0], {
      target: { value: "https://example.com/blog" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Submit Application/ }));
    });
    expect(getApplication(7, AFFILIATE)?.status).toBe("pending");
    expect(backend.fetchFn).not.toHaveBeenCalled();
  });
});

describe("applicationsApi (#716)", () => {
  it("parses policies and applications defensively", () => {
    expect(parsePolicy(null)).toBeNull();
    expect(
      parsePolicy({ campaignId: "x", advertiser: ADVERTISER, visibility: "private" }),
    ).toBeNull();
    expect(parsePolicy({ campaignId: 7, advertiser: ADVERTISER, visibility: "secret" })).toBeNull();
    expect(
      parsePolicy({ campaignId: "07", advertiser: ADVERTISER, visibility: "public", updatedAt: 5 }),
    ).toEqual({ campaignId: "7", advertiser: ADVERTISER, visibility: "public", updatedAt: 5 });

    const base = {
      id: "a1",
      campaignId: 7,
      affiliate: AFFILIATE,
      status: "pending",
      submittedAt: 10,
    };
    expect(parseApplication(base)).toMatchObject({ channels: [], message: "", submittedAt: 10 });
    expect(parseApplication({ ...base, status: "maybe" })).toBeNull();
    expect(parseApplication({ ...base, campaignId: "nope" })).toBeNull();
    expect(parseApplication({ ...base, submittedAt: "not a date" })).toBeNull();
    expect(
      parseApplication({
        ...base,
        channels: ["https://a.b", 4],
        reviewedAt: "2026-01-01T00:00:00Z",
      }),
    ).toMatchObject({ channels: ["https://a.b"], reviewedAt: Date.parse("2026-01-01T00:00:00Z") });
  });

  it("merges server state over the local copy", () => {
    setCampaignVisibility(7, ADVERTISER, "public");
    mergeRemoteAccessState({
      policies: [{ campaignId: "7", advertiser: ADVERTISER, visibility: "private", updatedAt: 1 }],
    });
    expect(getAffiliateAccess(7, AFFILIATE)).toMatchObject({
      visibility: "private",
      allowed: false,
    });
    mergeRemoteAccessState({});
  });

  it("returns null for a campaign with no backend policy, and throws on errors", async () => {
    await expect(syncCampaignPolicy(99)).resolves.toBeNull();
    backend.fetchFn.mockImplementationOnce(async () => json(200, { nope: true }));
    await expect(syncCampaignPolicy(99)).rejects.toThrow("unexpected response");
    backend.fetchFn.mockImplementationOnce(async () => json(500, {}));
    await expect(syncCampaignPolicy(99)).rejects.toThrow("HTTP 500");
    backend.fetchFn.mockImplementationOnce(async () => json(200, {}));
    await expect(syncAccessState({ affiliate: AFFILIATE })).rejects.toThrow("unexpected response");
    backend.fetchFn.mockImplementationOnce(async () => json(403, { error: "Forbidden" }));
    await expect(publishCampaignPolicy(7, ADVERTISER, "private")).rejects.toThrow("Forbidden");
    backend.fetchFn.mockImplementationOnce(async () => json(200, null));
    await expect(publishCampaignPolicy(7, ADVERTISER, "private")).rejects.toThrow(
      "unexpected response",
    );
  });

  it("validates before sending and surfaces server errors", async () => {
    await publishCampaignPolicy(7, ADVERTISER, "public");
    await expect(
      submitApplicationLive({ campaignId: 7, affiliate: AFFILIATE, channels: ["https://a.bc"] }),
    ).rejects.toThrow("This campaign is public");

    await publishCampaignPolicy(8, ADVERTISER, "private");
    backend.fetchFn.mockImplementationOnce(async () =>
      json(200, { campaignId: "8", advertiser: ADVERTISER, visibility: "private" }),
    );
    backend.fetchFn.mockImplementationOnce(async () => json(409, { error: "Already applied" }));
    await expect(
      submitApplicationLive({ campaignId: 8, affiliate: AFFILIATE, channels: ["https://a.bc"] }),
    ).rejects.toThrow("Already applied");

    backend.fetchFn.mockImplementationOnce(async () =>
      json(200, { campaignId: "8", advertiser: ADVERTISER, visibility: "private" }),
    );
    backend.fetchFn.mockImplementationOnce(async () => json(201, {}));
    await expect(
      submitApplicationLive({ campaignId: 8, affiliate: AFFILIATE, channels: ["https://a.bc"] }),
    ).rejects.toThrow("unexpected response");

    const app = await submitApplicationLive({
      campaignId: 8,
      affiliate: AFFILIATE,
      channels: ["https://a.bc"],
    });
    await expect(reviewApplicationLive(app.id, AFFILIATE, "approved")).rejects.toThrow(
      "Only the campaign's advertiser",
    );
    backend.fetchFn.mockImplementationOnce(async () => json(500, {}));
    await expect(reviewApplicationLive(app.id, ADVERTISER, "approved")).rejects.toThrow("HTTP 500");
    backend.fetchFn.mockImplementationOnce(async () => json(200, {}));
    await expect(reviewApplicationLive(app.id, ADVERTISER, "approved")).rejects.toThrow(
      "unexpected response",
    );
  });
});
