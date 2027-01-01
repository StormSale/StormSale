import React, { useEffect, useState } from "react";
import { RefreshCw, X } from "lucide-react";
import {
  applyPwaUpdate,
  dismissPwaUpdate,
  getPwaUpdateState,
  subscribeToPwaUpdate,
  type PwaUpdateState,
} from "../../lib/pwa";

export const PwaUpdateBanner: React.FC = () => {
  const [state, setState] = useState<PwaUpdateState>(() => getPwaUpdateState());
  const [isReloading, setIsReloading] = useState(false);

  useEffect(() => subscribeToPwaUpdate(setState), []);

  if (!state.needRefresh) {
    return null;
  }

  const handleReload = async () => {
    setIsReloading(true);
    try {
      await applyPwaUpdate();
    } finally {
      setIsReloading(false);
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="pwa-update-banner"
      className="fixed top-4 left-1/2 -translate-x-1/2 z-50 w-[calc(100vw-2rem)] max-w-md rounded-2xl border border-indigo-200 dark:border-indigo-800 bg-white/95 dark:bg-zinc-900/95 shadow-xl backdrop-blur-md px-4 py-3 flex items-center justify-between gap-3"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="w-2 h-2 rounded-full bg-indigo-500 animate-pulse shrink-0" />
        <span className="text-xs sm:text-sm font-semibold text-zinc-900 dark:text-white truncate">
          New version available
        </span>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={handleReload}
          disabled={isReloading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-colors disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isReloading ? "animate-spin" : ""}`} />
          <span>Reload</span>
        </button>
        <button
          type="button"
          onClick={dismissPwaUpdate}
          aria-label="Dismiss update banner"
          className="p-1.5 rounded-xl text-zinc-400 hover:text-zinc-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
