/**
 * PWA Service Worker Registration & Lifecycle Management
 */
import { registerSW } from "virtual:pwa-register";

export interface PwaUpdateState {
  needRefresh: boolean;
  offlineReady: boolean;
}

type PwaUpdateListener = (state: PwaUpdateState) => void;

let currentState: PwaUpdateState = {
  needRefresh: false,
  offlineReady: false,
};

let activeUpdateSW: ((reloadPage?: boolean) => Promise<void>) | undefined;
const listeners = new Set<PwaUpdateListener>();

function notifyListeners() {
  const snapshot = { ...currentState };
  listeners.forEach((listener) => listener(snapshot));
}

export function getPwaUpdateState(): PwaUpdateState {
  return { ...currentState };
}

export function subscribeToPwaUpdate(listener: PwaUpdateListener): () => void {
  listeners.add(listener);
  listener(getPwaUpdateState());
  return () => {
    listeners.delete(listener);
  };
}

export function dismissPwaUpdate(): void {
  if (!currentState.needRefresh) return;
  currentState = { ...currentState, needRefresh: false };
  notifyListeners();
}

export async function applyPwaUpdate(): Promise<void> {
  if (typeof activeUpdateSW === "function") {
    try {
      await activeUpdateSW(true);
      return;
    } catch {
      // Fall through to clean page reload if the waiting SW cannot be messaged.
    }
  }
  if (typeof window !== "undefined" && typeof window.location?.reload === "function") {
    window.location.reload();
  }
}

export function resetPwaUpdateStateForTests(): void {
  currentState = { needRefresh: false, offlineReady: false };
  activeUpdateSW = undefined;
  listeners.clear();
}

function canUseServiceWorker(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return false;
  }
  try {
    const sw = navigator.serviceWorker;
    return Boolean(sw && typeof sw.register === "function");
  } catch {
    // Accessing navigator.serviceWorker can throw SecurityError in sandboxed/private contexts.
    return false;
  }
}

export function initPwaServiceWorker() {
  if (!canUseServiceWorker()) {
    return undefined;
  }

  try {
    const updateSW = registerSW({
      onNeedRefresh() {
        currentState = { ...currentState, needRefresh: true };
        notifyListeners();
      },
      onOfflineReady() {
        currentState = { ...currentState, offlineReady: true };
        notifyListeners();
      },
      onRegisterError() {
        // Silently ignore blocked/disabled service worker environments (e.g., Playwright or private browsing)
        // so no uncaught 'waiting' or registration warnings pollute the console.
      },
    });

    activeUpdateSW = updateSW;
    return updateSW;
  } catch {
    return undefined;
  }
}
