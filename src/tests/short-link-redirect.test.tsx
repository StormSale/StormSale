// @vitest-environment jsdom
/**
 * ShortLinkRedirect always resolves against the live store
 * (GET /api/custom-links/resolve) so the server click counter increments on
 * every visit — including when the slug is already in the session cache.
 * Loading, not-found, and configuration-error states are distinct (#712).
 */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { resetCustomLinksStore, saveCustomLinks } from "../lib/customLinks";
import type { CustomShortLink } from "../types/affiliateLink";
import { ShortLinkRedirect } from "../components/affiliate/ShortLinkRedirect";

const wallet = Keypair.random().publicKey();
const link: CustomShortLink = {
  id: "csl_redirect",
  slug: "redirect-test",
  affiliateWallet: wallet,
  walletFingerprint: "wf_redirect",
  campaignId: "15",
  campaignName: "Campaign #15",
  destinationUrl: "https://merchant.example.com/product",
  trackingParams: {},
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  clickCount: 0,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("ShortLinkRedirect", () => {
  const originalFetch = globalThis.fetch;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    resetCustomLinksStore();
    fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    resetCustomLinksStore();
    vi.restoreAllMocks();
  });

  it("shows loading (not Not Found) while the live resolve is in flight, then redirects", async () => {
    let resolveFetch: (res: Response) => void = () => {};
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    render(<ShortLinkRedirect customSlug="redirect-test" autoRedirect={false} />);
    expect(screen.getByText(/Resolving short link/)).toBeTruthy();
    expect(screen.queryByText("Short Link Not Found")).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/custom-links/resolve?slug=redirect-test",
      undefined,
    );

    resolveFetch(jsonResponse({ ...link, clickCount: 1 }));
    expect(await screen.findByText("Routing to Merchant")).toBeTruthy();
    expect(screen.getByText("/c/redirect-test")).toBeTruthy();
  });

  it("resolves live even on a session-cache hit so the server counts the click", async () => {
    saveCustomLinks([link]);
    fetchMock.mockResolvedValue(jsonResponse({ ...link, clickCount: 7 }));

    render(<ShortLinkRedirect customSlug="redirect-test" autoRedirect={false} />);

    expect(await screen.findByText("Routing to Merchant")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/custom-links/resolve?slug=redirect-test");
  });

  it("renders not-found only after the live resolve returns 404", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: "Slug 'unknown-slug' not found." }, 404));

    render(<ShortLinkRedirect customSlug="unknown-slug" autoRedirect={false} />);
    expect(await screen.findByText("Short Link Not Found")).toBeTruthy();
  });

  it("renders a distinct unavailable view with config guidance on 503 REDIS_NOT_CONFIGURED", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        {
          error:
            "Redis store is not configured: missing required environment variable(s) " +
            "UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN.",
          code: "REDIS_NOT_CONFIGURED",
          missingEnvVars: ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"],
          guidance:
            "Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN in the Vercel " +
            "project environment variables (or .env.local for local development) — " +
            "then redeploy.",
        },
        503,
      ),
    );

    render(<ShortLinkRedirect customSlug="redirect-test" autoRedirect={false} />);
    expect(await screen.findByText("Short Link Unavailable")).toBeTruthy();
    expect(screen.getByText(/UPSTASH_REDIS_REST_URL/)).toBeTruthy();
    expect(screen.queryByText("Short Link Not Found")).toBeNull();
  });

  it("does not expose an unsafe stored destination as a redirect link", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ ...link, slug: "unsafe-destination", destinationUrl: "javascript:alert(1)" }),
    );

    const { container } = render(
      <ShortLinkRedirect customSlug="unsafe-destination" autoRedirect={false} />,
    );
    expect(await screen.findByText("Short Link Not Found")).toBeTruthy();
    expect(container.textContent).not.toContain("javascript:");
  });

  it("auto-redirects to the resolved destination preserving inbound params", async () => {
    const replace = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { pathname: "/c/redirect-test", search: "?subid=visitor-123", replace },
    });
    fetchMock.mockResolvedValue(jsonResponse({ ...link, clickCount: 1 }));

    try {
      render(<ShortLinkRedirect customSlug="redirect-test" />);
      expect(await screen.findByText("Routing to Merchant")).toBeTruthy();
      await waitFor(() => expect(replace).toHaveBeenCalledTimes(1), { timeout: 3000 });
      const target = replace.mock.calls[0][0] as string;
      expect(target).toContain("https://merchant.example.com/product?");
      expect(target).toContain("subid=visitor-123");
      expect(target).toContain("storm_slug=redirect-test");
    } finally {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: originalLocation,
      });
    }
  });
});
