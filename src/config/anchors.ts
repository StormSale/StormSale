import { STELLAR_CONFIG } from "./stellar";

/**
 * SEP-24 anchors offered for bank deposits and cash-outs. Each must also be
 * allowed in the CSP connect-src (src/config/csp.ts, vercel.json, nginx.conf),
 * because the browser talks to the anchor directly.
 */
export const ANCHOR_DOMAINS: string[] = (() => {
  const configured = ((import.meta.env.VITE_ANCHOR_DOMAINS as string | undefined) ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
  if (configured.length > 0) return configured;
  return STELLAR_CONFIG.network === "PUBLIC" ? [] : ["testanchor.stellar.org"];
})();
