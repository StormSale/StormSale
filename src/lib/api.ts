export type BackendStatus = "online" | "offline" | "unconfigured";

export function resolveBackendHealthUrl(
  apiUrl: string | undefined = import.meta.env.VITE_API_URL,
): string | null {
  if (!apiUrl || !apiUrl.trim()) return null;
  const trimmed = apiUrl.trim().replace(/\/+$/, "");
  if (trimmed.endsWith("/api")) return `${trimmed}/health`;
  return `${trimmed}/api/health`;
}

export async function pingBackendHealth(
  fetchFn: typeof fetch = fetch,
  apiUrl: string | undefined = import.meta.env.VITE_API_URL,
): Promise<BackendStatus> {
  const url = resolveBackendHealthUrl(apiUrl);
  if (!url) return "unconfigured";
  try {
    const response = await fetchFn(url, { method: "GET" });
    return response.ok ? "online" : "offline";
  } catch {
    return "offline";
  }
}
