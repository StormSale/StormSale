import { useState } from "react";
import { AuditorOverview } from "../components/auditor/AuditorOverview";
import { VerifyAccess } from "../components/auditor/VerifyAccess";
import { AuditHistory } from "../components/auditor/AuditHistory";
import { ComplianceReport } from "../components/auditor/ComplianceReport";
import { ComplianceChecklist } from "../components/auditor/ComplianceChecklist";
import { generateLiveAuditExportPackage, exportAuditPackageToCsv } from "../lib/auditLedger";
import { MerkleTreeVisualizer } from "../components/auditor/MerkleTreeVisualizer";
import { Soc2EvidenceExport } from "../components/auditor/Soc2EvidenceExport";
import { NetworkRiskVisualizer } from "../components/auditor/NetworkRiskVisualizer";
import { FraudScoreDashboard } from "../components/auditor/FraudScoreDashboard";
import PlatformVolumeWidget from "../components/auditor/PlatformVolumeWidget";
import { CryptoPlayground } from "../components/auditor/CryptoPlayground";
import { ClearingComplianceLog } from "../components/auditor/ClearingComplianceLog";
import { Sidebar } from "../components/shared/Sidebar";
import { NotificationProvider } from "../context/NotificationContext";
import { usePreference } from "../hooks/usePreference";
import {
  AuditorTenancyProvider,
  useAuditorTenancy,
} from "../context/AuditorTenancyContext";
import {
  BarChart3,
  Eye,
  ClipboardList,
  ClipboardCheck,
  FileCheck,
  GitFork,
  ShieldCheck,
  Network,
  Building2,
  KeyRound,
  Lock,
  Gauge,
  TrendingUp,
  Clock,
  FlaskConical,
} from "lucide-react";
import { PrivacyVerification } from "../components/auditor/PrivacyVerification";
import { SolvencyHUD } from "../components/auditor/SolvencyHUD";
import { motion, AnimatePresence } from "framer-motion";

interface AuditorProps {
  onBack: () => void;
}

const AUDITOR_TABS = [
  "overview",
  "solvency",
  "volume",
  "verify",
  "history",
  "checklist",
  "compliance",
  "network",
  "fraud",
  "soc2",
  "merkle",
  "privacy",
  "crypto",
  "clearing",
] as const;

type AuditorTab = (typeof AUDITOR_TABS)[number];

/**
 * Organization tenancy selector (Issue #189). Lives in the auditor navigation
 * so every tab below is visibly scoped to one read-only organization.
 */
const TenantSelector = () => {
  const { org, organizations, switchTenant, cachedKeyIds } =
    useAuditorTenancy();

  return (
    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-6 p-4 bg-white dark:bg-zinc-900/60 border border-slate-200 dark:border-zinc-800 rounded-2xl shadow-sm">
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex items-center gap-2 text-zinc-500 dark:text-zinc-400">
          <Building2 className="w-4 h-4" />
          <span className="text-xs font-bold uppercase tracking-wider">
            Organization scope
          </span>
        </div>

        {organizations.map((candidate) => {
          const isActive = candidate.id === org.id;

          return (
            <button
              key={candidate.id}
              type="button"
              onClick={() => switchTenant(candidate.id)}
              aria-pressed={isActive}
              className={`px-3 py-1.5 rounded-full text-xs font-bold transition-colors border ${
                isActive
                  ? "bg-indigo-600 border-indigo-600 text-white shadow-sm"
                  : "bg-slate-50 dark:bg-zinc-950/50 border-slate-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:border-indigo-300 dark:hover:border-indigo-500/40"
              }`}
            >
              {candidate.shortName}
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-50 dark:bg-amber-500/10 border border-amber-100 dark:border-amber-500/20 text-[11px] font-bold text-amber-700 dark:text-amber-400">
          <Eye className="w-3.5 h-3.5" />
          Read-only scope
        </span>

        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-100 dark:bg-zinc-800/80 border border-slate-200 dark:border-zinc-700 text-[11px] font-bold text-zinc-600 dark:text-zinc-300">
          {cachedKeyIds.length > 0 ? (
            <KeyRound className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
          ) : (
            <Lock className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
          )}
          {cachedKeyIds.length} session key
          {cachedKeyIds.length === 1 ? "" : "s"}
          {" · "}
          {org.name}
        </span>
      </div>
    </div>
  );
};

const AuditorContent: React.FC<AuditorProps> = ({ onBack }) => {
  const [isExportingAudit, setIsExportingAudit] = useState(false);
  const [latestAuditManifest, setLatestAuditManifest] = useState<string | null>(null);
  const { org } = useAuditorTenancy();

  const [activeTab, setActiveTab] = usePreference<AuditorTab>(
    "stormsale.auditor.tab",
    "overview",
    (value) => AUDITOR_TABS.includes(value as AuditorTab),
  );

  const [merkleTargetSaleId, setMerkleTargetSaleId] = useState<
    string | undefined
  >(undefined);

  const tabs = [
    { id: "overview", label: "Dashboard Overview", icon: BarChart3 },
    { id: "solvency", label: "Protocol Solvency & TVL", icon: ShieldCheck },
    { id: "volume", label: "Financial Volume", icon: TrendingUp },
    { id: "merkle", label: "Merkle Tree Proofs", icon: GitFork },
    { id: "verify", label: "Verify Access", icon: Eye },
    { id: "history", label: "Audit History", icon: ClipboardList },
    { id: "checklist", label: "Audit Checklist", icon: ClipboardCheck },
    { id: "compliance", label: "Compliance Report", icon: FileCheck },
    { id: "network", label: "Transaction Network", icon: Network },
    { id: "fraud", label: "Platform Health Score", icon: Gauge },
    { id: "soc2", label: "SOC 2 Evidence", icon: ShieldCheck },
    { id: "privacy", label: "Privacy", icon: ShieldCheck },
    { id: "crypto", label: "Crypto Playground", icon: FlaskConical },
    { id: "clearing", label: "Clearing SLA Log", icon: Clock },
  ];

  const handleTabChange = (tab: string) => {
    if (!AUDITOR_TABS.includes(tab as AuditorTab)) {
      return;
    }

    setMerkleTargetSaleId(undefined);
    setActiveTab(tab as AuditorTab);
  };

  const handleExportLiveAudit = async (format: "json" | "csv") => {
    setIsExportingAudit(true);
    try {
      const rawEvents = getAccessLogsForCampaign(org.id);
      const liveItems = rawEvents.map((ev, index) => ({
        txHash: ev.eventHash,
        ledger: 6200000 + ev.sequence,
        campaignId: 1000 + index,
        affiliate: ev.auditorPublicKey,
        commission: 25.0 + (index * 12.5),
      }));
      const pkg = await generateLiveAuditExportPackage(liveItems, "testnet");
      setLatestAuditManifest(pkg.manifestChecksum);

      const content = format === "csv" ? exportAuditPackageToCsv(pkg) : JSON.stringify(pkg, null, 2);
      const mime = format === "csv" ? "text/csv;charset=utf-8;" : "application/json;charset=utf-8;";
      const ext = format;

      const blob = new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute("download", `stormsale-audit-package-${org.id}-${Date.now()}.${ext}`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } finally {
      setIsExportingAudit(false);
    }
  };

  const handleViewMerkleProof = (saleId: string) => {
    setMerkleTargetSaleId(saleId);
    setActiveTab("merkle");
  };

  const renderContent = () => {
    switch (activeTab) {
      case "solvency":
        return <SolvencyHUD />;

      case "volume":
        return <PlatformVolumeWidget />;

      case "merkle":
        return (
          <MerkleTreeVisualizer
            initialSaleId={merkleTargetSaleId}
            organizationId={org.id}
          />
        );

      case "verify":
        return <VerifyAccess />;

      case "history":
        return (
          <AuditHistory
            onTabChange={handleTabChange}
            onViewMerkleProof={handleViewMerkleProof}
          />
        );

      case "checklist":
        return <ComplianceChecklist />;

      case "compliance":
        return <ComplianceReport />;

      case "network":
        return <NetworkRiskVisualizer />;

      case "fraud":
        return <FraudScoreDashboard />;

      case "soc2":
        return <Soc2EvidenceExport />;

      case "overview":
        return <AuditorOverview onTabChange={handleTabChange} />;
      case "privacy":
        return <PrivacyVerification />;

      case "crypto":
        return <CryptoPlayground />;

      case "clearing":
        return <ClearingComplianceLog />;

      default:
        return <AuditorOverview onTabChange={handleTabChange} />;
    }
  };

  return (
    <div className="flex flex-col lg:flex-row min-h-screen bg-slate-50 dark:bg-zinc-950 font-sans selection:bg-indigo-500/30">
      <Sidebar
        activeTab={activeTab}
        onTabChange={handleTabChange}
        tabs={tabs}
        onBack={onBack}
        roleName="Auditor Enterprise"
      />

      <div className="flex-1 p-4 lg:p-8 lg:overflow-y-auto">
        <div className="max-w-6xl mx-auto mb-4 flex items-center justify-between gap-4 flex-wrap bg-white dark:bg-zinc-900/60 p-4 border border-slate-200 dark:border-zinc-800 rounded-2xl shadow-sm">
          <div>
            <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              Live On-Chain Audit Export
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              Export verifiable payout & sale records with Stellar ledger hashes, Stellar Expert URLs, and SHA-256 manifests.
              {latestAuditManifest && (
                <span className="ml-2 font-mono text-[11px] text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-500/10 px-2 py-0.5 rounded">
                  Manifest: {latestAuditManifest.slice(0, 12)}...
                </span>
              )}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleExportLiveAudit("json")}
              disabled={isExportingAudit}
              className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-semibold shadow-sm transition-all disabled:opacity-50 flex items-center gap-1.5"
            >
              Export JSON Package
            </button>
            <button
              type="button"
              onClick={() => handleExportLiveAudit("csv")}
              disabled={isExportingAudit}
              className="px-3 py-1.5 bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 rounded-xl text-xs font-semibold border border-slate-200 dark:border-zinc-700 transition-all disabled:opacity-50"
            >
              Export CSV Report
            </button>
          </div>
        </div>

        <div className="max-w-6xl mx-auto">
        <div className="max-w-6xl mx-auto">
          <TenantSelector />

          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.3 }}
            >
              {renderContent()}
            </motion.div>
          </AnimatePresence>
        </div>
        </div>
      </div>
    </div>
  );
};

export const Auditor: React.FC<AuditorProps> = (props) => (
  <NotificationProvider>
    <AuditorTenancyProvider>
      <AuditorContent {...props} />
    </AuditorTenancyProvider>
  </NotificationProvider>
);
