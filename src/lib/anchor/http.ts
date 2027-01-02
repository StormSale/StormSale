/** Small fetch helpers shared by the anchor (SEP-1/10/24/38) clients. */

export const ANCHOR_TIMEOUT_MS = 15_000;

export class AnchorError extends Error {
  readonly status: number | null;
  constructor(message: string, status: number | null = null, options?: ErrorOptions) {
    super(message, options);
    this.name = "AnchorError";
    this.status = status;
  }
}

/** Anchors are always reached over https, except a local development anchor. */
export function requireAnchorUrl(raw: unknown, label: string): string {
  if (typeof raw !== "string" || !raw.trim()) throw new AnchorError(`${label} is missing`);
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new AnchorError(`${label} is not a valid URL`);
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    throw new AnchorError(`${label} must use https`);
  }
  return url.toString().replace(/\/$/, "");
}

export async function anchorFetch<T>(
  url: string,
  init: RequestInit & { token?: string; timeoutMs?: number } = {},
): Promise<T> {
  const { token, timeoutMs = ANCHOR_TIMEOUT_MS, headers, ...rest } = init;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(url, {
      ...rest,
      headers: {
        Accept: "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(headers as Record<string, string> | undefined),
      },
      signal: controller.signal,
    });
  } catch (err) {
    const aborted = err instanceof Error && err.name === "AbortError";
    throw new AnchorError(
      aborted ? "The anchor did not respond in time" : "Could not reach the anchor",
      null,
      {
        cause: err,
      },
    );
  } finally {
    clearTimeout(timer);
  }
  const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok) {
    throw new AnchorError(
      body?.error || `Anchor returned HTTP ${response.status}`,
      response.status,
    );
  }
  if (body === null)
    throw new AnchorError("The anchor returned an empty or non-JSON response", response.status);
  return body;
}
