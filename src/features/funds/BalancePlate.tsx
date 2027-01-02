import { useState, type MouseEvent } from "react";
import {
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
} from "framer-motion";
import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  ArrowUpRight,
  Check,
  Copy,
  Eye,
  EyeOff,
  Nfc,
  RefreshCw,
} from "lucide-react";
import { useSafeWeb3 } from "../../hooks/useWeb3";
import { STELLAR_CONFIG } from "../../config/stellar";
import { navigateTo } from "../../lib/appNavigation";
import { cn } from "../../lib/utils";
import { plateTheme, requestFundsTab, type FundsTab, type PlateTheme } from "./plateTheme";
import { SendDialog } from "./SendDialog";
import { copyToClipboard } from "../../components/ui/copy-button";

const ASSET_ORDER = ["USDC", "EURC"] as const;

/** Shown while the real balance is unknown (the provider's loading marker, or none). */
export const BALANCE_PENDING = "—";

function formatAmount(value: string | undefined, digits = 2): string {
  if (value === undefined || value.trim() === "") return BALANCE_PENDING;
  const n = Number(value);
  // Non-numeric values (e.g. the provider's "—" while loading) are not zero.
  if (!Number.isFinite(n)) return BALANCE_PENDING;
  return n.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

/** G ABCD •••• •••• WXYZ, grouped like a card number. */
function plateNumber(address: string): string {
  return `${address.slice(0, 4)} •••• ${address.slice(-4)}`;
}

interface CardPlateProps {
  address: string;
  xlm: string | undefined;
  assets: Partial<Record<string, string>>;
  theme: PlateTheme;
  hidden: boolean;
  network: string;
}

/** The visual card plate: balances on a role-coloured, tilting card. */
export function CardPlate({ address, xlm, assets, theme, hidden, network }: CardPlateProps) {
  const reduceMotion = useReducedMotion();
  const mx = useMotionValue(0.5);
  const my = useMotionValue(0.5);
  const rotateX = useSpring(useTransform(my, [0, 1], [8, -8]), { stiffness: 180, damping: 18 });
  const rotateY = useSpring(useTransform(mx, [0, 1], [-10, 10]), { stiffness: 180, damping: 18 });
  const shineX = useTransform(mx, [0, 1], ["0%", "100%"]);
  const shineY = useTransform(my, [0, 1], ["0%", "100%"]);
  const shine = useMotionTemplate`radial-gradient(circle at ${shineX} ${shineY}, rgba(255,255,255,0.28), transparent 45%)`;

  const onMove = (e: MouseEvent<HTMLDivElement>) => {
    if (reduceMotion) return;
    const r = e.currentTarget.getBoundingClientRect();
    mx.set((e.clientX - r.left) / r.width);
    my.set((e.clientY - r.top) / r.height);
  };
  const onLeave = () => {
    mx.set(0.5);
    my.set(0.5);
  };

  const mask = (v: string) => (hidden ? "••••" : v);

  return (
    <div className="[perspective:1200px]" onMouseMove={onMove} onMouseLeave={onLeave}>
      <motion.div
        data-testid="balance-plate"
        style={reduceMotion ? undefined : { rotateX, rotateY, transformStyle: "preserve-3d" }}
        className={cn(
          "@container relative isolate aspect-[1.586/1] w-full overflow-hidden rounded-[1.75rem] p-5 text-white shadow-2xl shadow-black/25 ring-1 ring-white/15 sm:p-6",
          theme.plate,
        )}
      >
        {/* Depth: glow blobs, fine grid, moving sheen */}
        <div
          className={cn(
            "pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full blur-3xl",
            theme.glowA,
          )}
        />
        <div
          className={cn(
            "pointer-events-none absolute -bottom-24 -left-10 h-56 w-56 rounded-full blur-3xl",
            theme.glowB,
          )}
        />
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.12]"
          style={{
            backgroundImage:
              "linear-gradient(rgba(255,255,255,.6) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.6) 1px, transparent 1px)",
            backgroundSize: "22px 22px",
            maskImage: "radial-gradient(ellipse at top right, black 10%, transparent 70%)",
          }}
        />
        {!reduceMotion && (
          <motion.div
            className="pointer-events-none absolute inset-0"
            style={{ background: shine }}
          />
        )}

        <div className="relative flex h-full flex-col justify-between">
          <div className="flex items-start justify-between">
            <div className="min-w-0">
              <p className="truncate text-[10px] font-semibold uppercase tracking-[0.18em] text-white/70 @xs:text-[11px]">
                StormSale · {theme.label}
              </p>
              <p className="mt-1 text-xs font-medium text-white/60">Available balance</p>
            </div>
            <span className="shrink-0 rounded-full bg-white/15 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider backdrop-blur">
              {network}
            </span>
          </div>

          <div className="flex items-end gap-2" aria-live="polite">
            <span className="text-2xl font-black tracking-tight tabular-nums @xs:text-3xl @sm:text-4xl">
              {mask(formatAmount(xlm))}
            </span>
            <span className="pb-1 text-sm font-bold text-white/75">XLM</span>
          </div>

          <div className="flex items-center gap-2">
            {ASSET_ORDER.map((code) => (
              <span
                key={code}
                className="rounded-lg bg-black/15 px-2.5 py-1 text-xs font-semibold tabular-nums ring-1 ring-white/10 backdrop-blur"
              >
                {mask(formatAmount(assets[code]))} <span className="text-white/60">{code}</span>
              </span>
            ))}
          </div>

          <div className="flex items-end justify-between">
            <div className="flex items-center gap-3">
              {/* EMV chip */}
              <div className="relative h-8 w-11 overflow-hidden rounded-md bg-gradient-to-br from-amber-200 via-yellow-300 to-amber-500 shadow-inner">
                <div className="absolute inset-x-0 top-1/2 h-px bg-amber-700/40" />
                <div className="absolute inset-y-0 left-1/3 w-px bg-amber-700/40" />
                <div className="absolute inset-y-0 right-1/3 w-px bg-amber-700/40" />
              </div>
              <Nfc className="h-5 w-5 text-white/70" aria-hidden="true" />
            </div>
            <p
              className="whitespace-nowrap font-mono text-xs tracking-widest text-white/85 @xs:text-sm"
              title={address}
              aria-label={`Account ${address}`}
            >
              {plateNumber(address)}
            </p>
          </div>
        </div>
      </motion.div>
    </div>
  );
}

interface BalancePlateProps {
  /** Role whose colours the plate takes; defaults to the signed-in role. */
  role?: string;
  className?: string;
  /** Hide the quick-action tiles (the Funds page has its own tabs). */
  compact?: boolean;
}

/**
 * Role dashboard wallet card: a coloured card plate with the account's
 * balances, and Add money / Send / Cash out / Swap actions.
 */
export function BalancePlate({ role, className, compact = false }: BalancePlateProps) {
  const web3 = useSafeWeb3();
  const [hidden, setHidden] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");

  if (!web3?.isConnected || !web3.userAddress) return null;
  const { userAddress, refreshBalances, isRefreshingBalance } = web3;
  const xlmBalance = web3.xlmBalance;
  const assetBalances: Partial<Record<string, string>> = web3.assetBalances ?? {};
  const theme = plateTheme(role ?? web3.userRole);
  const network = STELLAR_CONFIG.network === "PUBLIC" ? "Mainnet" : "Testnet";

  const openFunds = (tab: FundsTab) => {
    requestFundsTab(tab);
    navigateTo("funds");
  };

  const copyAddress = async () => {
    // Falls back to execCommand when the Clipboard API is missing or blocked.
    const ok = await copyToClipboard(userAddress);
    setCopyState(ok ? "copied" : "failed");
    if (ok) setTimeout(() => setCopyState("idle"), 1500);
  };

  const actions = [
    {
      id: "send",
      label: "Send",
      hint: "To any Stellar account",
      icon: ArrowUpRight,
      onClick: () => setSendOpen(true),
    },
    {
      id: "cashout",
      label: "Cash out",
      hint: "To your bank",
      icon: ArrowUpFromLine,
      onClick: () => openFunds("cashout"),
    },
    {
      id: "swap",
      label: "Swap",
      hint: "XLM · USDC · EURC",
      icon: ArrowLeftRight,
      onClick: () => openFunds("swap"),
    },
  ];

  return (
    <section
      aria-label="Your balance"
      data-testid="balance-plate-section"
      className={cn(
        "grid gap-5 rounded-[2rem] border border-slate-200/80 bg-white/70 p-4 shadow-sm backdrop-blur-xl dark:border-zinc-800 dark:bg-zinc-900/60 sm:p-5",
        compact ? "" : "lg:grid-cols-[minmax(0,25rem)_1fr] lg:items-center",
        className,
      )}
    >
      <motion.div
        initial={{ opacity: 0, y: 12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        className="mx-auto w-full max-w-[25rem]"
      >
        <CardPlate
          address={userAddress}
          xlm={xlmBalance}
          assets={assetBalances}
          theme={theme}
          hidden={hidden}
          network={network}
        />
      </motion.div>

      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-zinc-900 dark:text-white">Your money</h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Top up by card or bank, send to anyone, or cash out.
            </p>
          </div>
          <div className="flex items-center gap-1">
            <IconButton
              label={hidden ? "Show balances" : "Hide balances"}
              onClick={() => setHidden((h) => !h)}
            >
              {hidden ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
            </IconButton>
            <IconButton
              label={copyState === "copied" ? "Address copied" : "Copy address"}
              onClick={() => void copyAddress()}
            >
              {copyState === "copied" ? (
                <Check className="h-4 w-4" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
            </IconButton>
            <IconButton label="Refresh balances" onClick={() => void refreshBalances?.()}>
              <RefreshCw className={cn("h-4 w-4", isRefreshingBalance && "animate-spin")} />
            </IconButton>
          </div>
        </div>

        {copyState === "failed" && (
          <div
            role="alert"
            data-testid="plate-copy-failed"
            className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
          >
            <p className="font-semibold">
              Couldn't copy automatically. Select and copy your address:
            </p>
            <input
              readOnly
              value={userAddress}
              aria-label="Your account address"
              onFocus={(e) => e.currentTarget.select()}
              className="mt-2 w-full rounded-lg border border-amber-200 bg-white px-2 py-1.5 font-mono text-[11px] text-zinc-900 dark:border-amber-900 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </div>
        )}

        <motion.button
          type="button"
          whileHover={{ y: -2 }}
          whileTap={{ scale: 0.98 }}
          onClick={() => openFunds("add")}
          data-testid="plate-add-money"
          className={cn(
            "group flex h-14 w-full items-center justify-between rounded-2xl px-5 text-left font-bold text-white shadow-lg transition-colors",
            theme.primary,
          )}
        >
          <span className="flex items-center gap-3">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/20">
              <ArrowDownToLine className="h-4 w-4" />
            </span>
            Add money
          </span>
          <span className="text-xs font-semibold text-white/75 transition-transform group-hover:translate-x-0.5">
            Card · Bank →
          </span>
        </motion.button>

        {!compact && (
          <div className="grid grid-cols-3 gap-2.5">
            {actions.map(({ id, label, hint, icon: Icon, onClick }) => (
              <motion.button
                key={id}
                type="button"
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.97 }}
                onClick={onClick}
                data-testid={`plate-${id}`}
                className={cn(
                  "flex flex-col items-start gap-2 rounded-2xl border border-slate-200 bg-white p-3 text-left transition-colors dark:border-zinc-800 dark:bg-zinc-950/60",
                  theme.tile,
                )}
              >
                <span
                  className={cn(
                    "flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 dark:bg-zinc-800",
                    theme.accent,
                  )}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <span>
                  <span className="block text-sm font-bold text-zinc-900 dark:text-white">
                    {label}
                  </span>
                  <span className="hidden text-[11px] text-zinc-500 sm:block">{hint}</span>
                </span>
              </motion.button>
            ))}
          </div>
        )}
        {compact && (
          <button
            type="button"
            onClick={() => setSendOpen(true)}
            data-testid="plate-send"
            className={cn(
              "flex h-12 items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white text-sm font-bold text-zinc-900 transition-colors dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-white",
              theme.tile,
            )}
          >
            <ArrowUpRight className={cn("h-4 w-4", theme.accent)} /> Send
          </button>
        )}
      </div>

      {sendOpen && (
        <SendDialog
          open={sendOpen}
          onOpenChange={setSendOpen}
          theme={theme}
          onSent={() => void refreshBalances?.()}
        />
      )}
    </section>
  );
}

function IconButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="flex h-9 w-9 items-center justify-center rounded-xl text-zinc-500 transition-colors hover:bg-slate-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-white"
    >
      {children}
    </button>
  );
}
