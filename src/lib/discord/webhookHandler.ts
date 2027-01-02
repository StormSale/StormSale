/**
 * Discord Webhook Integration Handler
 * Issue #198: Discord Community Bot for Real-Time Campaign Launch Announcements
 *
 * Handles formatting and sending campaign announcement embeds to Discord
 * with filtering by minimum budget threshold.
 */

import type { Campaign } from "../../types/campaign";

export interface DiscordEmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

export interface DiscordEmbed {
  title: string;
  description: string;
  color: number;
  fields: DiscordEmbedField[];
  thumbnail?: {
    url: string;
  };
  footer?: {
    text: string;
    icon_url?: string;
  };
  timestamp?: string;
}

export interface DiscordWebhookPayload {
  content?: string;
  embeds: DiscordEmbed[];
  username?: string;
  avatar_url?: string;
}

export interface DiscordWebhookConfig {
  webhookUrl: string;
  minBudgetThreshold: number; // in XLM
  enableNotifications: boolean;
  username?: string;
  avatarUrl?: string;
}

/**
 * Format campaign data into a Discord embed
 */
export function formatCampaignEmbed(
  campaign: Campaign,
  merchantLogo?: string,
  affiliateLink?: string,
): DiscordEmbed {
  const commissionsStr = campaign.commissionRates
    .map((rate) => `${rate.affiliate}% (${rate.tier ? `Tier ${rate.tier}` : "default"})`)
    .join("\n");

  const fields: DiscordEmbedField[] = [
    {
      name: "Commission Rate",
      value: commissionsStr || "Not specified",
      inline: true,
    },
    {
      name: "Escrow Budget (XLM)",
      value: campaign.escrowBudget.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
      inline: true,
    },
    {
      name: "Start Date",
      value: new Date(campaign.startDate).toLocaleDateString("en-US", { timeZone: "UTC" }),
      inline: true,
    },
    {
      name: "End Date",
      value: campaign.endDate
        ? new Date(campaign.endDate).toLocaleDateString("en-US", { timeZone: "UTC" })
        : "Ongoing",
      inline: true,
    },
  ];

  // Add verified badge indicator if applicable
  if (campaign.isVerified) {
    fields.push({
      name: "Verification",
      value: "✅ Verified Merchant",
      inline: true,
    });
  }

  // Add affiliate link
  if (affiliateLink) {
    fields.push({
      name: "Join as Affiliate",
      value: `[Apply Now](${affiliateLink})`,
      inline: false,
    });
  }

  return {
    title: `🚀 ${campaign.title}`,
    description: campaign.description || "New high-budget campaign launched on StormSale!",
    color: 0x1e90ff, // Dodger blue
    fields,
    thumbnail: merchantLogo
      ? {
          url: merchantLogo,
        }
      : undefined,
    footer: {
      text: "StormSale Affiliate Network",
      icon_url: "https://stormsale.io/logo.png", // Placeholder - update with actual logo
    },
    timestamp: new Date().toISOString(),
  };
}

/**
 * Send formatted campaign announcement to Discord webhook
 */
export async function sendCampaignToDiscord(
  campaign: Campaign,
  config: DiscordWebhookConfig,
  merchantLogo?: string,
  affiliateLink?: string,
): Promise<{ success: boolean; messageId?: string; error?: string }> {
  // Validate configuration
  if (!config.enableNotifications) {
    return { success: false, error: "Discord notifications disabled" };
  }

  if (!config.webhookUrl) {
    return { success: false, error: "Discord webhook URL not configured" };
  }

  // Check budget threshold
  if (campaign.escrowBudget < config.minBudgetThreshold) {
    return {
      success: false,
      error: `Campaign budget (${campaign.escrowBudget} XLM) below threshold (${config.minBudgetThreshold} XLM)`,
    };
  }

  // Format embed
  const embed = formatCampaignEmbed(campaign, merchantLogo, affiliateLink);

  // Create payload
  const payload: DiscordWebhookPayload = {
    embeds: [embed],
    username: config.username || "StormSale Campaign Bot",
    avatar_url: config.avatarUrl,
  };

  try {
    const response = await fetch(config.webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const error = await response.text();
      return {
        success: false,
        error: `Discord API error: ${response.status} - ${error}`,
      };
    }

    // Discord webhook response doesn't include message ID in standard webhook,
    // but we can track that it was sent
    return {
      success: true,
      messageId: `discord-${campaign.id}-${Date.now()}`,
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error sending to Discord",
    };
  }
}

/**
 * Verify Discord webhook URL is valid
 */
export async function validateDiscordWebhook(
  webhookUrl: string,
): Promise<{ valid: boolean; error?: string }> {
  try {
    // Validate URL format
    const url = new URL(webhookUrl);
    if (!url.hostname.includes("discord")) {
      return { valid: false, error: "Invalid Discord webhook URL" };
    }

    // Test webhook with a minimal payload
    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        content: "🧪 Webhook validation test from StormSale",
      }),
    });

    if (!response.ok) {
      return {
        valid: false,
        error: `Discord webhook validation failed: ${response.status}`,
      };
    }

    return { valid: true };
  } catch (error) {
    return {
      valid: false,
      error: error instanceof Error ? error.message : "Invalid webhook URL",
    };
  }
}
