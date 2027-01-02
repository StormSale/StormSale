// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import { BatchSaleUploader } from "../components/advertiser/BatchSaleUploader";
import { NotificationProvider } from "../context/NotificationContext";
import { SAMPLE_STELLAR_KEYS } from "../lib/batchSaleParser";
import { verifyMerkleProof } from "../lib/merkleTree";

const web3 = vi.hoisted(() => ({
  isConnected: true,
  logSaleOnChain: vi.fn(),
  openWalletModal: vi.fn(),
}));

vi.mock("../hooks/useWeb3", () => ({
  useWeb3: () => ({
    userAddress: "GADVERTISERTESTADDRESS",
    isConnected: web3.isConnected,
    logSaleOnChain: web3.logSaleOnChain,
    openWalletModal: web3.openWalletModal,
  }),
}));

const postback = vi.hoisted(() => vi.fn());
vi.mock("../lib/webhookEngine", () => ({
  triggerConversionPostback: postback,
}));

const KEY_A = SAMPLE_STELLAR_KEYS[0];
const KEY_B = SAMPLE_STELLAR_KEYS[1];
const KEY_C = SAMPLE_STELLAR_KEYS[2];

const THREE_CSV = [
  "Order ID,Affiliate Address,Sale Amount,Timestamp",
  `ORD-1,${KEY_A},10.00,2026-10-17T10:00:00.000Z`,
  `ORD-2,${KEY_B},20.00,2026-10-17T11:00:00.000Z`,
  `ORD-3,${KEY_C},30.00,2026-10-17T12:00:00.000Z`,
].join("\n");

const SMALL_CSV = [
  "Order ID,Affiliate Address,Sale Amount,Timestamp",
  `ORD-A,${KEY_A},100.00,2026-10-17T10:00:00.000Z`,
  `ORD-B,${KEY_B},50.50,2026-10-17T11:00:00.000Z`,
  `ORD-BAD,GBAD_ADDRESS,-5,NOT_A_DATE`,
].join("\n");

function renderUploader() {
  return render(
    <NotificationProvider>
      <BatchSaleUploader />
    </NotificationProvider>,
  );
}

function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

async function uploadFile(container: HTMLElement, name: string, content: string) {
  const input = container.querySelector("#batch-file-input") as HTMLInputElement;
  const file = new File([content], name, { type: "text/plain" });
  fireEvent.change(input, { target: { files: [file] } });
  await screen.findByText("Visual Preview Table");
}

function rowFor(text: string): HTMLElement {
  return screen.getByText(text).closest("tr") as HTMLElement;
}

describe("BatchSaleUploader component", () => {
  let downloads: string[];
  let downloadedBlobs: Blob[];

  beforeEach(() => {
    downloads = [];
    downloadedBlobs = [];
    web3.isConnected = true;
    web3.logSaleOnChain.mockReset();
    web3.openWalletModal.mockReset();
    postback.mockReset();
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn((blob: Blob) => {
        downloadedBlobs.push(blob);
        return "blob:mock";
      }),
      revokeObjectURL: vi.fn(),
    });
    const realCreate = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
      const el = realCreate(tag);
      if (tag === "a") {
        vi.spyOn(el as HTMLAnchorElement, "click").mockImplementation(() => {
          downloads.push((el as HTMLAnchorElement).download);
        });
      }
      return el;
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("parses an uploaded CSV and shows totals, Merkle root and validation flags", async () => {
    const { container } = renderUploader();
    await uploadFile(container, "orders.csv", SMALL_CSV);

    expect(screen.getByText("orders.csv")).toBeDefined();
    expect(screen.getByText("All (3)")).toBeDefined();
    expect(screen.getByText("Valid (2)")).toBeDefined();
    expect(screen.getByText("Malformed (1)")).toBeDefined();
    expect(screen.getByText("Cryptographic Audit Merkle Root")).toBeDefined();
    expect(screen.getByText("1 Malformed Row(s) Detected")).toBeDefined();
    expect(within(rowFor("ORD-BAD")).getByText("Malformed")).toBeDefined();
    expect(within(rowFor("ORD-BAD")).getByText("Excluded")).toBeDefined();
    expect(within(rowFor("ORD-A")).getByText("Ready")).toBeDefined();
    expect(screen.getByText("Log Batch On-Chain (2)")).toBeDefined();
  });

  it("parses JSON uploads and reports missing required columns", async () => {
    const { container } = renderUploader();
    const json = JSON.stringify([
      {
        orderId: "ORD-J1",
        affiliateAddress: KEY_A,
        saleAmount: 10,
        timestamp: "2026-10-17T10:00:00.000Z",
      },
    ]);
    await uploadFile(container, "orders.json", json);
    expect(screen.getByText("ORD-J1")).toBeDefined();

    const input = container.querySelector("#batch-file-input") as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(["foo,bar\n1,2"], "bad.csv")] },
    });
    expect(await screen.findByText("Missing Required Columns")).toBeDefined();
  });

  it("accepts dropped files and toggles the drag state", async () => {
    const { container } = renderUploader();
    const dropZone = container.querySelector(".border-dashed") as HTMLElement;
    fireEvent.dragOver(dropZone);
    expect(dropZone.className).toContain("border-indigo-500");
    fireEvent.dragLeave(dropZone);
    expect(dropZone.className).not.toContain("scale-[1.01]");

    fireEvent.drop(dropZone, {
      dataTransfer: { files: [new File([SMALL_CSV], "dropped.csv")] },
    });
    expect(await screen.findByText("dropped.csv")).toBeDefined();
    expect(await screen.findByText("Valid (2)")).toBeDefined();
  });

  it("loads demo batches and downloads sample templates", async () => {
    renderUploader();
    fireEvent.click(screen.getByText("Load Demo (3 Malformed)"));
    expect(await screen.findByText("demo_52_orders_with_malformed.csv")).toBeDefined();
    expect(screen.getByText("Malformed (3)")).toBeDefined();

    fireEvent.click(screen.getByText("Load Demo (52 Valid)"));
    expect(await screen.findByText("demo_52_orders_valid.csv")).toBeDefined();
    expect(screen.getByText("Malformed (0)")).toBeDefined();

    fireEvent.click(screen.getByText("Sample CSV"));
    fireEvent.click(screen.getByText("Sample JSON"));
    expect(downloads).toEqual([
      "stormsale_batch_orders_template.csv",
      "stormsale_batch_orders_template.json",
    ]);
  });

  it("filters, searches and excludes malformed rows", async () => {
    const { container } = renderUploader();
    await uploadFile(container, "orders.csv", SMALL_CSV);

    fireEvent.click(screen.getByText("Valid (2)"));
    expect(screen.queryByText("ORD-BAD")).toBeNull();
    fireEvent.click(screen.getByText("Malformed (1)"));
    expect(screen.queryByText("ORD-A")).toBeNull();
    expect(screen.getByText("ORD-BAD")).toBeDefined();
    fireEvent.click(screen.getByText("All (3)"));

    fireEvent.change(screen.getByPlaceholderText("Search Order ID / Address..."), {
      target: { value: "no-such-order" },
    });
    expect(screen.getByText("No rows match your filter criteria.")).toBeDefined();
    fireEvent.change(screen.getByPlaceholderText("Search Order ID / Address..."), {
      target: { value: "ord-b" },
    });
    expect(screen.getByText("ORD-B")).toBeDefined();
    expect(screen.queryByText("ORD-A")).toBeNull();
    fireEvent.change(screen.getByPlaceholderText("Search Order ID / Address..."), {
      target: { value: "" },
    });

    fireEvent.click(screen.getByText("Exclude Malformed Rows"));
    expect(screen.queryByText("ORD-BAD")).toBeNull();
    fireEvent.click(screen.getByText("Show All Rows"));
    expect(screen.getByText("ORD-BAD")).toBeDefined();
  });

  it("copies the Merkle root, downloads the audit manifest, and verifies proofs", async () => {
    const { container } = renderUploader();
    await uploadFile(container, "orders.csv", SMALL_CSV);

    fireEvent.click(screen.getByText("Copy Root"));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      expect.stringMatching(/^0x[0-9a-f]{64}$/),
    );
    expect(screen.getByText("Copied")).toBeDefined();

    fireEvent.click(screen.getByText("Audit Manifest (.json)"));
    expect(downloads[0]).toMatch(/^merkle_audit_manifest_1_\d+\.json$/);

    const manifest = JSON.parse(await readBlob(downloadedBlobs[0]));
    expect(manifest.merkleRoot).toMatch(/^0x[0-9a-f]{64}$/);
    expect(manifest.validCount).toBe(2);
    expect(manifest.malformedCount).toBe(1);
    expect(manifest.sales).toHaveLength(2);
    for (const sale of manifest.sales) {
      expect(verifyMerkleProof(sale.leafHash, sale.proof, manifest.merkleRoot)).toBe(true);
    }

    const verifyInput = screen.getByPlaceholderText(/Enter Order ID to verify/);
    fireEvent.change(verifyInput, { target: { value: "ord-b" } });
    fireEvent.click(screen.getByText("Verify Proof"));
    expect(screen.getByText(/Valid Merkle membership proof/)).toBeDefined();

    fireEvent.change(verifyInput, { target: { value: "ORD-BAD" } });
    fireEvent.click(screen.getByText("Verify Proof"));
    expect(screen.getByText("Proof verification failed or order not in batch.")).toBeDefined();
  });

  it("edits a malformed row inline and revalidates it into the Merkle tree", async () => {
    const { container } = renderUploader();
    await uploadFile(container, "orders.csv", SMALL_CSV);

    // Saving with errors still leaves the row malformed
    fireEvent.click(within(rowFor("ORD-BAD")).getByTitle("Edit row inline"));
    let editRow = screen.getByDisplayValue("ORD-BAD").closest("tr") as HTMLElement;
    fireEvent.click(within(editRow).getAllByRole("button")[0]);
    expect(await screen.findByText("Row Still Malformed")).toBeDefined();

    // Cancelling an edit restores the read-only row
    fireEvent.click(within(rowFor("ORD-BAD")).getByTitle("Edit row inline"));
    editRow = screen.getByDisplayValue("ORD-BAD").closest("tr") as HTMLElement;
    fireEvent.click(within(editRow).getAllByRole("button")[1]);
    expect(screen.queryByDisplayValue("ORD-BAD")).toBeNull();

    // Fix every field, then save
    fireEvent.click(within(rowFor("ORD-BAD")).getByTitle("Edit row inline"));
    editRow = screen.getByDisplayValue("ORD-BAD").closest("tr") as HTMLElement;
    fireEvent.change(screen.getByDisplayValue("ORD-BAD"), { target: { value: "ORD-FIXED" } });
    fireEvent.change(screen.getByDisplayValue("GBAD_ADDRESS"), { target: { value: KEY_A } });
    fireEvent.change(screen.getByDisplayValue("-5"), { target: { value: "25" } });
    fireEvent.change(screen.getByDisplayValue("NOT_A_DATE"), {
      target: { value: "2026-10-17T12:00:00.000Z" },
    });
    fireEvent.click(within(editRow).getAllByRole("button")[0]);

    expect(await screen.findByText("Row Validated")).toBeDefined();
    expect(screen.getByText("Valid (3)")).toBeDefined();
    expect(screen.getByText("Malformed (0)")).toBeDefined();
    expect(screen.getByText("Log Batch On-Chain (3)")).toBeDefined();
  });

  it("warns to sign in instead of logging when disconnected", async () => {
    web3.isConnected = false;
    const { container } = renderUploader();
    await uploadFile(container, "orders.csv", SMALL_CSV);

    fireEvent.click(screen.getByText("Log Batch On-Chain (2)"));
    expect(await screen.findByText("Sign In Required")).toBeDefined();
    expect(web3.logSaleOnChain).not.toHaveBeenCalled();
  });

  it("logs valid rows sequentially, records failures, and exports a settlement report", async () => {
    web3.logSaleOnChain
      .mockResolvedValueOnce({ success: true, txHash: "abc123" })
      .mockRejectedValueOnce(new Error("ledger rejected"));
    postback.mockRejectedValue(new Error("no webhook"));
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const { container } = renderUploader();
    await uploadFile(container, "orders.csv", SMALL_CSV);

    fireEvent.change(screen.getByDisplayValue("1"), { target: { value: "7" } });
    fireEvent.click(screen.getByText("Log Batch On-Chain (2)"));

    expect(
      await screen.findByText("On-Chain Batch Logging Complete", {}, { timeout: 3000 }),
    ).toBeDefined();
    expect(web3.logSaleOnChain).toHaveBeenNthCalledWith(1, 7, KEY_A, 100);
    expect(web3.logSaleOnChain).toHaveBeenNthCalledWith(2, 7, KEY_B, 50.5);
    expect(postback).toHaveBeenCalledWith(
      expect.objectContaining({ saleId: "ORD-A", stellarTxHash: "abc123" }),
    );

    expect(within(rowFor("ORD-A")).getByText("Confirmed")).toBeDefined();
    expect(
      within(rowFor("ORD-A")).getByTitle("View on Stellar Expert").getAttribute("href"),
    ).toContain("abc123");
    expect(within(rowFor("ORD-B")).getByText("Failed").getAttribute("title")).toBe(
      "ledger rejected",
    );
    expect(screen.getByText(/Successfully logged 1 of 2 sales/)).toBeDefined();
    expect(screen.getByText("Batch Logging Completed with Warnings")).toBeDefined();

    fireEvent.click(screen.getByText("Download Settlement CSV"));
    expect(downloads.at(-1)).toMatch(/^settlement_report_\d+\.csv$/);
    const settlementCsv = await readBlob(downloadedBlobs.at(-1)!);
    expect(settlementCsv).toContain(
      "Row #,Order ID,Affiliate Address,Sale Amount XLM,Timestamp,Status,On-Chain Tx Hash,Error",
    );
    expect(settlementCsv).toContain(`1,"ORD-A","${KEY_A}",100,`);
    expect(settlementCsv).toContain('"success","abc123",""');
    expect(settlementCsv).toContain('"error","","ledger rejected"');
  });

  it("pauses and cancels an in-flight batch without submitting further rows", async () => {
    let resolveFirst!: (v: { success: boolean; txHash: string }) => void;
    web3.logSaleOnChain
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValue({ success: true, txHash: "tx2" });
    const { container } = renderUploader();
    await uploadFile(container, "orders.csv", SMALL_CSV);

    fireEvent.click(screen.getByText("Log Batch On-Chain (2)"));
    expect(await screen.findByText("Sequential On-Chain Logging in Progress")).toBeDefined();
    await waitFor(() => expect(web3.logSaleOnChain).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByText("Pause"));
    expect(screen.getByText("Resume")).toBeDefined();
    resolveFirst({ success: true, txHash: "tx1" });
    // Paused: second row must not be submitted yet
    await new Promise((r) => setTimeout(r, 50));
    expect(web3.logSaleOnChain).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText("Cancel"));
    expect(await screen.findByText("Batch Logging Cancelled", {}, { timeout: 3000 })).toBeDefined();
    await waitFor(() => expect(screen.getByText("On-Chain Batch Logging Complete")).toBeDefined());
    expect(web3.logSaleOnChain).toHaveBeenCalledTimes(1);
    expect(within(rowFor("ORD-A")).getByText("Confirmed")).toBeDefined();
  });

  it("submits 3 rows strictly sequentially in order, each awaited before the next (#713)", async () => {
    const resolvers: Array<(v: { success: boolean; txHash: string }) => void> = [];
    web3.logSaleOnChain.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        }),
    );
    const { container } = renderUploader();
    await uploadFile(container, "orders.csv", THREE_CSV);

    fireEvent.click(screen.getByText("Log Batch On-Chain (3)"));
    await waitFor(() => expect(web3.logSaleOnChain).toHaveBeenCalledTimes(1));
    expect(web3.logSaleOnChain).toHaveBeenNthCalledWith(1, 1, KEY_A, 10);
    // No concurrency: rows 2 and 3 not started while row 1 is in flight
    await new Promise((r) => setTimeout(r, 30));
    expect(web3.logSaleOnChain).toHaveBeenCalledTimes(1);

    resolvers[0]({ success: true, txHash: "hash-1" });
    await waitFor(() => expect(web3.logSaleOnChain).toHaveBeenCalledTimes(2));
    expect(web3.logSaleOnChain).toHaveBeenNthCalledWith(2, 1, KEY_B, 20);

    resolvers[1]({ success: true, txHash: "hash-2" });
    await waitFor(() => expect(web3.logSaleOnChain).toHaveBeenCalledTimes(3));
    expect(web3.logSaleOnChain).toHaveBeenNthCalledWith(3, 1, KEY_C, 30);

    resolvers[2]({ success: true, txHash: "hash-3" });
    expect(
      await screen.findByText("On-Chain Batch Logging Complete", {}, { timeout: 3000 }),
    ).toBeDefined();
    for (const [order, hash] of [
      ["ORD-1", "hash-1"],
      ["ORD-2", "hash-2"],
      ["ORD-3", "hash-3"],
    ] as const) {
      expect(within(rowFor(order)).getByText("Confirmed")).toBeDefined();
      expect(
        within(rowFor(order)).getByTitle("View on Stellar Expert").getAttribute("href"),
      ).toContain(hash);
    }
    // All confirmed: nothing left to (re)submit
    expect(screen.getByText("Log Batch On-Chain (0)")).toBeDefined();
  });

  it("treats missing txHash and success:false as failures, never fabricating a hash (#713)", async () => {
    web3.logSaleOnChain
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ success: false, error: "Error(Contract, #10)" });
    const { container } = renderUploader();
    await uploadFile(container, "orders.csv", SMALL_CSV);

    fireEvent.click(screen.getByText("Log Batch On-Chain (2)"));
    expect(
      await screen.findByText("On-Chain Batch Logging Complete", {}, { timeout: 3000 }),
    ).toBeDefined();

    expect(within(rowFor("ORD-A")).getByText("Failed")).toBeDefined();
    expect(within(rowFor("ORD-A")).getByText(/returned no transaction hash/)).toBeDefined();
    expect(within(rowFor("ORD-A")).queryByTitle("View on Stellar Expert")).toBeNull();
    // Decoded Soroban contract error surfaced per row
    expect(
      within(rowFor("ORD-B")).getByText(
        "Campaign escrow has insufficient remaining budget. Use Top Up Budget to add funds, then retry.",
      ),
    ).toBeDefined();
    expect(screen.getByText("Retry Failed Rows (2)")).toBeDefined();
  });

  it("decodes Soroban contract errors thrown per row (#713)", async () => {
    web3.logSaleOnChain
      .mockRejectedValueOnce(new Error("Soroban simulation failed: HostError: Error(Contract, #5)"))
      .mockResolvedValueOnce({ success: true, txHash: "hash-b" });
    const { container } = renderUploader();
    await uploadFile(container, "orders.csv", SMALL_CSV);

    fireEvent.click(screen.getByText("Log Batch On-Chain (2)"));
    expect(
      await screen.findByText("On-Chain Batch Logging Complete", {}, { timeout: 3000 }),
    ).toBeDefined();
    expect(
      within(rowFor("ORD-A")).getByText(
        "Campaign not found on-chain. Verify the campaign ID and try again.",
      ),
    ).toBeDefined();
    expect(within(rowFor("ORD-B")).getByText("Confirmed")).toBeDefined();
  });

  it("retries only failed rows and receipts carry per-row hash/error after partial failure (#713)", async () => {
    web3.logSaleOnChain
      .mockResolvedValueOnce({ success: true, txHash: "hash-a" })
      .mockRejectedValueOnce(new Error("ledger rejected"))
      .mockResolvedValueOnce({ success: true, txHash: "hash-b-retry" });
    const { container } = renderUploader();
    await uploadFile(container, "orders.csv", SMALL_CSV);

    fireEvent.click(screen.getByText("Log Batch On-Chain (2)"));
    expect(await screen.findByText("Retry Failed Rows (1)", {}, { timeout: 3000 })).toBeDefined();
    // Confirmed row excluded from any further batch submission
    expect(screen.getByText("Log Batch On-Chain (1)")).toBeDefined();

    // Receipts after partial failure: settlement CSV + audit manifest
    fireEvent.click(screen.getByText("Download Settlement CSV"));
    const settlementCsv = await readBlob(downloadedBlobs.at(-1)!);
    expect(settlementCsv).toContain('"success","hash-a",""');
    expect(settlementCsv).toContain('"error","","ledger rejected"');

    fireEvent.click(screen.getByText("Audit Manifest (.json)"));
    const manifest = JSON.parse(await readBlob(downloadedBlobs.at(-1)!));
    expect(manifest.sales[0]).toMatchObject({ orderId: "ORD-A", txHash: "hash-a" });
    expect(manifest.sales[1]).toMatchObject({
      orderId: "ORD-B",
      onChainStatus: "error",
      errorMessage: "ledger rejected",
    });
    expect(manifest.sales[1].txHash).toBeUndefined();

    fireEvent.click(screen.getByText("Retry Failed Rows (1)"));
    await waitFor(() => expect(web3.logSaleOnChain).toHaveBeenCalledTimes(3));
    // Only the failed row was resubmitted, with its own arguments
    expect(web3.logSaleOnChain).toHaveBeenNthCalledWith(3, 1, KEY_B, 50.5);
    expect(await screen.findByText("Batch Logging Complete!", {}, { timeout: 3000 })).toBeDefined();
    expect(within(rowFor("ORD-B")).getByText("Confirmed")).toBeDefined();
    expect(
      within(rowFor("ORD-B")).getByTitle("View on Stellar Expert").getAttribute("href"),
    ).toContain("hash-b-retry");
    expect(screen.queryByText(/Retry Failed Rows/)).toBeNull();
  });
});
