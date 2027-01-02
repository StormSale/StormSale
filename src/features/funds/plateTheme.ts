export type PlateRole = "advertiser" | "affiliate" | "auditor" | "admin" | "default";

export interface PlateTheme {
  /** Card-plate surface. */
  plate: string;
  /** Soft glow blobs on the plate. */
  glowA: string;
  glowB: string;
  /** Primary action (Add money). */
  primary: string;
  /** Accent text/ring for the action tiles. */
  accent: string;
  tile: string;
  label: string;
}

const THEMES: Record<PlateRole, PlateTheme> = {
  advertiser: {
    plate: "bg-gradient-to-br from-indigo-600 via-violet-600 to-fuchsia-600",
    glowA: "bg-fuchsia-400/50",
    glowB: "bg-indigo-300/40",
    primary:
      "bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 shadow-indigo-500/30",
    accent: "text-indigo-600 dark:text-indigo-400",
    tile: "hover:border-indigo-300 hover:bg-indigo-50/60 dark:hover:border-indigo-700 dark:hover:bg-indigo-950/40",
    label: "Advertiser",
  },
  affiliate: {
    plate: "bg-gradient-to-br from-emerald-500 via-teal-600 to-cyan-700",
    glowA: "bg-lime-300/40",
    glowB: "bg-cyan-300/40",
    primary:
      "bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 shadow-emerald-500/30",
    accent: "text-emerald-600 dark:text-emerald-400",
    tile: "hover:border-emerald-300 hover:bg-emerald-50/60 dark:hover:border-emerald-700 dark:hover:bg-emerald-950/40",
    label: "Affiliate",
  },
  auditor: {
    plate: "bg-gradient-to-br from-slate-600 via-zinc-800 to-slate-950",
    glowA: "bg-sky-300/25",
    glowB: "bg-slate-200/20",
    primary:
      "bg-gradient-to-r from-slate-700 to-zinc-800 hover:from-slate-600 hover:to-zinc-700 shadow-slate-500/30",
    accent: "text-slate-700 dark:text-slate-300",
    tile: "hover:border-slate-300 hover:bg-slate-100/70 dark:hover:border-slate-600 dark:hover:bg-slate-900/60",
    label: "Auditor",
  },
  admin: {
    plate: "bg-gradient-to-br from-rose-600 via-red-600 to-orange-500",
    glowA: "bg-amber-300/40",
    glowB: "bg-rose-300/40",
    primary:
      "bg-gradient-to-r from-rose-600 to-orange-500 hover:from-rose-500 hover:to-orange-400 shadow-rose-500/30",
    accent: "text-rose-600 dark:text-rose-400",
    tile: "hover:border-rose-300 hover:bg-rose-50/60 dark:hover:border-rose-700 dark:hover:bg-rose-950/40",
    label: "Admin",
  },
  default: {
    plate: "bg-gradient-to-br from-zinc-800 via-indigo-950 to-zinc-950",
    glowA: "bg-indigo-400/30",
    glowB: "bg-violet-300/25",
    primary:
      "bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 shadow-indigo-500/30",
    accent: "text-indigo-600 dark:text-indigo-400",
    tile: "hover:border-indigo-300 hover:bg-indigo-50/60 dark:hover:border-indigo-700 dark:hover:bg-indigo-950/40",
    label: "Account",
  },
};

export function plateTheme(role?: string | null): PlateTheme {
  const key = (role ?? "").toLowerCase() as PlateRole;
  return THEMES[key] ?? THEMES.default;
}

/** Lets a link pick which Funds tab opens (Add money vs Cash out vs Swap). */
export const FUNDS_TAB_KEY = "stormsale:funds-tab";
/** Fired with the tab as `detail`, so a Funds page that is already open switches too. */
export const FUNDS_TAB_EVENT = "stormsale:funds-tab";
export type FundsTab = "add" | "cashout" | "swap" | "history";

export function requestFundsTab(tab: FundsTab): void {
  try {
    sessionStorage.setItem(FUNDS_TAB_KEY, tab);
  } catch {
    /* storage unavailable: Funds opens on its default tab */
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<FundsTab>(FUNDS_TAB_EVENT, { detail: tab }));
  }
}

/** Calls `onTab` whenever a tab is requested while the caller is mounted. */
export function subscribeFundsTab(onTab: (tab: FundsTab) => void): () => void {
  const handler = (event: Event) => {
    const tab = (event as CustomEvent<unknown>).detail;
    if (tab === "add" || tab === "cashout" || tab === "swap" || tab === "history") {
      // Consumed here, so a later mount doesn't reuse it.
      takeRequestedFundsTab();
      onTab(tab);
    }
  };
  window.addEventListener(FUNDS_TAB_EVENT, handler);
  return () => window.removeEventListener(FUNDS_TAB_EVENT, handler);
}

export function takeRequestedFundsTab(): FundsTab | null {
  try {
    const tab = sessionStorage.getItem(FUNDS_TAB_KEY);
    sessionStorage.removeItem(FUNDS_TAB_KEY);
    return tab === "add" || tab === "cashout" || tab === "swap" || tab === "history" ? tab : null;
  } catch {
    return null;
  }
}
