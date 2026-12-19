// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveManualChunk } from "../lib/vite/manual-chunks";
import {
  ComplianceReport,
  Soc2EvidenceExport,
  MerkleTreeVisualizer,
  NetworkRiskVisualizer,
  FraudScoreDashboard,
  PlatformVolumeWidget,
  CryptoPlayground,
  SolvencyHUD,
} from "../pages/Auditor";
import { AuditorCompliancePortal } from "../components/auditor/AuditorCompliancePortal";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Vite production bundle code-splitting (#748)", () => {
  it("routes heavy PDF, canvas, charting, archive, Stellar, and UI vendors into dedicated chunks", () => {
    expect(resolveManualChunk("/app/src/pages/Landing.tsx")).toBeUndefined();
    expect(resolveManualChunk("/app/node_modules/some-small-pkg/index.js")).toBeUndefined();

    // Heavy PDF / canvas / charting / archive libraries
    expect(resolveManualChunk("/app/node_modules/html2canvas/dist/html2canvas.esm.js")).toBe(
      "vendor-html2canvas",
    );
    expect(resolveManualChunk("C:\\app\\node_modules\\jspdf\\dist\\jspdf.es.min.js")).toBe(
      "vendor-pdf",
    );
    expect(resolveManualChunk("/app/node_modules/canvg/lib/index.js")).toBe("vendor-canvg");
    expect(resolveManualChunk("/app/node_modules/fflate/esm/browser.js")).toBe("vendor-pdf");
    expect(resolveManualChunk("/app/node_modules/recharts/es6/index.js")).toBe("vendor-charts");
    expect(resolveManualChunk("/app/node_modules/d3-scale/src/linear.js")).toBe("vendor-charts");
    expect(resolveManualChunk("/app/node_modules/jszip/dist/jszip.min.js")).toBe("vendor-zip");

    // Stellar SDK split
    expect(resolveManualChunk("/app/node_modules/@stellar/js-xdr/dist/js-xdr.mjs")).toBe(
      "vendor-stellar-xdr",
    );
    expect(resolveManualChunk("/app/node_modules/tweetnacl/nacl-fast.js")).toBe(
      "vendor-stellar-xdr",
    );
    expect(
      resolveManualChunk("/app/node_modules/@stellar/stellar-sdk/lib/esm/rpc/server.js"),
    ).toBe("vendor-stellar-sdk");
    expect(resolveManualChunk("/app/node_modules/@stellar/freighter-api/build/index.js")).toBe(
      "vendor-stellar-sdk",
    );

    // Runtime, telemetry, animation, and UI vendors
    expect(resolveManualChunk("/app/node_modules/@sentry/react/build/esm/index.js")).toBe(
      "vendor-sentry",
    );
    expect(resolveManualChunk("/app/node_modules/framer-motion/dist/es/index.mjs")).toBe(
      "vendor-framer-motion",
    );
    expect(resolveManualChunk("/app/node_modules/@radix-ui/react-dialog/dist/index.mjs")).toBe(
      "vendor-radix-ui",
    );
    expect(resolveManualChunk("/app/node_modules/radix-ui/dist/index.mjs")).toBe("vendor-radix-ui");
    expect(resolveManualChunk("/app/node_modules/lucide-react/dist/esm/icons/zap.js")).toBe(
      "vendor-icons",
    );
    expect(resolveManualChunk("/app/node_modules/react-dom/client.js")).toBe("vendor-react");
    expect(resolveManualChunk("/app/node_modules/zod/lib/index.mjs")).toBe("vendor-utils");
  });

  it("exports heavy Auditor panels as React.lazy components", () => {
    const lazyPanels = [
      ComplianceReport,
      Soc2EvidenceExport,
      MerkleTreeVisualizer,
      NetworkRiskVisualizer,
      FraudScoreDashboard,
      PlatformVolumeWidget,
      CryptoPlayground,
      SolvencyHUD,
    ];
    for (const panel of lazyPanels) {
      expect(typeof panel).toBe("object");
      expect((panel as { $$typeof?: symbol }).$$typeof).toBe(Symbol.for("react.lazy"));
    }
  });

  it("dynamically loads jszip on demand when exporting an evidence pack from AuditorCompliancePortal", async () => {
    const createObjectURL = vi.fn(() => "blob:http://localhost/evidence-pack.zip");
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, "createObjectURL", { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: revokeObjectURL, configurable: true });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    render(<AuditorCompliancePortal />);

    const downloadBtn = screen.getByRole("button", { name: /Download Evidence Pack/i });
    fireEvent.click(downloadBtn);

    await waitFor(() => {
      expect(createObjectURL).toHaveBeenCalledTimes(1);
    });
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/evidence-pack.zip");
  });

  it("displays an inline error alert when evidence pack download fails and clears it on retry", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const createObjectURL = vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error("ZIP chunk unavailable");
      })
      .mockImplementationOnce(() => "blob:http://localhost/retry-pack.zip");
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, "createObjectURL", { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: revokeObjectURL, configurable: true });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    render(<AuditorCompliancePortal />);

    const downloadBtn = screen.getByRole("button", { name: /Download Evidence Pack/i });
    fireEvent.click(downloadBtn);

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText(/ZIP chunk unavailable/i)).toBeTruthy();

    // Retrying clears the error and succeeds
    fireEvent.click(downloadBtn);
    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/retry-pack.zip");
    });
    errorSpy.mockRestore();
  });
});
