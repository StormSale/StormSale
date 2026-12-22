/**
 * Campaign types for StormSale
 */

export interface CommissionRate {
  affiliate: number; // Percentage (e.g., 10 for 10%)
  tier?: string; // Optional tier identifier
}

export interface Campaign {
  id: string;
  title: string;
  description?: string;
  advertiserAddress: string;
  escrowBudget: number; // In XLM
  commissionRates: CommissionRate[];
  startDate: string | Date;
  endDate?: string | Date;
  isVerified: boolean;
  merchantLogo?: string;
  status: "active" | "pending" | "completed" | "cancelled";
  createdAt: string | Date;
  updatedAt: string | Date;
}
