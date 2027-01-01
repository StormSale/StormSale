// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomShortLink } from "../types/affiliateLink";
import { LinkGeneratorModal } from "../components/affiliate/LinkGeneratorModal";

const mocks = vi.hoisted(() => ({
  useWeb3: vi.fn(),
  showNotification: vi.fn(),
  checkSlugAvailabilityRemote: vi.fn(),
  createCustomShortLink: vi.fn(),
  getShortLinkUrl: vi.fn((slug: string) => `https://stormsale.xyz/c/${slug}`),
  computeWalletFingerprint: vi.fn(),
  isValidStellarAddress: vi.fn(),
}));

vi.mock("../context/Web3Context", () => ({ useWeb3: mocks.useWeb3 }));
vi.mock("../context/NotificationContext", () => ({
  useNotification: () => ({ showNotification: mocks.showNotification }),
}));
vi.mock("../lib/customLinks", () => ({
  checkSlugAvailabilityRemote: mocks.checkSlugAvailabilityRemote,
  createCustomShortLink: mocks.createCustomShortLink,
  getShortLinkUrl: mocks.getShortLinkUrl,
  computeWalletFingerprint: mocks.computeWalletFingerprint,
  normalizeSlug: (slug: string) => slug.trim().toLowerCase(),
  validateSlugFormat: (slug: string) =>
    slug.trim().length >= 3
      ? { valid: true }
      : { valid: false, reason: "Slug must be at least 3 characters long." },
}));
vi.mock("../lib/stellar", () => ({ isValidStellarAddress: mocks.isValidStellarAddress }));

const wallet = `G${"A".repeat(55)}`;
const generatedLink: CustomShortLink = {
  id: "custom-link-1",
  slug: "spring-sale",
  affiliateWallet: wallet,
  walletFingerprint: "fingerprint-1",
  campaignId: "2",
  campaignName: "Web3 Masterclass",
  destinationUrl: "https://merchant.example/product",
  trackingParams: { utm_source: "stormsale", utm_medium: "affiliate" },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  clickCount: 0,
};

describe("LinkGeneratorModal", () => {
  const writeText = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useWeb3.mockReturnValue({ userAddress: wallet });
    mocks.checkSlugAvailabilityRemote.mockImplementation(async (slug: string) => ({
      slug,
      isAvailable: slug.toLowerCase() !== "taken-slug",
      normalizedSlug: slug.toLowerCase(),
      reason: slug.toLowerCase() === "taken-slug" ? "Slug is already registered." : undefined,
    }));
    mocks.computeWalletFingerprint.mockResolvedValue("fingerprint-1");
    mocks.isValidStellarAddress.mockReturnValue(true);
    mocks.createCustomShortLink.mockResolvedValue(generatedLink);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("validates, configures, creates, copies, and resets a custom short link", async () => {
    const onClose = vi.fn();
    const onLinkCreated = vi.fn();
    render(
      <LinkGeneratorModal
        isOpen
        onClose={onClose}
        onLinkCreated={onLinkCreated}
        defaultCampaignId="1"
      />,
    );

    expect(screen.getByText("Fingerprint: pending")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("Fingerprint: fingerprint-1")).toBeTruthy());

    const slugInput = screen.getByLabelText("Custom Short-Link Slug");
    fireEvent.change(slugInput, { target: { value: "taken-slug" } });
    // Availability is checked against the live store (debounced, async).
    expect(await screen.findByText("Collision Detected:")).toBeTruthy();
    expect(screen.getByText("Slug is already registered.")).toBeTruthy();
    expect(mocks.checkSlugAvailabilityRemote).toHaveBeenCalledWith("taken-slug");

    fireEvent.change(slugInput, { target: { value: "spring-sale" } });
    expect(await screen.findByText("Available!")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Target Campaign"), { target: { value: "2" } });
    fireEvent.change(screen.getByPlaceholderText("https://merchant.com/product"), {
      target: { value: "https://merchant.example/product" },
    });
    fireEvent.click(screen.getByText("Preserved Attribution & UTM Parameters"));
    fireEvent.change(screen.getByPlaceholderText("spring-sale"), {
      target: { value: "spring_campaign" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Generate Short Link" }));
    await screen.findByText("Custom Short Link Created!");
    expect(mocks.createCustomShortLink).toHaveBeenCalledWith(
      expect.objectContaining({
        slug: "spring-sale",
        affiliateWallet: wallet,
        campaignId: "2",
        campaignName: "Web3 Masterclass",
        destinationUrl: "https://merchant.example/product",
        customUtmCampaign: "spring_campaign",
      }),
    );
    expect(onLinkCreated).toHaveBeenCalledWith(generatedLink);

    fireEvent.click(screen.getByRole("button", { name: "Copy Link" }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith("https://stormsale.xyz/c/spring-sale"),
    );
    expect(mocks.showNotification).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Link Copied!" }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Create Another Link" }));
    expect((screen.getByLabelText("Custom Short-Link Slug") as HTMLInputElement).value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("reports creation and clipboard errors and handles missing wallets", async () => {
    mocks.createCustomShortLink.mockRejectedValueOnce(new Error("API unavailable"));
    const { unmount } = render(<LinkGeneratorModal isOpen onClose={vi.fn()} />);

    fireEvent.change(screen.getByLabelText("Custom Short-Link Slug"), {
      target: { value: "spring-sale" },
    });
    expect(await screen.findByText("Available!")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Generate Short Link" }));
    await waitFor(() =>
      expect(mocks.showNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Link Creation Failed",
          message: "API unavailable",
        }),
      ),
    );

    mocks.createCustomShortLink.mockResolvedValueOnce(generatedLink);
    fireEvent.click(screen.getByRole("button", { name: "Generate Short Link" }));
    await screen.findByText("Custom Short Link Created!");
    writeText.mockRejectedValueOnce(new Error("Clipboard denied"));
    fireEvent.click(screen.getByRole("button", { name: "Copy Link" }));
    await waitFor(() =>
      expect(mocks.showNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Unable to Copy Link",
          message: "Clipboard denied",
        }),
      ),
    );

    unmount();
    mocks.useWeb3.mockReturnValue({ userAddress: null });
    mocks.computeWalletFingerprint.mockRejectedValueOnce(new Error("Fingerprint unavailable"));
    render(<LinkGeneratorModal isOpen onClose={vi.fn()} />);
    expect(
      screen.getByText("Connect a Stellar wallet to generate a tracked short link."),
    ).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Generate Short Link" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("rejects an invalid connected wallet and leaves the modal closed", async () => {
    mocks.isValidStellarAddress.mockReturnValue(false);
    const onClose = vi.fn();
    const { rerender } = render(<LinkGeneratorModal isOpen={false} onClose={onClose} />);
    expect(screen.queryByText("Custom Short-Link Generator")).toBeNull();
    rerender(<LinkGeneratorModal isOpen onClose={onClose} />);

    fireEvent.change(screen.getByLabelText("Custom Short-Link Slug"), {
      target: { value: "spring-sale" },
    });
    expect(await screen.findByText("Available!")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Generate Short Link" }));
    expect(mocks.showNotification).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Invalid Wallet Address" }),
    );
    expect(mocks.createCustomShortLink).not.toHaveBeenCalled();
  });
  it("surfaces the Redis-config guidance when the live availability check fails (#712)", async () => {
    mocks.checkSlugAvailabilityRemote.mockRejectedValueOnce(
      new Error(
        "Redis store is not configured: missing required environment variable(s) " +
          "UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN. Set UPSTASH_REDIS_REST_URL " +
          "and UPSTASH_REDIS_REST_TOKEN in the Vercel project environment variables " +
          "(or .env.local for local development) — then redeploy.",
      ),
    );
    render(<LinkGeneratorModal isOpen onClose={vi.fn()} />);

    fireEvent.change(screen.getByLabelText("Custom Short-Link Slug"), {
      target: { value: "spring-sale" },
    });

    expect(await screen.findByText("Availability check failed:")).toBeTruthy();
    expect(screen.getByText(/UPSTASH_REDIS_REST_URL/)).toBeTruthy();
    expect(screen.queryByText("Collision Detected:")).toBeNull();
    expect(screen.queryByText("Available!")).toBeNull();
    expect(
      (screen.getByRole("button", { name: "Generate Short Link" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});
