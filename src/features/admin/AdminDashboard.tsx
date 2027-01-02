import { BalancePlate } from "../funds/BalancePlate";
import React, { useState } from "react";
import {
  Activity,
  ArrowLeft,
  BadgeCheck,
  CreditCard,
  Fingerprint,
  Flag,
  History,
  KeyRound,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldCheck,
  UserCog,
  Users,
  Webhook,
} from "lucide-react";
import { Button } from "../../components/ui/button";
import { useWeb3 } from "../../hooks/useWeb3";
import { Address, Notice } from "./components/AdminUi";
import { useAdminAccess } from "./hooks/useAdminAccess";
import { AuditLogSection } from "./sections/AuditLogSection";
import { ModerationSection } from "./sections/ModerationSection";
import { OperationsSection } from "./sections/OperationsSection";
import { OverviewSection } from "./sections/OverviewSection";
import { OwnershipSection } from "./sections/OwnershipSection";
import { PaymentsSection } from "./sections/PaymentsSection";
import { ProtocolSection } from "./sections/ProtocolSection";
import { RolesSection } from "./sections/RolesSection";
import { SalesSection } from "./sections/SalesSection";
import { UsersSection } from "./sections/UsersSection";
import type { AdminSectionProps } from "./sections/types";

type SectionId =
  | "overview"
  | "protocol"
  | "roles"
  | "sales"
  | "users"
  | "moderation"
  | "operations"
  | "payments"
  | "audit"
  | "ownership";

const NAV: Array<{
  group: string;
  items: Array<{
    id: SectionId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    component: React.FC<AdminSectionProps>;
  }>;
}> = [
  {
    group: "",
    items: [{ id: "overview", label: "Overview", icon: Activity, component: OverviewSection }],
  },
  {
    group: "Contract",
    items: [
      { id: "protocol", label: "Emergency pause", icon: ShieldAlert, component: ProtocolSection },
      { id: "roles", label: "Roles", icon: UserCog, component: RolesSection },
      { id: "sales", label: "Sale approvals", icon: BadgeCheck, component: SalesSection },
    ],
  },
  {
    group: "Platform",
    items: [
      { id: "users", label: "Users", icon: Users, component: UsersSection },
      { id: "moderation", label: "Fraud flags", icon: Flag, component: ModerationSection },
      { id: "operations", label: "Webhooks", icon: Webhook, component: OperationsSection },
      { id: "payments", label: "Payments", icon: CreditCard, component: PaymentsSection },
    ],
  },
  {
    group: "Governance",
    items: [
      { id: "audit", label: "Audit log", icon: History, component: AuditLogSection },
      { id: "ownership", label: "Ownership", icon: KeyRound, component: OwnershipSection },
    ],
  },
];

interface AdminDashboardProps {
  onBack?: () => void;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({ onBack }) => {
  const { userAddress, connectorType, isContractPaused } = useWeb3();
  const access = useAdminAccess(userAddress, connectorType);
  const [active, setActive] = useState<SectionId>("overview");

  if (access.status !== "admin" || !userAddress) {
    return <AccessScreen access={access} userAddress={userAddress} onBack={onBack} />;
  }

  const signer = connectorType === "passphrase" ? "passphrase" : (connectorType ?? "passkey");
  const current = NAV.flatMap((g) => g.items).find((i) => i.id === active)!;
  const Section = current.component;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100">
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-zinc-800 bg-white/90 dark:bg-zinc-900/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            {onBack && (
              <Button variant="ghost" size="sm" onClick={onBack}>
                <ArrowLeft className="mr-1.5 h-4 w-4" /> Dashboard
              </Button>
            )}
            <div className="flex items-center gap-2">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white">
                <ShieldCheck className="h-5 w-5" />
              </span>
              <div>
                <h1 className="text-base font-black tracking-tight">Platform Admin</h1>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Protocol controls and platform operations
                </p>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span
              className={`rounded-full px-2.5 py-1 font-semibold ${
                isContractPaused
                  ? "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                  : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
              }`}
            >
              {isContractPaused ? "Contract paused" : "Contract live"}
            </span>
            <span className="rounded-full border border-slate-200 dark:border-zinc-700 px-2.5 py-1">
              <Address value={userAddress} />
            </span>
            {access.backend.session ? (
              <span className="hidden rounded-full bg-indigo-50 px-2.5 py-1 font-semibold text-indigo-700 sm:inline dark:bg-indigo-950/50 dark:text-indigo-300">
                Passkey verified
              </span>
            ) : (
              access.backend.configured && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void access.backend.signIn()}
                  disabled={access.backend.isSigningIn}
                >
                  <Fingerprint className="mr-1.5 h-3.5 w-3.5" /> Verify
                </Button>
              )
            )}
          </div>
        </div>
      </header>

      {isContractPaused && (
        <div
          role="alert"
          className="border-b border-rose-200 dark:border-rose-900 bg-rose-600 px-4 py-2 text-center text-sm font-semibold text-white"
        >
          The contract is paused. Campaigns, sales, audits and payouts are halted until an admin
          resumes it.
        </div>
      )}

      <div className="mx-auto grid max-w-7xl gap-6 px-4 py-6 lg:grid-cols-[220px_1fr]">
        <nav aria-label="Admin sections" className="lg:sticky lg:top-20 lg:self-start">
          <div className="flex gap-1 overflow-x-auto pb-2 lg:flex-col lg:overflow-visible lg:pb-0">
            {NAV.map((group) => (
              <React.Fragment key={group.group || "root"}>
                {group.group && (
                  <div className="hidden px-3 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 lg:block">
                    {group.group}
                  </div>
                )}
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const selected = item.id === active;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActive(item.id)}
                      aria-current={selected ? "page" : undefined}
                      className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                        selected
                          ? "bg-indigo-600 text-white"
                          : "text-zinc-600 hover:bg-slate-200/70 dark:text-zinc-300 dark:hover:bg-zinc-800"
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                      {item.label}
                    </button>
                  );
                })}
              </React.Fragment>
            ))}
          </div>
        </nav>

        <main className="min-w-0 space-y-6">
          {active === "overview" && <BalancePlate role="admin" />}
          <Section access={access} userAddress={userAddress} signer={signer} />
        </main>
      </div>
    </div>
  );
};

function AccessScreen({
  access,
  userAddress,
  onBack,
}: {
  access: ReturnType<typeof useAdminAccess>;
  userAddress: string | null;
  onBack?: () => void;
}) {
  const checking = access.status === "checking";
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-zinc-950 p-4">
      <div className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 text-center shadow-xl">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 text-zinc-500 dark:bg-zinc-800">
          {checking ? <Loader2 className="h-7 w-7 animate-spin" /> : <Lock className="h-7 w-7" />}
        </div>
        <h2 className="text-xl font-black tracking-tight text-zinc-900 dark:text-white">
          {access.status === "disconnected"
            ? "Sign in to continue"
            : checking
              ? "Checking admin access…"
              : "Admin access required"}
        </h2>
        {access.status === "denied" && (
          <>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              <Address value={userAddress} /> is not a platform admin. Admin access comes from the
              contract's <strong>Admin</strong> role or from the backend's admin list. It can't be
              self-assigned.
            </p>
            {access.onChainRole && (
              <p className="text-xs text-zinc-500">
                Contract role: <strong>{access.onChainRole}</strong>
              </p>
            )}
            {access.roleError && <Notice tone="warn">{access.roleError}</Notice>}
          </>
        )}
        {access.status === "disconnected" && (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            Sign in with the passkey of an admin account.
          </p>
        )}
        <div className="flex flex-col gap-2 pt-2">
          {access.status === "denied" && access.backend.configured && !access.backend.session && (
            <Button
              onClick={() => void access.backend.signIn()}
              disabled={access.backend.isSigningIn}
            >
              <Fingerprint className="mr-2 h-4 w-4" />
              {access.backend.isSigningIn ? "Waiting for passkey…" : "Verify with passkey"}
            </Button>
          )}
          {access.status === "denied" && (
            <Button variant="outline" onClick={() => void access.refreshRole()}>
              Re-check contract role
            </Button>
          )}
          {access.backend.error && <Notice tone="error">{access.backend.error}</Notice>}
          {onBack && (
            <Button variant="ghost" onClick={onBack}>
              <ArrowLeft className="mr-2 h-4 w-4" /> Return to dashboard
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
