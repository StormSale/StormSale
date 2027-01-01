import { z } from "zod";

export type CampaignStatus = "Active" | "Paused" | "Completed";

export const CAMPAIGN_FILTERS_KEY = "advertiser.campaigns.filters";
export const campaignFiltersSchema = z.object({
  search: z.string().max(200),
  statusFilter: z.enum(["All", "LowEscrow", "Active", "Paused", "Completed"]),
});
export type CampaignFilters = z.infer<typeof campaignFiltersSchema>;
export const DEFAULT_CAMPAIGN_FILTERS: CampaignFilters = { search: "", statusFilter: "All" };

export interface Campaign {
  id: string;
  onChainId?: number;
  name: string;
  description?: string;
  productUrl?: string;
  brand?: string;
  status: CampaignStatus;
  commissionRate: number;
  clearingPeriod: string;
  totalSales: number;
  totalRevenue: string;
  totalCommissions: string;
  affiliates: number;
  createdAt: string;
  contractAddress: string;
  escrowInitial: number; // Initial escrow budget (XLM)
  escrowBalance: number; // Current remaining escrow balance (XLM)
  isRefunded?: boolean;
  currentBalanceXlm?: number;
  initialBudgetXlm?: number;
  refillThresholdPercent?: number;
  ttlRemainingLedgers?: number;
}

export const initialMockCampaigns: Campaign[] = [
  {
    id: "1",
    onChainId: 1,
    name: "Tech Gadgets Pro",
    status: "Active",
    commissionRate: 10,
    clearingPeriod: "14 Days",
    totalSales: 124,
    totalRevenue: "$24,800",
    totalCommissions: "$2,480",
    affiliates: 12,
    createdAt: "2026-04-01",
    contractAddress: "CA7Q...1234",
    escrowInitial: 5000,
    escrowBalance: 3250, // 65.0% - Healthy
    initialBudgetXlm: 5000,
    currentBalanceXlm: 3250,
    refillThresholdPercent: 15,
    isRefunded: false,
    ttlRemainingLedgers: 7850, // Low TTL (< 10k ledgers) - requires restoration!
  },
  {
    id: "2",
    onChainId: 2,
    name: "Web3 Masterclass",
    status: "Active",
    commissionRate: 15,
    clearingPeriod: "7 Days",
    totalSales: 89,
    totalRevenue: "$44,500",
    totalCommissions: "$6,675",
    affiliates: 8,
    createdAt: "2026-04-15",
    contractAddress: "CB9E...5678",
    escrowInitial: 10000,
    escrowBalance: 750, // 7.5% - LOW ESCROW ALERT (< 10%)
    initialBudgetXlm: 10000,
    currentBalanceXlm: 750,
    refillThresholdPercent: 15,
    isRefunded: false,
    ttlRemainingLedgers: 420000, // Healthy
  },
  {
    id: "3",
    onChainId: 3,
    name: "Crypto Tools Suite",
    status: "Paused",
    commissionRate: 12,
    clearingPeriod: "30 Days",
    totalSales: 67,
    totalRevenue: "$33,500",
    totalCommissions: "$4,020",
    affiliates: 6,
    createdAt: "2026-03-20",
    contractAddress: "CC2K...9012",
    escrowInitial: 8000,
    escrowBalance: 680, // 8.5% - LOW ESCROW ALERT (< 10%)
    initialBudgetXlm: 8000,
    currentBalanceXlm: 680,
    refillThresholdPercent: 20,
    isRefunded: false,
    ttlRemainingLedgers: 38000, // Warning
  },
  {
    id: "4",
    onChainId: 4,
    name: "DeFi Starter Pack",
    status: "Completed",
    commissionRate: 8,
    clearingPeriod: "14 Days",
    totalSales: 45,
    totalRevenue: "$22,500",
    totalCommissions: "$1,800",
    affiliates: 5,
    createdAt: "2026-02-10",
    contractAddress: "CD4M...3456",
    escrowInitial: 3000,
    escrowBalance: 1200, // Ended campaign with 1,200 XLM unused escrow - REFUNDABLE
    initialBudgetXlm: 3000,
    currentBalanceXlm: 1200,
    refillThresholdPercent: 10,
    isRefunded: false,
    ttlRemainingLedgers: 12000,
  },
  {
    id: "5",
    onChainId: 5,
    name: "Stellar MicroPay Launch",
    status: "Completed",
    commissionRate: 5,
    clearingPeriod: "7 Days",
    totalSales: 110,
    totalRevenue: "$55,000",
    totalCommissions: "$2,750",
    affiliates: 15,
    createdAt: "2026-01-05",
    contractAddress: "CE1P...7890",
    escrowInitial: 4000,
    escrowBalance: 0,
    initialBudgetXlm: 4000,
    currentBalanceXlm: 0,
    refillThresholdPercent: 15,
    isRefunded: true, // Already refunded
    ttlRemainingLedgers: 0, // Archived
  },
  {
    id: "6",
    name: "Enterprise Soroban Summit",
    status: "Completed",
    commissionRate: 10,
    clearingPeriod: "14 Days",
    totalSales: 320,
    totalRevenue: "$160,000",
    totalCommissions: "$16,000",
    affiliates: 24,
    createdAt: "2026-01-15",
    contractAddress: "CF8R...4321",
    escrowInitial: 30000,
    escrowBalance: 18500, // Ended campaign with 18,500 XLM unused escrow (> $10k Threshold)
    initialBudgetXlm: 30000,
    currentBalanceXlm: 18500,
    refillThresholdPercent: 15,
    isRefunded: false,
    ttlRemainingLedgers: 420000,
  },
];

export const mockCampaigns = initialMockCampaigns;

export const statusConfig: Record<CampaignStatus, { badge: string; dot: string }> = {
  Active: {
    badge: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-400",
    dot: "bg-emerald-500",
  },
  Paused: {
    badge: "bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-400",
    dot: "bg-amber-500",
  },
  Completed: {
    badge: "bg-slate-200 text-slate-600 dark:bg-zinc-800 dark:text-zinc-400",
    dot: "bg-slate-400 dark:bg-zinc-500",
  },
};
