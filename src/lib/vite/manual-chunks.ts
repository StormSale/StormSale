/**
 * Rollup / Vite manual chunk resolver (#748).
 *
 * Keeps the main landing entry chunk and route chunks (such as Auditor) lean by
 * isolating heavy PDF/canvas, charting, archive, Stellar SDK, telemetry, and UI
 * vendor dependencies into dedicated cacheable chunks below Vite's 500 kB limit.
 */

const normalizeModuleId = (id: string): string => id.replace(/\\/g, "/");

export function resolveManualChunk(id: string): string | undefined {
  const normalized = normalizeModuleId(id);
  if (!normalized.includes("/node_modules/")) {
    return undefined;
  }

  // Heavy PDF / Canvas / SVG libraries (#748)
  if (normalized.includes("/node_modules/html2canvas/")) {
    return "vendor-html2canvas";
  }
  if (
    normalized.includes("/node_modules/canvg/") ||
    normalized.includes("/node_modules/rgbcolor/") ||
    normalized.includes("/node_modules/stackblur-canvas/") ||
    normalized.includes("/node_modules/svg-pathdata/")
  ) {
    return "vendor-canvg";
  }
  if (
    normalized.includes("/node_modules/jspdf/") ||
    normalized.includes("/node_modules/fflate/")
  ) {
    return "vendor-pdf";
  }

  // Heavy charting libraries (#748)
  if (
    normalized.includes("/node_modules/recharts/") ||
    normalized.includes("/node_modules/d3-") ||
    normalized.includes("/node_modules/victory-vendor/")
  ) {
    return "vendor-charts";
  }

  // ZIP / evidence pack generation
  if (normalized.includes("/node_modules/jszip/") || normalized.includes("/node_modules/pako/")) {
    return "vendor-zip";
  }

  // Stellar SDK split: isolate XDR codecs & crypto primitives from Stellar SDK & Freighter
  if (
    normalized.includes("/node_modules/@stellar/js-xdr/") ||
    normalized.includes("/node_modules/tweetnacl/") ||
    normalized.includes("/node_modules/bignumber.js/") ||
    normalized.includes("/node_modules/buffer/")
  ) {
    return "vendor-stellar-xdr";
  }
  if (
    normalized.includes("/node_modules/@stellar/stellar-sdk/") ||
    normalized.includes("/node_modules/@stellar/freighter-api/")
  ) {
    return "vendor-stellar-sdk";
  }

  // Telemetry & animation
  if (normalized.includes("/node_modules/@sentry/")) {
    return "vendor-sentry";
  }
  if (
    normalized.includes("/node_modules/framer-motion/") ||
    normalized.includes("/node_modules/motion-dom/") ||
    normalized.includes("/node_modules/motion-utils/")
  ) {
    return "vendor-framer-motion";
  }

  // UI primitives, icons, and core React runtime
  if (
    normalized.includes("/node_modules/@radix-ui/") ||
    normalized.includes("/node_modules/radix-ui/")
  ) {
    return "vendor-radix-ui";
  }
  if (normalized.includes("/node_modules/lucide-react/")) {
    return "vendor-icons";
  }
  if (
    normalized.includes("/node_modules/react-dom/") ||
    normalized.includes("/node_modules/react/") ||
    normalized.includes("/node_modules/scheduler/")
  ) {
    return "vendor-react";
  }
  if (
    normalized.includes("/node_modules/zod/") ||
    normalized.includes("/node_modules/papaparse/") ||
    normalized.includes("/node_modules/qrcode/")
  ) {
    return "vendor-utils";
  }

  return undefined;
}
