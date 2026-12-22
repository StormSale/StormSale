import { useCallback, useEffect, useState } from "react";
import {
  BACKEND_SESSION_EVENT,
  ensureBackendSession,
  getBackendSession,
  isBackendConfigured,
  type BackendSession,
} from "../lib/backendSession";

/** The backend passkey session for `address`, plus a way to sign in on demand. */
export function useBackendSession(address: string | null | undefined) {
  const [session, setSession] = useState<BackendSession | null>(() =>
    address ? getBackendSession(address) : null,
  );
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSession(address ? getBackendSession(address) : null);
    const onChange = () => setSession(address ? getBackendSession(address) : null);
    window.addEventListener(BACKEND_SESSION_EVENT, onChange);
    return () => window.removeEventListener(BACKEND_SESSION_EVENT, onChange);
  }, [address]);

  const signIn = useCallback(async () => {
    if (!address) return null;
    setError(null);
    setIsSigningIn(true);
    try {
      const next = await ensureBackendSession(address);
      setSession(next);
      return next;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Passkey sign-in failed.");
      return null;
    } finally {
      setIsSigningIn(false);
    }
  }, [address]);

  return { session, signIn, isSigningIn, error, configured: isBackendConfigured() };
}
