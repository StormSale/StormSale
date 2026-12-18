import { Sidebar } from "../components/shared/Sidebar";
import { MaintenanceBanner } from "../components/shared/MaintenanceBanner";
import { ThemeToggle } from "../components/shared/ThemeToggle";
import { JoinCampaignButton } from "../components/affiliate/JoinCampaignButton";
import { SalesList } from "../components/affiliate/SalesList";
import { ClaimPayouts } from "../components/affiliate/ClaimPayouts";
import { AffiliateOverview } from "../components/affiliate/AffiliateOverview";
import { AffiliateClickStreamHeatmap } from "../components/affiliate/ClickStreamHeatmap";
import { TelegramCampaignBrowser } from "../components/affiliate/TelegramCampaignBrowser";
import { CustomLinksManager } from "../components/affiliate/CustomLinksManager";
import { CampaignApplication } from "../components/affiliate/CampaignApplication";
import { AffiliateLeaderboard } from "../components/affiliate/AffiliateLeaderboard";
import { MilestoneBadges } from "../components/affiliate/MilestoneBadges";
import { TierCommissionCalculator } from "../components/affiliate/TierCommissionCalculator";
import { AffiliateEarningsCharts } from "../components/affiliate/AffiliateEarningsCharts";
import { ReferralNetworkTree } from "../components/affiliate/ReferralNetworkTree";
import {
  Users,
  TrendingUp,
  BarChart3,
  DollarSign,
  Shield,
  LayoutDashboard,
  Globe2,
  Send,
  Sliders,
  Link2,
  Trophy,
  Award,
  GitBranch,
  ShieldCheck,
  Star,
  LineChart,
} from "lucide-react";
import { NotificationProvider } from "../context/NotificationContext";
import { ReferralTreeProvider } from "../context/ReferralTreeContext";
import { ZKProofProvider } from "../context/ZKProofContext";
import { usePreference } from "../hooks/usePreference";
import { motion } from "framer-motion";
import { isTelegramMiniApp } from "../lib/telegram";
import { AffiliateSettings } from "../components/affiliate/AffiliateSettings";
import { TelegramAlertsCard } from "../components/affiliate/TelegramAlertsCard";
import { AffiliateIssueReports } from "../components/affiliate/AffiliateIssueReports";
import { ZKProofGenerator } from "../components/affiliate/ZKProofGenerator";
import { DisputesManager } from "../components/affiliate/DisputesManager";
import { CampaignWatchlist } from "../components/affiliate/CampaignWatchlist";
import { PortfolioPerformance } from "../components/affiliate/PortfolioPerformance";
import { Button } from "../components/ui/button";
import { EmptyState } from "../components/shared/EmptyState";
import { useSafeWeb3 } from "../hooks/useWeb3";
import { useSaleLoggedToasts } from "../hooks/useSaleLoggedToasts";

interface AffiliateProps {
  onBack: () => void;
  initialTab?: string;
}

const AFFILIATE_TABS = [
  "overview",
  "earnings-history",
  "heatmap",
  "referral-tree",
  "zk-portfolio",
  "telegram-browser",
  "custom-links",
  "leaderboard",
  "milestones",
  "join-campaign",
  "my-sales",
  "tier-calculator",
  "issue-reports",
  "claim-payouts",
  "disputes",
  "settings",
  "security",
  "apply-links",
  "watchlist",
  "portfolio",
] as const;
type AffiliateTab = (typeof AFFILIATE_TABS)[number];

const AffiliateContent: React.FC<AffiliateProps> = ({ onBack, initialTab = "overview" }) => {
  const [activeTab, setActiveTab] = usePreference<AffiliateTab>(
    "stormsale.affiliate.tab",
    AFFILIATE_TABS.includes(initialTab as AffiliateTab)
      ? (initialTab as AffiliateTab)
      : isTelegramMiniApp()
        ? "telegram-browser"
        : "overview",
    (v) => AFFILIATE_TABS.includes(v as AffiliateTab),
  );
  // #718: celebrate each log_sale credited to this wallet as it settles.
  const web3 = useSafeWeb3();
  useSaleLoggedToasts(web3?.userAddress, () => setActiveTab("my-sales"));

  const tabs = [
    { id: "overview", label: "Dashboard Overview", icon: LayoutDashboard, core: true },
    { id: "join-campaign", label: "Join Campaign", icon: Users, core: true },
    { id: "apply-links", label: "Apply & Tracking Links", icon: Link2, core: true },
    { id: "my-sales", label: "My Sales & Commissions", icon: DollarSign, core: true },
    { id: "claim-payouts", label: "Claim Payouts", icon: TrendingUp, core: true },
    { id: "earnings-history", label: "Earnings & Performance", icon: BarChart3 },
    { id: "heatmap", label: "Click Heatmap", icon: Globe2 },
    { id: "referral-tree", label: "Referral Network (2% Override)", icon: GitBranch },
    { id: "zk-portfolio", label: "ZK Revenue Proofs ($50K+)", icon: ShieldCheck },
    { id: "telegram-browser", label: "Telegram Campaigns", icon: Send },
    { id: "custom-links", label: "Custom Short Links", icon: Link2 },
    { id: "leaderboard", label: "Leaderboards", icon: Trophy },
    { id: "milestones", label: "Milestone Badges", icon: Award },
    { id: "tier-calculator", label: "Tier & Commission Calculator", icon: TrendingUp },
    { id: "issue-reports", label: "Report an Issue", icon: Shield },
    { id: "disputes", label: "Disputes & Mediation", icon: Shield },
    { id: "settings", label: "Personalized Settings", icon: Sliders },
    { id: "security", label: "Security & Keys", icon: Shield },
    { id: "watchlist", label: "My Watchlist", icon: Star },
    { id: "portfolio", label: "Portfolio Performance", icon: LineChart },
  ];

  const renderContent = () => {
    switch (activeTab) {
      case "earnings-history":
        return <AffiliateEarningsCharts onNavigateToClaim={() => setActiveTab("claim-payouts")} />;
      case "heatmap":
        return <AffiliateClickStreamHeatmap />;
      case "referral-tree":
        return <ReferralNetworkTree />;
      case "zk-portfolio":
        return <ZKProofGenerator />;
      case "telegram-browser":
        return <TelegramCampaignBrowser />;
      case "custom-links":
        return <CustomLinksManager />;
      case "leaderboard":
        return <AffiliateLeaderboard onSelectMilestones={() => setActiveTab("milestones")} />;
      case "milestones":
        return <MilestoneBadges />;
      case "join-campaign":
        return <JoinCampaignButton />;
      case "apply-links":
        return <CampaignApplication />;
      case "my-sales":
        return <SalesList />;
      case "tier-calculator":
        return <TierCommissionCalculator />;
      case "issue-reports":
        return <AffiliateIssueReports />;
      case "claim-payouts":
        return <ClaimPayouts />;
      case "watchlist":
        return <CampaignWatchlist onBrowseCampaigns={() => setActiveTab("telegram-browser")} />;
      case "portfolio":
        return <PortfolioPerformance />;
      case "disputes":
        return <DisputesManager />;
      case "settings":
        return (
          <div className="space-y-6">
            <AffiliateSettings />
            <TelegramAlertsCard />
          </div>
        );
      case "overview":
      default:
        return (
          <div className="space-y-6">
            <EmptyState
              role="affiliate"
              onAction={(destination) => setActiveTab(destination as AffiliateTab)}
            />
            <AffiliateOverview
              onNavigate={setActiveTab}
              onNavigateToLeaderboard={() => setActiveTab("leaderboard")}
              onNavigateToMilestones={() => setActiveTab("milestones")}
            />
          </div>
        );
    }
  };

  return (
    <div className="flex flex-col lg:flex-row min-h-screen bg-slate-50 dark:bg-zinc-950 font-sans selection:bg-indigo-500/30">
      <Sidebar
        activeTab={activeTab}
        onTabChange={(tab) => setActiveTab(tab as AffiliateTab)}
        tabs={tabs}
        onBack={onBack}
        roleName="Affiliate Pro"
      />

      {/* Main Content Area */}
      <div className="flex-1 p-4 lg:p-8 lg:overflow-y-auto">
        <div className="max-w-6xl mx-auto space-y-6">
          {/* Header Bar with Persistent Theme Toggle & Settings Navigation */}
          <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-zinc-800">
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                Affiliate Pro Portal
              </span>
              <h2 className="text-xl font-bold text-zinc-900 dark:text-white capitalize">
                {tabs.find((t) => t.id === activeTab)?.label || "Dashboard Overview"}
              </h2>
            </div>
            <div className="flex items-center space-x-3">
              <ThemeToggle />
              <Button
                variant={activeTab === "settings" ? "default" : "outline"}
                size="sm"
                onClick={() => setActiveTab("settings")}
                aria-label="Preferences"
                className="rounded-xl h-10 px-4 font-semibold text-xs flex items-center space-x-1.5 border border-slate-200 dark:border-zinc-800"
              >
                <Sliders className="w-4 h-4" />
                <span className="hidden sm:inline">Preferences</span>
              </Button>
            </div>
          </div>

          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
          >
            <MaintenanceBanner />
            {renderContent()}
          </motion.div>
        </div>
      </div>
    </div>
  );
};

export const Affiliate: React.FC<AffiliateProps> = (props) => (
  <NotificationProvider>
    <ReferralTreeProvider allowDemoSeed={false}>
      <ZKProofProvider>
        <AffiliateContent {...props} />
      </ZKProofProvider>
    </ReferralTreeProvider>
  </NotificationProvider>
);
