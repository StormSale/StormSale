import { useState } from "react";
import { AuditorOverview } from "../components/auditor/AuditorOverview";
import { VerifyAccess } from "../components/auditor/VerifyAccess";
import { AuditHistory } from "../components/auditor/AuditHistory";
import { ComplianceReport } from "../components/auditor/ComplianceReport";
import { ComplianceChecklist } from "../components/auditor/ComplianceChecklist";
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
import { useSafeWeb3 } from "../hooks/useWeb3";
import { useOnChainRole } from "../hooks/useAdvertiserLive";
import { canAuditSales } from "../lib/advertiserLive";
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
  ShieldAlert,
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
  const { org } = useAuditorTenancy();
  const web3 = useSafeWeb3();
  const onChainRole = useOnChainRole(web3?.userAddress);
  const isAuthorizedAuditor =
    onChainRole.status === "ready" && canAuditSales(onChainRole.role);
  const showUnauthorizedBanner =
    Boolean(web3?.userAddress) &&
    onChainRole.status === "ready" &&
    !canAuditSales(onChainRole.role);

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
        <div className="max-w-6xl mx-auto">
          <TenantSelector />

          {showUnauthorizedBanner && (
            <div
              role="alert"
              data-testid="auditor-dashboard-role-banner"
              className="mb-6 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300 flex items-start gap-3"
            >
              <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" />
              <div className="text-xs space-y-1">
                <div className="font-bold">Auditor role required</div>
                <p>
                  This wallet&apos;s on-chain role is <strong>{onChainRole.role}</strong>. On-chain{" "}
                  <code>audit_sale</code> approvals require <strong>Auditor</strong> or{" "}
                  <strong>Admin</strong> role.
                </p>
              </div>
            </div>
          )}

          {isAuthorizedAuditor && (
            <div
              data-testid="auditor-dashboard-approve-bar"
              className="mb-6 p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2 text-xs text-emerald-800 dark:text-emerald-200">
                <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>
                  On-chain <strong>{onChainRole.role}</strong> verified — ready to approve Testnet
                  sales.
                </span>
              </div>
              <button
                type="button"
                onClick={() => handleTabChange("verify")}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors shrink-0"
              >
                Approve Sale On-Chain
              </button>
            </div>
          )}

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
  );
};

export const Auditor: React.FC<AuditorProps> = (props) => (
  <NotificationProvider>
    <AuditorTenancyProvider>
      <AuditorContent {...props} />
    </AuditorTenancyProvider>
  </NotificationProvider>
);
