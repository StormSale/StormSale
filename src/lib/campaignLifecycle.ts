export type CampaignStatus = "active" | "paused" | "archived";

export interface ManagedCampaign {
  id: string;
  title: string;
  description: string;
  budgetXlm: number;
  commissionBps: number;
  startDateIso: string;
  endDateIso: string;
  status: CampaignStatus;
  version: number;
  parentCampaignId?: string;
  archivedAtIso?: string;
}

export interface DuplicateCampaignOverrides {
  id: string;
  budgetXlm?: number;
  startDateIso?: string;
  endDateIso?: string;
}

export function duplicateCampaign(
  source: ManagedCampaign,
  overrides: DuplicateCampaignOverrides,
): ManagedCampaign {
  return {
    ...source,
    id: overrides.id,
    title: `${source.title} (Copy)`,
    budgetXlm: overrides.budgetXlm ?? source.budgetXlm,
    startDateIso: overrides.startDateIso ?? source.startDateIso,
    endDateIso: overrides.endDateIso ?? source.endDateIso,
    status: "active",
    version: source.version + 1,
    parentCampaignId: source.id,
    archivedAtIso: undefined,
  };
}

export function archiveCampaign(
  campaign: ManagedCampaign,
  archivedAtIso = new Date().toISOString(),
): ManagedCampaign {
  return {
    ...campaign,
    status: "archived",
    archivedAtIso,
  };
}

export function filterCampaignsByTab(
  campaigns: ManagedCampaign[],
  tab: "active" | "archived",
  searchQuery = "",
): ManagedCampaign[] {
  const q = searchQuery.trim().toLowerCase();
  return campaigns.filter((c) => {
    const matchesTab = tab === "archived" ? c.status === "archived" : c.status !== "archived";
    if (!matchesTab) return false;
    if (!q) return true;
    return (
      c.title.toLowerCase().includes(q) ||
      c.description.toLowerCase().includes(q) ||
      c.id.toLowerCase().includes(q)
    );
  });
}
