import { useEffect, useRef, useState } from "react";
import { navigateTo } from "../../lib/appNavigation";
import {
  BriefcaseBusiness,
  Check,
  ChevronDown,
  ExternalLink,
  FileKey2,
  Fingerprint,
  FlaskConical,
  LayoutDashboard,
  Loader2,
  LogOut,
  Pencil,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserRound,
  Wallet,
} from "lucide-react";
import { useWeb3 } from "../../hooks/useWeb3";
import { PassphraseBackupModal } from "../auth/PassphraseBackupModal";
import { PasskeyVaultBackupModal } from "../auth/PasskeyVaultBackupModal";
import { SecuritySettingsModal } from "../auth/SecuritySettingsModal";
import {
  BACKUP_UPDATED_EVENT,
  isBackupVerified,
  loadPassphraseFromVault,
} from "../../lib/passphraseVault";
import {
  getConfiguredLiveNetworkName,
  getConfiguredLiveNetworkShortName,
  getLiveAccountExplorerUrl,
  getLiveNetworkLabel,
  isDemoSandboxConnector,
} from "../../lib/sandboxMode";

const ROLE_OPTIONS = [
  { value: "ADVERTISER", label: "Advertiser", page: "advertiser" },
  { value: "AFFILIATE", label: "Affiliate", page: "affiliate" },
  { value: "AUDITOR", label: "Auditor", page: "auditor" },
  { value: "ADMIN", label: "Admin", page: "admin" },
] as const;

interface UserMenuProps {
  onNavigate?: (page: string) => void;
  compact?: boolean;
}

export function UserMenu({ onNavigate, compact = false }: UserMenuProps) {
  const { userAddress } = useWeb3();
  if (!userAddress) return null;

  return (
    <WalletUserMenu
      key={userAddress}
      userAddress={userAddress}
      onNavigate={onNavigate ?? navigateTo}
      compact={compact}
    />
  );
}

function WalletUserMenu({
  userAddress,
  onNavigate,
  compact = false,
}: UserMenuProps & { userAddress: string }) {
  const {
    userRole,
    xlmBalance,
    connectorType,
    network,
    updateUserRole,
    disconnectWallet,
    isFundingTestnet,
    fundingError,
    requestFriendbotFunding,
    horizonAccountState,
    isRefreshingBalance,
    refreshBalances,
    connectWallet,
  } = useWeb3();
  const profileKey = userAddress ? `stormsale.profile.displayName.${userAddress}` : null;
  const [isOpen, setIsOpen] = useState(false);
  const [isEditingName, setIsEditingName] = useState(false);
  const [isUpdatingRole, setIsUpdatingRole] = useState(false);
  const [roleError, setRoleError] = useState<string | null>(null);
  const [isUpgrading, setIsUpgrading] = useState(false);
  const [upgradeError, setUpgradeError] = useState<string | null>(null);
  const [backupVerified, setBackupVerified] = useState(() => isBackupVerified(userAddress));
  const [backupPassphrase, setBackupPassphrase] = useState<string | null>(null);
  const [isSecurityOpen, setIsSecurityOpen] = useState(false);
  const [isVaultBackupOpen, setIsVaultBackupOpen] = useState(false);
  const [displayName, setDisplayName] = useState(() => {
    if (!profileKey) return "";
    try {
      return window.localStorage.getItem(profileKey) ?? "";
    } catch {
      return "";
    }
  });
  const [editingName, setEditingName] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const pendingRoleRef = useRef<string | null>(null);
  const roleUpdateResolverRef = useRef<((updated: boolean) => void) | null>(null);

  useEffect(() => {
    setBackupVerified(isBackupVerified(userAddress));
    const onBackupUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ stellarAddress?: string; verified?: boolean }>).detail;
      if (!detail?.stellarAddress || detail.stellarAddress === userAddress) {
        setBackupVerified(Boolean(detail?.verified ?? isBackupVerified(userAddress)));
      }
    };
    window.addEventListener(BACKUP_UPDATED_EVENT, onBackupUpdated);
    return () => window.removeEventListener(BACKUP_UPDATED_EVENT, onBackupUpdated);
  }, [userAddress]);

  useEffect(() => {
    if (pendingRoleRef.current !== userRole) return;
    pendingRoleRef.current = null;
    roleUpdateResolverRef.current?.(true);
    roleUpdateResolverRef.current = null;
  }, [userRole]);

  useEffect(() => {
    if (!isOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) {
        setIsOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [isOpen]);

  const role = ROLE_OPTIONS.find((option) => option.value === userRole);
  const shortAddress = `${userAddress.slice(0, 6)}...${userAddress.slice(-4)}`;
  const isLiveWallet = connectorType !== "demo" && connectorType !== "mock";
  const isUnfunded =
    isLiveWallet &&
    (horizonAccountState === "unfunded" ||
      (horizonAccountState == null &&
        typeof xlmBalance === "string" &&
        xlmBalance.includes("Unfunded")));
  const isHorizonOffline = isLiveWallet && horizonAccountState === "offline";
  const isSandbox = isDemoSandboxConnector(connectorType);
  const isLiveSession = Boolean(userAddress && connectorType && !isSandbox);
  const liveNetworkLabel = getLiveNetworkLabel(network);
  const upgradeTargetShortName = getConfiguredLiveNetworkShortName();
  const upgradeTargetFullName = getConfiguredLiveNetworkName();
  const stellarExpertUrl = isLiveSession ? getLiveAccountExplorerUrl(userAddress, network) : null;

  const handleUpgradeToLivePasskey = async () => {
    if (isUpgrading) return;
    setUpgradeError(null);
    setIsUpgrading(true);
    try {
      await connectWallet("passkey");
      setIsOpen(false);
    } catch (err) {
      setUpgradeError(
        err instanceof Error
          ? err.message
          : `Could not switch to a live ${upgradeTargetShortName} Passkey. Please try again.`,
      );
    } finally {
      setIsUpgrading(false);
    }
  };

  const isTestnet = typeof network === "string" && network.toUpperCase() === "TESTNET";
  const canUseFriendbot = isLiveWallet && isTestnet;

  const saveDisplayName = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextName = editingName.trim();
    setDisplayName(nextName);
    try {
      if (profileKey) {
        if (nextName) window.localStorage.setItem(profileKey, nextName);
        else window.localStorage.removeItem(profileKey);
      }
    } catch {
      // Keep the current name in memory when browser storage is unavailable.
    }
    setIsEditingName(false);
  };

  const switchRole = async (nextRole: (typeof ROLE_OPTIONS)[number]) => {
    setRoleError(null);
    if (nextRole.value !== userRole) {
      setIsUpdatingRole(true);
      try {
        const updated = await new Promise<boolean>((resolve) => {
          pendingRoleRef.current = nextRole.value;
          roleUpdateResolverRef.current = resolve;
          void updateUserRole(nextRole.value)
            .then(() => {
              window.setTimeout(() => {
                if (pendingRoleRef.current !== nextRole.value) return;
                pendingRoleRef.current = null;
                roleUpdateResolverRef.current = null;
                resolve(false);
              }, 500);
            })
            .catch(() => {
              if (pendingRoleRef.current !== nextRole.value) return;
              pendingRoleRef.current = null;
              roleUpdateResolverRef.current = null;
              resolve(false);
            });
        });
        if (!updated) {
          setRoleError("Your role could not be updated. Check your connection and try again.");
          return;
        }
      } catch {
        setRoleError("Your role could not be updated. Check your connection and try again.");
        return;
      } finally {
        setIsUpdatingRole(false);
      }
    }
    setIsOpen(false);
    onNavigate?.(nextRole.page);
  };

  const openBackupPrompt = async () => {
    const entry = await loadPassphraseFromVault(userAddress);
    if (entry?.passphrase) {
      setBackupPassphrase(entry.passphrase);
    }
  };

  return (
    <div className="relative flex items-center gap-2" ref={rootRef}>
      {isSandbox && (
        <span
          data-testid="user-menu-sandbox-badge"
          title="Demo Sandbox Mode — Simulated funds only, not on Stellar Testnet"
          className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-800 dark:border-amber-700/70 dark:bg-amber-950/60 dark:text-amber-300"
        >
          <FlaskConical className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Demo Sandbox</span>
        </span>
      )}
      {connectorType === "passkey" && !backupVerified && (
        <button
          type="button"
          data-testid="backup-reminder-pill"
          onClick={() => void openBackupPrompt()}
          className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300 dark:hover:bg-amber-900/60 transition-colors"
        >
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Back up your passphrase</span>
        </button>
      )}
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={isOpen}
        aria-haspopup="true"
        aria-label={`Account menu for ${displayName || shortAddress}`}
        onClick={() => setIsOpen((open) => !open)}
        className="inline-flex h-10 max-w-full items-center gap-2 rounded-xl border border-slate-200 bg-white px-2.5 text-left text-zinc-800 shadow-sm transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
      >
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
          <UserRound className="h-4 w-4" aria-hidden="true" />
        </span>
        {!compact && (
          <span className="min-w-0">
            <span className="block max-w-32 truncate text-xs font-semibold">
              {displayName || shortAddress}
            </span>
            <span className="block text-[10px] text-zinc-500 dark:text-zinc-400">
              {role?.label ?? "Choose a role"}
            </span>
          </span>
        )}
        <ChevronDown className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden="true" />
      </button>

      {isOpen && (
        <div
          className="absolute right-0 z-50 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 bg-white p-2 shadow-xl dark:border-zinc-700 dark:bg-zinc-900"
          aria-label="Account options"
        >
          <div className="border-b border-slate-100 px-3 py-2.5 dark:border-zinc-800">
            <p className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {displayName || "Account"}
            </p>
            <p className="mt-0.5 truncate font-mono text-xs text-zinc-500 dark:text-zinc-400">
              {shortAddress}
            </p>
            <p
              data-testid="user-xlm-balance"
              className="mt-1 text-xs text-zinc-500 dark:text-zinc-400"
            >
              {xlmBalance === "—"
                ? "Loading balance..."
                : `${isUnfunded ? "0.0000" : xlmBalance} XLM`}
            </p>

            {isSandbox && (
              <div className="mt-2.5 rounded-lg border border-amber-200 bg-amber-50/80 p-2.5 dark:border-amber-800/60 dark:bg-amber-950/40">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-800 dark:text-amber-300">
                  <FlaskConical className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Demo Sandbox</span>
                </div>
                <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300/90">
                  Simulated funds only. Switch to a live Passkey to transact on{" "}
                  {upgradeTargetFullName}.
                </p>
                <button
                  type="button"
                  data-testid="upgrade-to-live-passkey-btn"
                  onClick={() => void handleUpgradeToLivePasskey()}
                  disabled={isUpgrading}
                  className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-indigo-500 disabled:opacity-60"
                >
                  <Fingerprint className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {isUpgrading
                      ? "Upgrading to Passkey..."
                      : `Upgrade to Live ${upgradeTargetShortName} Passkey`}
                  </span>
                </button>
                {upgradeError && (
                  <p
                    role="alert"
                    className="mt-2 rounded-md bg-rose-50 px-2 py-1.5 text-[11px] text-rose-700 dark:bg-rose-950/50 dark:text-rose-300"
                  >
                    {upgradeError}
                  </p>
                )}
              </div>
            )}

            {isLiveSession && stellarExpertUrl && (
              <div
                data-testid="user-menu-live-network-badge"
                className="mt-2 flex flex-col gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 py-2 dark:border-emerald-800/60 dark:bg-emerald-950/30"
              >
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
                  <span>{liveNetworkLabel}</span>
                </div>
                <a
                  href={stellarExpertUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="stellar-expert-account-link"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                >
                  <span>View on Stellar Expert</span>
                  <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                </a>
              </div>
            )}

            {isUnfunded && !isFundingTestnet && !fundingError && (
              <div
                data-testid="usermenu-unfunded-callout"
                role="status"
                className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200"
              >
                <div className="flex items-start gap-1.5">
                  <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <div>
                    <p className="font-semibold">Account Not Activated</p>
                    <p className="mt-0.5">
                      Unfunded (0 XLM) on Horizon. Activate this account before transacting.
                    </p>
                  </div>
                </div>
                {canUseFriendbot && (
                  <button
                    type="button"
                    data-testid="usermenu-activate-friendbot"
                    disabled={isFundingTestnet}
                    onClick={() => {
                      triggerRef.current?.focus();
                      void requestFriendbotFunding();
                    }}
                    className="mt-2 inline-flex items-center gap-1 rounded-md bg-amber-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-amber-500 disabled:opacity-60"
                  >
                    Activate with Friendbot
                  </button>
                )}
              </div>
            )}
            {isHorizonOffline && (
              <div
                data-testid="usermenu-horizon-offline"
                role="alert"
                className="mt-2 rounded-lg border border-red-200 bg-red-50 px-2.5 py-2 text-[11px] text-red-800 dark:border-red-800/70 dark:bg-red-950/40 dark:text-red-300"
              >
                <div className="flex items-start gap-1.5">
                  <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <div>
                    <p className="font-semibold">Horizon balance unavailable</p>
                    <p className="mt-0.5">
                      Stellar Horizon could not be reached. Your XLM balance is unverified — not
                      confirmed as zero or unfunded.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  data-testid="usermenu-retry-balance-refresh"
                  disabled={Boolean(isRefreshingBalance)}
                  onClick={() => {
                    triggerRef.current?.focus();
                    void refreshBalances?.();
                  }}
                  className="mt-2 inline-flex items-center gap-1 rounded-md bg-red-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-red-500 disabled:opacity-60"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  {isRefreshingBalance ? "Refreshing..." : "Retry balance refresh"}
                </button>
              </div>
            )}
            {canUseFriendbot && (isFundingTestnet || fundingError) && (
              <div
                data-testid="usermenu-friendbot-status"
                role={fundingError ? "alert" : "status"}
                className={`mt-2 rounded-lg border px-2.5 py-2 text-[11px] ${
                  fundingError
                    ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300"
                    : "border-indigo-200 bg-indigo-50 text-indigo-800 dark:border-indigo-800/70 dark:bg-indigo-950/40 dark:text-indigo-300"
                }`}
              >
                {fundingError && !isFundingTestnet && (
                  <p className="font-semibold">Horizon / Friendbot unavailable</p>
                )}
                <div className="flex items-center gap-1.5">
                  {isFundingTestnet ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                  ) : (
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span>
                    {isFundingTestnet ? "Funding Testnet XLM via Friendbot..." : fundingError}
                  </span>
                </div>
                {fundingError && !isFundingTestnet && (
                  <button
                    type="button"
                    data-testid="usermenu-retry-friendbot"
                    onClick={() => {
                      triggerRef.current?.focus();
                      void requestFriendbotFunding();
                    }}
                    className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-amber-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-amber-500"
                  >
                    <RefreshCw className="h-3 w-3" aria-hidden="true" />
                    Retry Friendbot
                  </button>
                )}
              </div>
            )}
          </div>

          {isEditingName ? (
            <form onSubmit={saveDisplayName} className="space-y-2 p-2">
              <label htmlFor="profile-display-name" className="sr-only">
                Display name
              </label>
              <input
                id="profile-display-name"
                name="displayName"
                autoFocus
                maxLength={40}
                value={editingName}
                onChange={(event) => setEditingName(event.target.value)}
                placeholder="Display name"
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-base sm:text-sm text-zinc-900 outline-none focus:ring-2 focus:ring-indigo-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsEditingName(false)}
                  className="rounded-md px-2.5 py-1.5 text-xs text-zinc-600 hover:bg-slate-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-md bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                >
                  Save
                </button>
              </div>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => {
                setEditingName(displayName);
                setIsEditingName(true);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-zinc-700 hover:bg-slate-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <Pencil className="h-4 w-4" aria-hidden="true" />
              Edit local profile name
            </button>
          )}

          <div className="mt-1 border-t border-slate-100 pt-1 dark:border-zinc-800">
            <p className="px-3 py-1.5 text-[11px] font-semibold uppercase text-zinc-500">
              Switch role
            </p>
            {ROLE_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => void switchRole(option)}
                disabled={isUpdatingRole}
                className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm text-zinc-700 hover:bg-slate-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <span className="flex items-center gap-2">
                  <BriefcaseBusiness className="h-4 w-4" aria-hidden="true" />
                  {option.label}
                </span>
                {option.value === userRole && <Check className="h-4 w-4 text-emerald-600" />}
              </button>
            ))}
          </div>

          {roleError && (
            <p
              role="alert"
              className="mx-2 mt-1 rounded-md bg-rose-50 px-2.5 py-2 text-xs text-rose-700 dark:bg-rose-950/40 dark:text-rose-300"
            >
              {roleError}
            </p>
          )}

          <div className="mt-1 border-t border-slate-100 pt-1 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => {
                setIsOpen(false);
                onNavigate?.("dashboard");
              }}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-zinc-700 hover:bg-slate-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
              Role selection
            </button>
            {role && (
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  onNavigate?.(role.page);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-zinc-700 hover:bg-slate-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <BriefcaseBusiness className="h-4 w-4" aria-hidden="true" />
                {role.label} dashboard
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setIsOpen(false);
                onNavigate?.("funds");
              }}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-zinc-700 hover:bg-slate-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <Wallet className="h-4 w-4" aria-hidden="true" />
              Add money, cash out & swap
            </button>
            <button
              type="button"
              onClick={() => {
                setIsOpen(false);
                setIsSecurityOpen(true);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-zinc-700 hover:bg-slate-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              Security &amp; Recovery
            </button>
            <button
              type="button"
              data-testid="usermenu-vault-backup"
              onClick={() => {
                setIsOpen(false);
                setIsVaultBackupOpen(true);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-zinc-700 hover:bg-slate-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <FileKey2 className="h-4 w-4" aria-hidden="true" />
              Export / Restore Vault
            </button>
          </div>

          <div className="mt-1 border-t border-slate-100 pt-1 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => {
                setIsOpen(false);
                disconnectWallet();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/30"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              Disconnect wallet
            </button>
          </div>
        </div>
      )}

      {backupPassphrase && (
        <PassphraseBackupModal
          isOpen={true}
          passphrase={backupPassphrase}
          stellarAddress={userAddress}
          onVerified={() => {
            setBackupVerified(true);
            setBackupPassphrase(null);
          }}
          onRemindLater={() => setBackupPassphrase(null)}
          onClose={() => setBackupPassphrase(null)}
        />
      )}

      <SecuritySettingsModal
        isOpen={isSecurityOpen}
        onClose={() => setIsSecurityOpen(false)}
        stellarAddress={userAddress}
        onOpenBackupModal={(phrase) => setBackupPassphrase(phrase)}
      />

      <PasskeyVaultBackupModal
        isOpen={isVaultBackupOpen}
        initialMode="export"
        allowExport={true}
        onClose={() => setIsVaultBackupOpen(false)}
        onRestored={async (result) => {
          await connectWallet("passkey", result.primaryAddress);
          setIsVaultBackupOpen(false);
        }}
      />
    </div>
  );
}
