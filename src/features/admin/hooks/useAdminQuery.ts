import { useCallback, useEffect, useRef, useState } from "react";

/** Minimal async loader: runs `load` when `enabled`, with reload and error state. */
export function useAdminQuery<T>(load: () => Promise<T>, enabled: boolean, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });

  const reload = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      setData(await loadRef.current());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (enabled) void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, reload, ...deps]);

  return { data, error, isLoading, reload, setData };
}
