import { BalancePlate } from "../features/funds/BalancePlate";
import { Component, Suspense, lazy, useState, type ErrorInfo, type ReactNode } from "react";
import { AuditorOverview } from "../components/auditor/AuditorOverview";
import { Sidebar } from "../components/shared/Sidebar";
import { NotificationProvider } from "../context/NotificationContext";
import { usePreference } from "../hooks/usePreference";
import { AuditorTenancyProvider, useAuditorTenancy } from "../context/AuditorTenancyContext";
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
import { motion, AnimatePresence } from "framer-motion";

// Lazy-loaded Auditor panels (#748) so heavy charting, PDF (jsPDF / html2canvas),
// and archive (JSZip) libraries are split into on-demand async chunks.
export const VerifyAccess = lazy(() =>
  import("../components/auditor/VerifyAccess").then((m) => ({ default: m.VerifyAccess })),
);
export const AuditHistory = lazy(() =>
  import("../components/auditor/AuditHistory").then((m) => ({ default: m.AuditHistory })),
);
export const ComplianceReport = lazy(() =>
  import("../components/auditor/ComplianceReport").then((m) => ({ default: m.ComplianceReport })),
);
export const ComplianceChecklist = lazy(() =>
  import("../components/auditor/ComplianceChecklist").then((m) => ({
    default: m.ComplianceChecklist,
  })),
);
export const MerkleTreeVisualizer = lazy(() =>
  import("../components/auditor/MerkleTreeVisualizer").then((m) => ({
    default: m.MerkleTreeVisualizer,
  })),
);
export const Soc2EvidenceExport = lazy(() =>
  import("../components/auditor/Soc2EvidenceExport").then((m) => ({
    default: m.Soc2EvidenceExport,
  })),
);
export const NetworkRiskVisualizer = lazy(() =>
  import("../components/auditor/NetworkRiskVisualizer").then((m) => ({
    default: m.NetworkRiskVisualizer,
  })),
);
export const FraudScoreDashboard = lazy(() =>
  import("../components/auditor/FraudScoreDashboard").then((m) => ({
    default: m.FraudScoreDashboard,
  })),
);
export const PlatformVolumeWidget = lazy(
  () => import("../components/auditor/PlatformVolumeWidget"),
);
export const CryptoPlayground = lazy(() =>
  import("../components/auditor/CryptoPlayground").then((m) => ({ default: m.CryptoPlayground })),
);
export const ClearingComplianceLog = lazy(() =>
  import("../components/auditor/ClearingComplianceLog").then((m) => ({
    default: m.ClearingComplianceLog,
  })),
);
export const PrivacyVerification = lazy(() =>
  import("../components/auditor/PrivacyVerification").then((m) => ({
    default: m.PrivacyVerification,
  })),
);
export const SolvencyHUD = lazy(() =>
  import("../components/auditor/SolvencyHUD").then((m) => ({ default: m.SolvencyHUD })),
);

export function AuditorTabLoader() {
  return (
    <div
      role="status"
      aria-label="Loading auditor panel"
      className="flex flex-col items-center justify-center py-16 text-zinc-500 dark:text-zinc-400"
    >
      <div className="w-8 h-8 rounded-full border-2 border-indigo-500/20 border-t-indigo-500 animate-spin" />
      <p className="mt-3 text-xs font-medium">Loading auditor panel...</p>
    </div>
  );
}

interface AuditorTabErrorBoundaryProps {
  resetKey: string;
  children: ReactNode;
}

interface AuditorTabErrorBoundaryState {
  hasError: boolean;
  retryCount: number;
}

export class AuditorTabErrorBoundary extends Component<
  AuditorTabErrorBoundaryProps,
  AuditorTabErrorBoundaryState
> {
  state: AuditorTabErrorBoundaryState = { hasError: false, retryCount: 0 };

  static getDerivedStateFromError(): Partial<AuditorTabErrorBoundaryState> {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("[Auditor] Failed to load auditor panel:", error, info.componentStack);
  }

  componentDidUpdate(prevProps: AuditorTabErrorBoundaryProps): void {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }

  handleRetry = (): void => {
    this.setState((prev) => ({ hasError: false, retryCount: prev.retryCount + 1 }));
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-950/20 p-6 text-center space-y-3"
        >
          <p className="text-sm font-bold text-rose-700 dark:text-rose-300">
            Unable to load this auditor panel.
          </p>
          <p className="text-xs text-rose-600/90 dark:text-rose-400">
            A network or bundle error interrupted loading. You can retry or switch to another tab.
          </p>
          <button
            type="button"
            onClick={this.handleRetry}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold"
          >
            Retry panel
          </button>
        </div>
      );
    }

    return <div key={this.state.retryCount}>{this.props.children}</div>;
  }
}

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
  const { org, organizations, switchTenant, cachedKeyIds } = useAuditorTenancy();

  return (
    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-6 p-4 bg-white dark:bg-zinc-900/60 border border-slate-200 dark:border-zinc-800 rounded-2xl shadow-sm">
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex items-center gap-2 text-zinc-500 dark:text-zinc-400">
          <Building2 className="w-4 h-4" />
          <span className="text-xs font-bold uppercase tracking-wider">Organization scope</span>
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

  const [activeTab, setActiveTab] = usePreference<AuditorTab>(
    "stormsale.auditor.tab",
    "overview",
    (value) => AUDITOR_TABS.includes(value as AuditorTab),
  );

  const [merkleTargetSaleId, setMerkleTargetSaleId] = useState<string | undefined>(undefined);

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
        return <MerkleTreeVisualizer initialSaleId={merkleTargetSaleId} organizationId={org.id} />;

      case "verify":
        return <VerifyAccess />;

      case "history":
        return (
          <AuditHistory onTabChange={handleTabChange} onViewMerkleProof={handleViewMerkleProof} />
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
        return (
          <div className="space-y-6">
            <BalancePlate role="auditor" />
            <AuditorOverview onTabChange={handleTabChange} />
          </div>
        );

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

          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.3 }}
            >
              <AuditorTabErrorBoundary resetKey={activeTab}>
                <Suspense fallback={<AuditorTabLoader />}>{renderContent()}</Suspense>
              </AuditorTabErrorBoundary>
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
