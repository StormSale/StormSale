import { useState, useEffect } from "react";
import { MaintenanceBanner } from "../components/shared/MaintenanceBanner";
import { Button } from "../components/ui/button";
import { Sidebar } from "../components/shared/Sidebar";
import { CreateCampaignWizard } from "../components/advertiser/CreateCampaignWizard";
import { CreateCampaignForm } from "../components/advertiser/CreateCampaignForm";
import { LogSaleForm } from "../components/advertiser/LogSaleForm";
import { GrantAccessForm } from "../components/advertiser/GrantAccessForm";
import { CampaignAnalytics } from "../components/advertiser/CampaignAnalytics";
import { MyCampaignsList } from "../components/advertiser/MyCampaignsList";
import { WebhookManager } from "../components/advertiser/WebhookManager";
import { BrandCustomizer } from "../components/advertiser/BrandCustomizer";
import { AuditAccessPortal } from "../components/advertiser/AuditAccessPortal";
import { CohortVisualizer } from "../components/advertiser/CohortVisualizer";
import { AffiliateApplicationsQueue } from "../components/advertiser/AffiliateApplicationsQueue";
import { BatchSaleUploader } from "../components/advertiser/BatchSaleUploader";
import { OrganizationManagement } from "../components/advertiser/OrganizationManagement";
import { FraudRiskPartnerTable } from "../components/advertiser/FraudRiskPartnerTable";
import { FraudRiskProvider } from "../context/FraudRiskContext";
import { NotificationProvider } from "../context/NotificationContext";
import { OrganizationProvider } from "../context/OrganizationContext";
import { ContractTTLRestorer } from "../components/advertiser/ContractTTLRestorer";
import { EscrowBalanceMonitor } from "../components/advertiser/EscrowBalanceMonitor";
import { STELLAR_CONFIG } from "../config/stellar";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../components/ui/card";
import { usePreference } from "../hooks/usePreference";
import { getDisputes, acceptDisputeTicket, type DisputeTicket } from "../lib/disputesManager";
import { LiveDisputeQueue } from "../components/advertiser/LiveDisputeQueue";
import { useSafeWeb3 } from "../hooks/useWeb3";
import { EmptyState } from "../components/shared/EmptyState";
import {
  ArrowRight,
  Plus,
  BarChart3,
  Shield,
  Users,
  Eye,
  TrendingUp,
  Megaphone,
  Radio,
  Palette,
  FileSearch,
  Layers,
  Coins,
  ClipboardList,
  FileSpreadsheet,
  ShieldCheck,
  ShieldAlert,
  CheckCircle2,
  Clock,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

interface AdvertiserProps {
  onBack: () => void;
}

const ADVERTISER_TABS = [
  "overview",
  "create-campaign",
  "my-campaigns",
  "team-management",
  "fraud-risk",
  "brand-customizer",
  "log-sale",
  "batch-sales",
  "cohort-analysis",
  "webhooks",
  "grant-access",
  "audit-logs",
  "analytics",
  "affiliate-applications",
] as const;
type AdvertiserTab = (typeof ADVERTISER_TABS)[number];

const AdvertiserContent: React.FC<AdvertiserProps> = ({ onBack }) => {
  const [activeTab, setActiveTab] = usePreference<AdvertiserTab>(
    "stormsale.advertiser.tab",
    "overview",
    (v) => ADVERTISER_TABS.includes(v as AdvertiserTab),
  );
  const [useCampaignWizard, setUseCampaignWizard] = useState(false);

  const tabs = [
    { id: "overview", label: "Dashboard Overview", icon: BarChart3, core: true },
    { id: "create-campaign", label: "Create Campaign", icon: Plus, core: true },
    { id: "my-campaigns", label: "My Campaigns", icon: Users, core: true },
    { id: "log-sale", label: "Log Encrypted Sale", icon: Shield, core: true },
    { id: "affiliate-applications", label: "Affiliate Applications", icon: ClipboardList },
    { id: "team-management", label: "Team & Permissions", icon: ShieldCheck },
    { id: "fraud-risk", label: "Fraud & Partner Risk (Demo)", icon: ShieldAlert },
    { id: "brand-customizer", label: "Storefront & Branding", icon: Palette },
    { id: "batch-sales", label: "Batch Sales (CSV/JSON)", icon: FileSpreadsheet },
    { id: "cohort-analysis", label: "Cohort & LTV Analysis", icon: Layers },
    { id: "webhooks", label: "Postback Webhooks", icon: Radio },
    { id: "grant-access", label: "Grant Audit Access", icon: Eye },
    { id: "audit-logs", label: "Audit Access Logs", icon: FileSearch },
    { id: "analytics", label: "Campaign Analytics", icon: BarChart3 },
  ];

  const renderContent = () => {
    switch (activeTab) {
      case "create-campaign":
        return (
          <div className="space-y-6">
            <div className="flex items-center justify-end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setUseCampaignWizard((v) => !v)}
                className="rounded-xl text-xs font-semibold"
              >
                {useCampaignWizard ? "Switch to Quick Form" : "Prefer Step-by-Step Wizard?"}
              </Button>
            </div>
            {useCampaignWizard ? (
              <CreateCampaignWizard onNavigateToMyCampaigns={() => setActiveTab("my-campaigns")} />
            ) : (
              <CreateCampaignForm />
            )}
          </div>
        );
      case "brand-customizer":
        return <BrandCustomizer />;
      case "team-management":
        return <OrganizationManagement />;
      case "fraud-risk":
        return <FraudRiskPartnerTable />;
      case "log-sale":
        return <LogSaleForm />;
      case "batch-sales":
        return <BatchSaleUploader />;
      case "cohort-analysis":
        return <CohortVisualizer />;
      case "webhooks":
        return <WebhookManager />;
      case "grant-access":
        return <GrantAccessForm />;
      case "audit-logs":
        return <AuditAccessPortal />;
      case "analytics":
        return <CampaignAnalytics />;
      case "overview":
        return <AdvertiserOverview onTabChange={(tab) => setActiveTab(tab as AdvertiserTab)} />;
      case "my-campaigns":
        return <MyCampaignsList />;
      case "affiliate-applications":
        return <AffiliateApplicationsQueue />;
      default:
        return <AdvertiserOverview onTabChange={(tab) => setActiveTab(tab as AdvertiserTab)} />;
    }
  };

  return (
    <div className="flex flex-col lg:flex-row min-h-screen bg-slate-50 dark:bg-zinc-950 font-sans selection:bg-indigo-500/30">
      <Sidebar
        activeTab={activeTab}
        onTabChange={(tab) => setActiveTab(tab as AdvertiserTab)}
        tabs={tabs}
        onBack={onBack}
        roleName="Advertiser Pro"
      />

      {/* Main Content Area */}
      <div className="flex-1 p-4 lg:p-8 lg:overflow-y-auto">
        <div className="max-w-6xl mx-auto">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.3 }}
            >
              <MaintenanceBanner />
              {renderContent()}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
};

export const Advertiser: React.FC<AdvertiserProps> = (props) => (
  <NotificationProvider>
    <OrganizationProvider>
      <FraudRiskProvider>
        <AdvertiserContent {...props} />
      </FraudRiskProvider>
    </OrganizationProvider>
  </NotificationProvider>
);

// Additional Components for Advertiser Dashboard
interface AdvertiserOverviewProps {
  onTabChange: (tab: string) => void;
}

const AdvertiserOverview: React.FC<AdvertiserOverviewProps> = ({ onTabChange }) => {
  // #717: live advertisers see disputes routed to them by /api/disputes.
  const web3 = useSafeWeb3();
  const liveAdvertiser =
    web3?.isConnected && web3.userAddress && web3.connectorType && web3.connectorType !== "mock"
      ? web3.userAddress
      : null;
  const [disputes, setDisputes] = useState<DisputeTicket[]>(() => getDisputes());
  const [showSystemHealth, setShowSystemHealth] = useState(false);

  const loadDisputes = () => {
    setDisputes(getDisputes());
  };

  useEffect(() => {
    const handleUpdate = () => loadDisputes();
    window.addEventListener("stormsale:disputes:updated", handleUpdate);
    window.addEventListener("storage", handleUpdate);
    return () => {
      window.removeEventListener("stormsale:disputes:updated", handleUpdate);
      window.removeEventListener("storage", handleUpdate);
    };
  }, []);

  const openDisputes = disputes.filter((d) => d.status === "OPEN");

  return (
    <div className="space-y-8 pb-12">
      <EmptyState role="advertiser" onAction={onTabChange} />
      {liveAdvertiser && <LiveDisputeQueue advertiser={liveAdvertiser} />}
      {/* Dispute Resolution & SLA Section (mock-connector sandbox) */}
      {!liveAdvertiser && disputes.length > 0 && (
        <div className="relative overflow-hidden bg-white/80 dark:bg-zinc-900/80 backdrop-blur-xl border border-slate-200 dark:border-zinc-800 rounded-3xl p-6 shadow-sm mb-8">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-amber-500/10 flex items-center justify-center text-amber-500 border border-amber-500/20">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-bold text-base text-zinc-900 dark:text-white">
                    Affiliate Dispute Mediation
                  </h3>
                  <span
                    data-testid="dispute-badge"
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase border ${
                      openDisputes.length > 0
                        ? "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20"
                        : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20"
                    }`}
                  >
                    {openDisputes.length > 0
                      ? `${openDisputes.length} Active Dispute`
                      : "All Disputes Resolved"}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Affiliate commission disputes requiring advertiser mediation and escrow release.
                </p>
              </div>
            </div>

            <div
              data-testid="dispute-sla-counter"
              className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 text-xs font-semibold text-zinc-700 dark:text-zinc-300"
            >
              <Clock className="w-4 h-4 text-amber-500" />
              <span>Resolution SLA: 48h active</span>
            </div>
          </div>

          <div className="space-y-3">
            {disputes.map((ticket) => (
              <div
                key={ticket.id}
                data-testid={`advertiser-dispute-${ticket.id}`}
                className="p-4 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-950/40 flex flex-col md:flex-row md:items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span
                      data-testid={`advertiser-dispute-status-${ticket.id}`}
                      data-testid-status="dispute-status"
                      className={`text-xs font-bold px-2 py-0.5 rounded-full uppercase border ${
                        ticket.status === "RESOLVED"
                          ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800"
                          : "bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 border-amber-200 dark:border-amber-800"
                      }`}
                    >
                      {ticket.status}
                    </span>
                    <span className="text-xs font-semibold text-zinc-900 dark:text-white">
                      {ticket.reason.replace(/_/g, " ")}
                    </span>
                    <span className="text-xs text-muted-foreground font-mono">{ticket.amount}</span>
                  </div>
                  <div className="text-xs font-mono text-zinc-600 dark:text-zinc-400 break-all">
                    Tx: {ticket.txHash}
                  </div>
                  <p className="text-xs text-zinc-700 dark:text-zinc-300">{ticket.description}</p>
                </div>

                <div className="shrink-0 flex items-center gap-3">
                  {ticket.status === "OPEN" ? (
                    <Button
                      data-testid="btn-accept-dispute"
                      onClick={() => {
                        acceptDisputeTicket(ticket.id);
                        loadDisputes();
                      }}
                      className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs px-4 py-2 rounded-xl shadow-sm transition-all"
                    >
                      Accept Dispute & Release Escrow
                    </Button>
                  ) : (
                    <span className="text-emerald-600 dark:text-emerald-400 text-xs font-bold flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      Escrow Released
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {/* Header - Command Center Style */}
      <div className="relative overflow-hidden bg-zinc-900 dark:bg-zinc-900 rounded-[2.5rem] p-8 md:p-12 border border-zinc-800 shadow-2xl mb-8">
        <div className="absolute top-0 left-0 w-full h-full opacity-30 pointer-events-none">
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[800px] h-[800px] bg-[radial-gradient(ellipse_at_center,_var(--tw-gradient-stops))] from-indigo-500/30 via-indigo-600/5 to-transparent blur-3xl rounded-full" />
        </div>

        <div className="relative z-10 flex flex-col lg:flex-row justify-between items-start lg:items-center gap-6">
          <div>
            <div className="flex items-center space-x-3 mb-4">
              <div className="px-3 py-1 bg-indigo-500/20 border border-indigo-500/30 rounded-full text-indigo-400 text-xs font-bold uppercase tracking-wider flex items-center">
                <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 mr-2 animate-pulse" />
                Network Synced
              </div>
            </div>
            <h1 className="text-3xl md:text-5xl font-black text-white tracking-tight mb-2">
              Advertiser Command Center
            </h1>
            <p className="text-zinc-400 font-medium text-lg max-w-xl">
              Create campaigns, track partner sales, and manage reward payouts.
            </p>
          </div>

          <Button
            onClick={() => onTabChange("create-campaign")}
            className="bg-indigo-600 hover:bg-indigo-500 text-white rounded-2xl px-8 h-14 text-lg font-bold shadow-lg shadow-indigo-500/25 transition-all transform hover:-translate-y-1"
          >
            <Plus className="w-5 h-5 mr-2" />
            New Campaign
          </Button>
        </div>
      </div>

      {/* Collapsible System & Reserve Health (hidden by default for cleaner end-user overview) */}
      <div className="mb-8">
        <button
          type="button"
          onClick={() => setShowSystemHealth((v) => !v)}
          className="text-xs font-semibold text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white underline underline-offset-4 mb-3"
        >
          {showSystemHealth ? "Hide system & reserve health" : "Show system & reserve health"}
        </button>

        {showSystemHealth && (
          <div className="space-y-6">
            <ContractTTLRestorer
              contractAddress={STELLAR_CONFIG.contractId}
              campaignName="Primary Campaign Escrow"
            />
            <EscrowBalanceMonitor
              contractAddress={STELLAR_CONFIG.contractId}
              pollingIntervalMs={5000}
            />

            <div className="relative overflow-hidden bg-white/80 dark:bg-zinc-900/80 backdrop-blur-xl border border-slate-200 dark:border-zinc-800 rounded-3xl p-6 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 bg-amber-500/10 rounded-2xl flex items-center justify-center border border-amber-500/20 text-amber-600 dark:text-amber-400">
                  <Coins className="w-6 h-6" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h4 className="font-bold text-base text-zinc-900 dark:text-white">
                      Escrow Auto-Refill Engine
                    </h4>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20 uppercase">
                      Active &bull; 15% Trigger
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5 max-w-xl">
                    Monitors campaign reserves and triggers alerts when balances fall below your
                    configured threshold.
                  </p>
                </div>
              </div>

              <Button
                onClick={() => onTabChange("my-campaigns")}
                variant="outline"
                className="rounded-xl border-indigo-500/30 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/20 text-xs font-semibold px-4 py-2"
              >
                Manage Thresholds
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Bento Grid Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
        {/* Main Performance Card */}
        <Card className="md:col-span-2 bg-white/80 dark:bg-zinc-900/80 backdrop-blur-xl border border-slate-200 dark:border-zinc-800 rounded-[2rem] overflow-hidden shadow-sm hover:shadow-lg transition-all">
          <CardContent className="p-8 h-full flex flex-col justify-between">
            <div className="flex justify-between items-start mb-12">
              <div>
                <p className="text-sm font-bold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">
                  Total Network ROI
                </p>
                <p className="text-5xl font-black text-zinc-900 dark:text-white">
                  $124,500<span className="text-2xl text-zinc-400">.00</span>
                </p>
              </div>
              <div className="w-12 h-12 bg-indigo-50 dark:bg-indigo-500/10 rounded-2xl flex items-center justify-center border border-indigo-100 dark:border-indigo-500/20">
                <TrendingUp className="w-6 h-6 text-indigo-600 dark:text-indigo-400" />
              </div>
            </div>

            {/* Mock Chart Area */}
            <div className="relative h-32 w-full flex items-end justify-between gap-2 mt-4">
              {/* Simple mock bar chart */}
              {[30, 45, 25, 60, 40, 75, 55, 90, 65, 80, 100, 85].map((height, i) => (
                <div
                  key={i}
                  className="w-full bg-indigo-100 dark:bg-indigo-900/30 rounded-t-sm relative group cursor-pointer transition-all hover:bg-indigo-500 dark:hover:bg-indigo-500"
                  style={{ height: `${height}%` }}
                ></div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Stacked Small Cards */}
        <div className="flex flex-col gap-6">
          <Card className="flex-1 bg-white/80 dark:bg-zinc-900/80 backdrop-blur-xl border border-slate-200 dark:border-zinc-800 rounded-[2rem] shadow-sm hover:shadow-lg transition-all group">
            <CardContent className="p-6 h-full flex flex-col justify-center">
              <div className="flex items-center space-x-4">
                <div className="w-12 h-12 bg-emerald-50 dark:bg-emerald-500/10 rounded-2xl flex items-center justify-center border border-emerald-100 dark:border-emerald-500/20 group-hover:scale-110 transition-transform">
                  <Megaphone className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
                </div>
                <div>
                  <p className="text-sm font-bold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">
                    Active Campaigns
                  </p>
                  <div className="flex items-baseline space-x-2">
                    <p className="text-3xl font-black text-zinc-900 dark:text-white">12</p>
                    <span className="text-xs font-bold text-emerald-500">+2 new</span>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="flex-1 bg-white/80 dark:bg-zinc-900/80 backdrop-blur-xl border border-slate-200 dark:border-zinc-800 rounded-[2rem] shadow-sm hover:shadow-lg transition-all group">
            <CardContent className="p-6 h-full flex flex-col justify-center">
              <div className="flex items-center space-x-4">
                <div className="w-12 h-12 bg-amber-50 dark:bg-amber-500/10 rounded-2xl flex items-center justify-center border border-amber-100 dark:border-amber-500/20 group-hover:scale-110 transition-transform">
                  <Users className="w-6 h-6 text-amber-600 dark:text-amber-400" />
                </div>
                <div>
                  <p className="text-sm font-bold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">
                    Active Affiliates
                  </p>
                  <div className="flex items-baseline space-x-2">
                    <p className="text-3xl font-black text-zinc-900 dark:text-white">89</p>
                    <span className="text-xs font-bold text-amber-500">Global</span>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Two Column Layout */}
      <div className="grid lg:grid-cols-2 gap-8">
        {/* On-Chain Event Ledger */}
        <Card className="border border-slate-200 dark:border-zinc-800 shadow-sm rounded-[2rem] bg-white/50 dark:bg-zinc-900/30 backdrop-blur-md">
          <CardHeader className="border-b border-slate-100 dark:border-zinc-800/50 p-6 md:p-8">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-xl font-bold text-zinc-900 dark:text-white">
                  Event Ledger
                </CardTitle>
                <CardDescription className="text-zinc-500 dark:text-zinc-400 mt-1">
                  Verified on-chain contract interactions
                </CardDescription>
              </div>
              <Shield className="w-6 h-6 text-indigo-500" />
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <div className="divide-y divide-slate-100 dark:divide-zinc-800/50">
              {[
                {
                  action: "Commission Escrowed",
                  hash: "8f2b...3a9c",
                  amount: "450 XLM",
                  status: "Settled",
                  statusColor:
                    "text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10",
                  time: "2 mins ago",
                },
                {
                  action: "Sale Logged (Encrypted)",
                  hash: "4b9c...1e2d",
                  amount: "1,200 XLM",
                  status: "Pending",
                  statusColor:
                    "text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10",
                  time: "15 mins ago",
                },
                {
                  action: "Contract Deployed",
                  hash: "9a1e...7f4b",
                  amount: "—",
                  status: "Confirmed",
                  statusColor:
                    "text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-500/10",
                  time: "3 hours ago",
                },
              ].map((activity, index) => (
                <div
                  key={index}
                  className="p-6 hover:bg-slate-50 dark:hover:bg-zinc-900/50 transition-colors group cursor-pointer"
                >
                  <div className="flex items-center justify-between mb-2">
                    <div className="font-bold text-zinc-900 dark:text-white flex items-center">
                      {activity.action}
                    </div>
                    <div className="font-mono font-bold text-zinc-900 dark:text-white">
                      {activity.amount}
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-xs font-medium">
                    <div className="flex items-center space-x-3 text-zinc-500 dark:text-zinc-400">
                      <span className="font-mono bg-slate-100 dark:bg-zinc-800 px-2 py-0.5 rounded-md text-[10px]">
                        Tx: {activity.hash}
                      </span>
                      <span>{activity.time}</span>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-md text-[10px] font-bold uppercase tracking-wider ${activity.statusColor}`}
                    >
                      {activity.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
            <div className="p-4 border-t border-slate-100 dark:border-zinc-800/50">
              <Button
                variant="ghost"
                className="w-full text-indigo-600 dark:text-indigo-400 font-bold hover:bg-slate-50 dark:hover:bg-zinc-900/50 rounded-xl h-12"
              >
                View Explorer <ArrowRight className="w-4 h-4 ml-2" />
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Quick Actions */}
        <Card className="border border-slate-200 dark:border-zinc-800 shadow-sm rounded-[2rem] bg-white/50 dark:bg-zinc-900/30 backdrop-blur-md">
          <CardHeader className="border-b border-slate-100 dark:border-zinc-800/50 p-6 md:p-8">
            <CardTitle className="text-xl font-bold text-zinc-900 dark:text-white">
              Quick Execution
            </CardTitle>
            <CardDescription className="text-zinc-500 dark:text-zinc-400 mt-1">
              Jump straight to smart contract deployments
            </CardDescription>
          </CardHeader>
          <CardContent className="p-6 md:p-8">
            <div className="grid grid-cols-2 gap-4">
              {[
                {
                  label: "Create Campaign",
                  icon: Plus,
                  action: "create-campaign",
                  hoverBg: "group-hover:bg-indigo-500/10",
                  hoverText: "group-hover:text-indigo-500",
                  hoverBorder: "hover:border-indigo-500/30",
                },
                {
                  label: "Log Sale",
                  icon: Shield,
                  action: "log-sale",
                  hoverBg: "group-hover:bg-emerald-500/10",
                  hoverText: "group-hover:text-emerald-500",
                  hoverBorder: "hover:border-emerald-500/30",
                },
                {
                  label: "Batch Sale Uploader",
                  icon: FileSpreadsheet,
                  action: "batch-sales",
                  hoverBg: "group-hover:bg-indigo-500/10",
                  hoverText: "group-hover:text-indigo-500",
                  hoverBorder: "hover:border-indigo-500/30",
                },
                {
                  label: "Webhooks",
                  icon: Radio,
                  action: "webhooks",
                  hoverBg: "group-hover:bg-indigo-500/10",
                  hoverText: "group-hover:text-indigo-500",
                  hoverBorder: "hover:border-indigo-500/30",
                },
                {
                  label: "View Analytics",
                  icon: BarChart3,
                  action: "analytics",
                  hoverBg: "group-hover:bg-sky-500/10",
                  hoverText: "group-hover:text-sky-500",
                  hoverBorder: "hover:border-sky-500/30",
                },
                {
                  label: "Grant Access",
                  icon: Eye,
                  action: "grant-access",
                  hoverBg: "group-hover:bg-amber-500/10",
                  hoverText: "group-hover:text-amber-500",
                  hoverBorder: "hover:border-amber-500/30",
                },
                {
                  label: "Team Permissions",
                  icon: Users,
                  action: "team-management",
                  hoverBg: "group-hover:bg-purple-500/10",
                  hoverText: "group-hover:text-purple-500",
                  hoverBorder: "hover:border-purple-500/30",
                },
              ].map((action, index) => {
                const IconComponent = action.icon;
                return (
                  <Button
                    key={index}
                    variant="outline"
                    className={`h-32 flex-col gap-4 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-slate-50 dark:hover:bg-zinc-800/80 ${action.hoverBorder} transition-all group shadow-sm hover:shadow-md`}
                    onClick={() => onTabChange(action.action)}
                  >
                    <div
                      className={`w-12 h-12 bg-slate-100 dark:bg-zinc-800 rounded-xl flex items-center justify-center transition-colors ${action.hoverBg}`}
                    >
                      <IconComponent
                        className={`w-6 h-6 text-zinc-500 transition-colors ${action.hoverText}`}
                      />
                    </div>
                    <span className="text-sm font-bold text-zinc-700 dark:text-zinc-300">
                      {action.label}
                    </span>
                  </Button>
                );
              })}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};
