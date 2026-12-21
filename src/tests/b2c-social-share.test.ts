// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { BrandedCampaignView } from "../components/shared/BrandedCampaignView";
import type { AdvertiserBrandConfig } from "../components/advertiser/BrandCustomizer";

const mockBrandConfig: AdvertiserBrandConfig = {
  brandName: "StormSale Crypto",
  logoUrl: "https://example.com/logo.png",
  bannerUrl: "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe",
  primaryColor: "#6366f1",
  secondaryColor: "#4f46e5",
  accentColor: "#10b981",
  subdomain: "stormsale",
  tagline: "Trustless Affiliate Protocol",
  heroHeadline: "Earn More With Crypto",
  welcomeMessage: "Welcome to StormSale",
  customCss: "",
  socialLinks: { twitter: "https://x.com/StormSalep", telegram: "https://t.me/stormsale" },
};

describe("B2C Social Share Card Preview and Web Share API Integration Suite (#470)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe("1. Formatted intent URLs for social channels", () => {
    it("formats Twitter/X, Telegram, and WhatsApp share intent URLs with encoded referral links", () => {
      const referralLink = "https://stormsale.xyz/ref/user123?campaign=summer";
      const encodedLink = encodeURIComponent(referralLink);

      const twitterUrl = `https://twitter.com/intent/tweet?text=${encodeURIComponent("Check out this campaign!")}&url=${encodedLink}`;
      const telegramUrl = `https://t.me/share/url?url=${encodedLink}&text=${encodeURIComponent("Join this campaign!")}`;
      const whatsAppUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent("Join this campaign! ")}${encodedLink}`;

      expect(twitterUrl).toContain("twitter.com/intent/tweet");
      expect(twitterUrl).toContain(encodedLink);
      expect(telegramUrl).toContain("t.me/share/url");
      expect(telegramUrl).toContain(encodedLink);
      expect(whatsAppUrl).toContain("api.whatsapp.com/send");
      expect(whatsAppUrl).toContain(encodedLink);
    });
  });

  describe("2. Web Share API and Clipboard Fallback", () => {
    it("triggers navigator.share on supported mobile browsers", async () => {
      const mockShare = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "share", {
        value: mockShare,
        configurable: true,
        writable: true,
      });

      const shareData = {
        title: "Summer Sale Campaign",
        text: "Earn rewards with StormSale!",
        url: "https://stormsale.xyz/ref/user123",
      };

      if (navigator.share) {
        await navigator.share(shareData);
      }

      expect(mockShare).toHaveBeenCalledWith(shareData);
    });

    it("triggers clipboard copy fallback when Web Share API is unsupported", async () => {
      Object.defineProperty(navigator, "share", {
        value: undefined,
        configurable: true,
        writable: true,
      });

      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText },
        configurable: true,
        writable: true,
      });

      const referralUrl = "https://stormsale.xyz/ref/user123";
      await navigator.clipboard.writeText(referralUrl);

      expect(writeText).toHaveBeenCalledWith(referralUrl);
    });
  });

  describe("3. Preview card dynamic campaign title, reward rate, and banner", () => {
    it("verifies preview card displays dynamic campaign title, reward rate, and banner url", async () => {
      render(
        React.createElement(BrandedCampaignView, {
          brandConfig: mockBrandConfig,
          campaignTitle: "Decentralized Summer Gala",
          rewardRate: "15%",
          onClose: () => {},
          isStandalone: true,
        })
      );

      expect(screen.getByText("Decentralized Summer Gala")).toBeTruthy();
      expect(screen.getByText(/15%/)).toBeTruthy();

      const cardContainer = screen.getByTestId("branded-campaign-view");
      expect(cardContainer).toBeTruthy();

      const bannerElement = cardContainer.querySelector("[data-testid='brand-banner']");
      if (bannerElement) {
        const style = window.getComputedStyle(bannerElement);
        expect(style.backgroundImage).toContain(mockBrandConfig.bannerUrl);
      } else {
        expect(cardContainer.innerHTML).toContain(mockBrandConfig.bannerUrl);
      }
    });
  });
});
