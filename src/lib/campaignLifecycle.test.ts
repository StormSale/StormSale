import { describe, it, expect } from "vitest";
import {
  archiveCampaign,
  duplicateCampaign,
  filterCampaignsByTab,
  type ManagedCampaign,
} from "./campaignLifecycle";

const BASE_CAMPAIGN: ManagedCampaign = {
  id: "cmp_1",
  title: "Q2 Growth",
  description: "Affiliate launch campaign",
  budgetXlm: 5000,
  commissionBps: 750,
  startDateIso: "2026-04-01",
  endDateIso: "2026-04-30",
  status: "active",
  version: 1,
};

describe("campaignLifecycle", () => {
  it("duplicates a campaign with (Copy) suffix, incremented version, and parent lineage", () => {
    const copy = duplicateCampaign(BASE_CAMPAIGN, {
      id: "cmp_2",
      budgetXlm: 8000,
      startDateIso: "2026-05-01",
    });
    expect(copy.title).toBe("Q2 Growth (Copy)");
    expect(copy.budgetXlm).toBe(8000);
    expect(copy.version).toBe(2);
    expect(copy.parentCampaignId).toBe("cmp_1");
    expect(copy.description).toBe(BASE_CAMPAIGN.description);
  });

  it("archives campaigns out of main view while keeping them searchable in Archived tab", () => {
    const archived = archiveCampaign(BASE_CAMPAIGN, "2026-05-01T00:00:00Z");
    const list = [archived, duplicateCampaign(BASE_CAMPAIGN, { id: "cmp_2" })];

    expect(filterCampaignsByTab(list, "active")).toHaveLength(1);
    expect(filterCampaignsByTab(list, "archived")).toHaveLength(1);
    expect(filterCampaignsByTab(list, "archived", "growth")).toHaveLength(1);
    expect(filterCampaignsByTab(list, "archived", "nonexistent")).toHaveLength(0);
  });
});
