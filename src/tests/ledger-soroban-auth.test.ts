// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  Account,
  Address,
  Asset,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import TransportWebHID from "@ledgerhq/hw-transport-webhid";
import {
  clearLedgerSigningPrompt,
  connectLedgerDevice,
  DEFAULT_STELLAR_BIP_PATH,
  extractLedgerVerificationDetails,
  getActiveLedgerAddress,
  getActiveLedgerBipPath,
  getCurrentLedgerSigningPrompt,
  parseLedgerError,
  setActiveLedgerBipPath,
  setActiveLedgerSession,
  signLedgerTransaction,
  subscribeLedgerSigningPrompt,
  verifySignedLedgerEnvelope,
  type LedgerSigningPrompt,
} from "../lib/ledgerBridge";
import { renderHook } from "@testing-library/react";
import { signWalletTransaction } from "../lib/stellar";
import { TransactionStatusDrawer } from "../components/shared/TransactionStatusAnnouncer";
import { Web3Provider, useWeb3 } from "../context/Web3Context";
import {
  clearPersistedWalletSession,
  loadPersistedWalletSession,
  savePersistedWalletSession,
} from "../features/auth/web3/sessionPersistence";

const mockAssertNotSanctioned = vi.fn().mockResolvedValue(undefined);
vi.mock("../lib/sanctions", () => ({
  assertNotSanctioned: (...args: unknown[]) => mockAssertNotSanctioned(...args),
}));
vi.mock("../lib/multisig", () => ({
  inspectMultiSigAccount: vi.fn().mockResolvedValue(null),
}));
vi.mock("../utils/api", () => ({
  registerUser: vi.fn().mockResolvedValue({ success: true, role: "advertiser" }),
}));

vi.mock("@ledgerhq/hw-transport-webhid", () => ({
  default: {
    create: vi.fn(),
  },
}));

const mockStrApp = {
  getAppConfiguration: vi.fn(),
  getPublicKey: vi.fn(),
  signTransaction: vi.fn(),
};

vi.mock("@ledgerhq/hw-app-str", () => ({
  default: class MockStrApp {
    getAppConfiguration() {
      return mockStrApp.getAppConfiguration();
    }
    getPublicKey(path: string, boolConfirm: boolean) {
      return mockStrApp.getPublicKey(path, boolConfirm);
    }
    signTransaction(path: string, buffer: Buffer) {
      return mockStrApp.signTransaction(path, buffer);
    }
  },
}));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function buildSamplePaymentXdr(sourcePubkey: string): string {
  const source = new Account(sourcePubkey, "100");
  return new TransactionBuilder(source, {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.payment({
        destination: Keypair.random().publicKey(),
        asset: Asset.native(),
        amount: "10",
      }),
    )
    .setTimeout(300)
    .build()
    .toXDR();
}

function buildSorobanContractXdr(sourcePubkey: string, withAuthEntry = true): string {
  const contractId = StrKey.encodeContract(Buffer.alloc(32, 7));
  const source = new Account(sourcePubkey, "100");
  const authEntries: xdr.SorobanAuthorizationEntry[] = [];

  if (withAuthEntry) {
    const invocation = new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: Address.fromString(contractId).toScAddress(),
          functionName: "create_campaign",
          args: [],
        }),
      ),
      subInvocations: [],
    });
    authEntries.push(
      new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
        rootInvocation: invocation,
      }),
    );
  }

  return new TransactionBuilder(source, {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: contractId,
        function: "create_campaign",
        args: [],
        auth: authEntries,
      }),
    )
    .setTimeout(300)
    .build()
    .toXDR();
}

describe("Live Ledger Hardware Wallet Soroban Auth & Verification", () => {
  let signerKeypair: Keypair;

  beforeEach(() => {
    vi.clearAllMocks();
    signerKeypair = Keypair.random();
    setActiveLedgerSession(null, DEFAULT_STELLAR_BIP_PATH);
    clearLedgerSigningPrompt();
    clearPersistedWalletSession();
    delete (window as any).__MOCK_LEDGER__;
    Object.defineProperty(navigator, "hid", {
      value: { requestDevice: vi.fn().mockResolvedValue([]) },
      configurable: true,
    });
    Object.defineProperty(navigator, "usb", {
      value: undefined,
      configurable: true,
    });
  });

  afterEach(() => {
    delete (window as any).__MOCK_LEDGER__;
    clearLedgerSigningPrompt();
    clearPersistedWalletSession();
    setActiveLedgerSession(null, DEFAULT_STELLAR_BIP_PATH);
  });

  describe("WebHID/WebUSB transport errors & Ledger status codes", () => {
    it("detects 0x6985 and 0x6e00 status codes as numeric and hex string values", () => {
      const rejected = parseLedgerError({ statusCode: "0x6985" });
      expect(rejected.code).toBe("USER_REJECTED");
      expect(rejected.friendlyMessage).toContain("declined");

      const appClosed = parseLedgerError({ statusCode: 0x6e00 });
      expect(appClosed.code).toBe("APP_NOT_OPEN");
      expect(appClosed.friendlyMessage).toContain("open the official Stellar application");

      const appClosedHex = parseLedgerError({ statusCode: "0x6e00" });
      expect(appClosedHex.code).toBe("APP_NOT_OPEN");
    });

    it("detects WebHID/WebUSB DOMException and Transport error names", () => {
      const cancelled = parseLedgerError(
        Object.assign(new Error("User cancelled"), { name: "TransportOpenUserCancelled" }),
      );
      expect(cancelled.code).toBe("TRANSPORT_DISCONNECT");

      const disconnected = parseLedgerError(
        Object.assign(new Error("Device unplugged"), { name: "DisconnectedDeviceDuringOperation" }),
      );
      expect(disconnected.code).toBe("TRANSPORT_DISCONNECT");

      const notFound = parseLedgerError(
        Object.assign(new Error("No device selected"), { name: "NotFoundError" }),
      );
      expect(notFound.code).toBe("TRANSPORT_DISCONNECT");
    });

    it("does not fall back to mock keys when WebHID and WebUSB are unavailable", async () => {
      Object.defineProperty(navigator, "hid", { value: undefined, configurable: true });
      Object.defineProperty(navigator, "usb", { value: undefined, configurable: true });

      const xdrStr = buildSamplePaymentXdr(signerKeypair.publicKey());

      await expect(connectLedgerDevice()).rejects.toThrow(
        "WebHID and WebUSB are not supported on this browser",
      );
      await expect(signLedgerTransaction(xdrStr)).rejects.toThrow(
        "WebHID and WebUSB are not supported on this browser",
      );
    });

    it("surfaces actionable error when Stellar app is closed (0x6e00) during signing", async () => {
      const mockTransport = { close: vi.fn().mockResolvedValue(undefined) };
      (TransportWebHID.create as any).mockResolvedValue(mockTransport);
      mockStrApp.signTransaction.mockRejectedValue({ statusCode: 0x6e00 });

      const xdrStr = buildSorobanContractXdr(signerKeypair.publicKey());
      await expect(
        signLedgerTransaction(xdrStr, DEFAULT_STELLAR_BIP_PATH, Networks.TESTNET),
      ).rejects.toThrow("Please open the official Stellar application on your Ledger device.");
      expect(mockTransport.close).toHaveBeenCalled();
    });
  });

  describe("Soroban auth entries & blind-signing details", () => {
    it("extracts contract ID, function name, and Soroban auth entry count", () => {
      const contractXdr = buildSorobanContractXdr(signerKeypair.publicKey(), true);
      const details = extractLedgerVerificationDetails(contractXdr, Networks.TESTNET);

      expect(details.contractId).toBe(StrKey.encodeContract(Buffer.alloc(32, 7)));
      expect(details.functionName).toBe("create_campaign");
      expect(details.authEntriesCount).toBe(1);
      expect(details.hasSorobanAuthEntries).toBe(true);
      expect(details.requiresBlindSigning).toBe(true);
      expect(details.blindSigningWarning).toContain("Blind signing");
    });
  });

  describe("Step-by-step confirmation prompt & UI rendering", () => {
    it("emits step-by-step Confirm on Ledger device prompts during signing", async () => {
      const mockTransport = { close: vi.fn().mockResolvedValue(undefined) };
      (TransportWebHID.create as any).mockResolvedValue(mockTransport);

      const contractXdr = buildSorobanContractXdr(signerKeypair.publicKey(), true);
      const tx = TransactionBuilder.fromXDR(contractXdr, Networks.TESTNET);
      const validSig = signerKeypair.sign(tx.hash());

      mockStrApp.signTransaction.mockResolvedValue({ signature: validSig });
      mockStrApp.getPublicKey.mockResolvedValue({
        rawPublicKey: signerKeypair.rawPublicKey(),
      });

      const prompts: LedgerSigningPrompt[] = [];
      const signedXdr = await signLedgerTransaction(
        contractXdr,
        DEFAULT_STELLAR_BIP_PATH,
        Networks.TESTNET,
        60000,
        {
          onPromptChange: (p) => prompts.push(p),
        },
      );

      expect(prompts.map((p) => p.step)).toEqual([
        "connecting",
        "awaiting_confirmation",
        "verifying_signature",
        "completed",
      ]);

      const awaiting = prompts[1];
      expect(awaiting.title).toBe("Confirm on Ledger device");
      expect(awaiting.steps.some((s) => s.includes("1 Soroban auth entry"))).toBe(true);
      expect(awaiting.steps.some((s) => s.includes("Blind signing"))).toBe(true);
      expect(
        verifySignedLedgerEnvelope(signedXdr, Networks.TESTNET, signerKeypair.publicKey()).valid,
      ).toBe(true);
    });

    it("renders Confirm on Ledger device prompt in TransactionStatusDrawer while awaiting signature", async () => {
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root: Root = createRoot(container);

      const mockTransport = { close: vi.fn().mockResolvedValue(undefined) };
      (TransportWebHID.create as any).mockResolvedValue(mockTransport);

      let resolveSign!: (val: { signature: Uint8Array }) => void;
      mockStrApp.signTransaction.mockReturnValue(
        new Promise((res) => {
          resolveSign = res;
        }),
      );
      mockStrApp.getPublicKey.mockResolvedValue({
        rawPublicKey: signerKeypair.rawPublicKey(),
      });

      await act(async () => {
        root.render(
          React.createElement(TransactionStatusDrawer, {
            announcement: { status: "submitting", description: "Create campaign" },
            network: "TESTNET",
          }),
        );
      });

      const contractXdr = buildSorobanContractXdr(signerKeypair.publicKey(), true);
      const tx = TransactionBuilder.fromXDR(contractXdr, Networks.TESTNET);

      let signPromise!: Promise<string>;
      await act(async () => {
        signPromise = signLedgerTransaction(
          contractXdr,
          DEFAULT_STELLAR_BIP_PATH,
          Networks.TESTNET,
        );
        await Promise.resolve();
      });

      expect(container.textContent).toContain("Confirm on Ledger device");
      expect(container.querySelector('[data-testid="ledger-signing-prompt"]')).not.toBeNull();

      await act(async () => {
        resolveSign({ signature: signerKeypair.sign(tx.hash()) });
        await signPromise;
      });

      expect(container.querySelector('[data-testid="ledger-signing-prompt"]')).toBeNull();

      await act(async () => {
        root.unmount();
      });
      container.remove();
    });
  });

  describe("Signed XDR envelope verification & live stellar.ts integration", () => {
    it("verifies valid attached signatures and rejects tampered or unsigned envelopes", () => {
      const xdrStr = buildSamplePaymentXdr(signerKeypair.publicKey());

      expect(verifySignedLedgerEnvelope("", Networks.TESTNET).valid).toBe(false);
      expect(verifySignedLedgerEnvelope("bad-xdr", Networks.TESTNET).valid).toBe(false);
      expect(verifySignedLedgerEnvelope(xdrStr, Networks.TESTNET).valid).toBe(false);

      const tx = TransactionBuilder.fromXDR(xdrStr, Networks.TESTNET);
      tx.sign(signerKeypair);
      const signedXdr = tx.toXDR();

      const ok = verifySignedLedgerEnvelope(signedXdr, Networks.TESTNET, signerKeypair.publicKey());
      expect(ok.valid).toBe(true);
      expect(ok.signatureCount).toBe(1);

      const wrongKey = Keypair.random().publicKey();
      const mismatch = verifySignedLedgerEnvelope(signedXdr, Networks.TESTNET, wrongKey);
      expect(mismatch.valid).toBe(false);
      expect(mismatch.error).toContain("failed cryptographic verification");
    });

    it("rejects signLedgerTransaction if hardware returns an invalid signature", async () => {
      const mockTransport = { close: vi.fn().mockResolvedValue(undefined) };
      (TransportWebHID.create as any).mockResolvedValue(mockTransport);

      const xdrStr = buildSamplePaymentXdr(signerKeypair.publicKey());
      const tx = TransactionBuilder.fromXDR(xdrStr, Networks.TESTNET);
      const wrongSigner = Keypair.random();
      mockStrApp.signTransaction.mockResolvedValue({
        signature: wrongSigner.sign(tx.hash()),
      });
      mockStrApp.getPublicKey.mockResolvedValue({
        rawPublicKey: signerKeypair.rawPublicKey(),
      });

      await expect(
        signLedgerTransaction(xdrStr, DEFAULT_STELLAR_BIP_PATH, Networks.TESTNET),
      ).rejects.toThrow(/Invalid signature|failed cryptographic verification/i);
      expect(mockTransport.close).toHaveBeenCalled();
    });

    it("routes signWalletTransaction('ledger') through live Ledger signing and verification", async () => {
      const mockTransport = { close: vi.fn().mockResolvedValue(undefined) };
      (TransportWebHID.create as any).mockResolvedValue(mockTransport);

      mockStrApp.getAppConfiguration.mockResolvedValue({ version: "2.5.0" });
      mockStrApp.getPublicKey.mockResolvedValue({
        rawPublicKey: signerKeypair.rawPublicKey(),
      });

      const deviceInfo = await connectLedgerDevice("m/44'/148'/2'");
      expect(deviceInfo.address).toBe(signerKeypair.publicKey());
      expect(getActiveLedgerBipPath()).toBe("44'/148'/2'");

      const contractXdr = buildSorobanContractXdr(signerKeypair.publicKey(), true);
      const tx = TransactionBuilder.fromXDR(contractXdr, Networks.TESTNET);
      mockStrApp.signTransaction.mockResolvedValue({
        signature: signerKeypair.sign(tx.hash()),
      });

      const seenSteps: string[] = [];
      const unsub = subscribeLedgerSigningPrompt((p) => {
        if (p) seenSteps.push(p.step);
      });

      const signedXdr = await signWalletTransaction(contractXdr, "ledger");
      unsub();

      expect(mockStrApp.signTransaction).toHaveBeenCalledWith(
        "44'/148'/2'",
        expect.any(Uint8Array),
      );
      expect(seenSteps).toContain("awaiting_confirmation");
      expect(
        verifySignedLedgerEnvelope(signedXdr, Networks.TESTNET, signerKeypair.publicKey()).valid,
      ).toBe(true);
    });

    it("classifies TransportStatusError(0x6e00) as APP_NOT_OPEN and StellarUserRefusedError as USER_REJECTED", () => {
      const closedAppErr = Object.assign(new Error("Ledger device: CLA_NOT_SUPPORTED (0x6e00)"), {
        name: "TransportStatusError",
        statusCode: 0x6e00,
      });
      const parsedClosed = parseLedgerError(closedAppErr);
      expect(parsedClosed.code).toBe("APP_NOT_OPEN");
      expect(parsedClosed.friendlyMessage).toContain("open the official Stellar application");

      const refusedErr = Object.assign(new Error("User refused the request"), {
        name: "StellarUserRefusedError",
        cause: { statusCode: 0x6985 },
      });
      const parsedRefused = parseLedgerError(refusedErr);
      expect(parsedRefused.code).toBe("USER_REJECTED");
      expect(parsedRefused.friendlyMessage).toContain("declined on your Ledger device");

      const genericCancelled = parseLedgerError(new Error("Request cancelled"));
      expect(genericCancelled.code).toBe("USER_REJECTED");
    });

    it("rejects immediately at timeout even if transport.close() hangs and ignores stale completion", async () => {
      let resolveClose!: () => void;
      const hangingTransport = {
        close: vi.fn().mockReturnValue(
          new Promise<void>((res) => {
            resolveClose = res;
          }),
        ),
      };
      (TransportWebHID.create as any).mockResolvedValue(hangingTransport);

      let resolveLateSign!: (val: { signature: Uint8Array }) => void;
      mockStrApp.signTransaction.mockReturnValue(
        new Promise((res) => {
          resolveLateSign = res;
        }),
      );
      mockStrApp.getPublicKey.mockResolvedValue({
        rawPublicKey: signerKeypair.rawPublicKey(),
      });

      const xdrStr = buildSamplePaymentXdr(signerKeypair.publicKey());
      const tx = TransactionBuilder.fromXDR(xdrStr, Networks.TESTNET);

      await expect(
        signLedgerTransaction(xdrStr, DEFAULT_STELLAR_BIP_PATH, Networks.TESTNET, 25),
      ).rejects.toThrow("Approval timed out on your Ledger device");

      expect(hangingTransport.close).toHaveBeenCalledTimes(1);
      expect(getCurrentLedgerSigningPrompt()?.step).toBe("failed");

      // Late resolution from the expired signing attempt must not publish completed prompt
      resolveLateSign({ signature: signerKeypair.sign(tx.hash()) });
      resolveClose();
      await Promise.resolve();
      await Promise.resolve();
      expect(getCurrentLedgerSigningPrompt()?.step).toBe("failed");
    });

    it("clears a failed Ledger prompt when dismissed in TransactionStatusDrawer and does not restore on remount", async () => {
      const container = document.createElement("div");
      document.body.appendChild(container);
      let root: Root = createRoot(container);

      const mockTransport = { close: vi.fn().mockResolvedValue(undefined) };
      (TransportWebHID.create as any).mockResolvedValue(mockTransport);
      mockStrApp.signTransaction.mockRejectedValue(
        Object.assign(new Error("User refused the request"), { name: "StellarUserRefusedError" }),
      );

      const onDismiss = vi.fn();
      await act(async () => {
        root.render(
          React.createElement(TransactionStatusDrawer, {
            announcement: { status: "idle" },
            network: "TESTNET",
            onDismiss,
          }),
        );
      });

      const xdrStr = buildSamplePaymentXdr(signerKeypair.publicKey());
      await act(async () => {
        await expect(
          signLedgerTransaction(xdrStr, DEFAULT_STELLAR_BIP_PATH, Networks.TESTNET),
        ).rejects.toThrow("declined on your Ledger device");
      });

      expect(container.querySelector('[data-testid="ledger-signing-prompt"]')).not.toBeNull();
      expect(getCurrentLedgerSigningPrompt()?.step).toBe("failed");

      const dismissBtn = container.querySelector(
        'button[aria-label="Dismiss transaction status"]',
      ) as HTMLButtonElement;
      expect(dismissBtn).not.toBeNull();

      await act(async () => {
        dismissBtn.click();
      });

      expect(onDismiss).toHaveBeenCalledTimes(1);
      expect(getCurrentLedgerSigningPrompt()).toBeNull();
      expect(container.querySelector('[data-testid="ledger-signing-prompt"]')).toBeNull();

      // Remounting drawer must not resurrect the dismissed failed prompt
      await act(async () => {
        root.unmount();
      });
      root = createRoot(container);
      await act(async () => {
        root.render(
          React.createElement(TransactionStatusDrawer, {
            announcement: { status: "idle" },
            network: "TESTNET",
          }),
        );
      });
      expect(container.querySelector('[data-testid="ledger-signing-prompt"]')).toBeNull();

      await act(async () => {
        root.unmount();
      });
      container.remove();
    });

    it("restores persisted Ledger BIP path and rejects signer mismatch on signWalletTransaction('ledger')", async () => {
      savePersistedWalletSession({
        connectorType: "ledger",
        userAddress: signerKeypair.publicKey(),
        network: "TESTNET",
        ledgerBipPath: "44'/148'/3'",
        persistedAt: Date.now(),
      });

      const reloaded = loadPersistedWalletSession();
      expect(reloaded?.ledgerBipPath).toBe("44'/148'/3'");

      const mockTransport = { close: vi.fn().mockResolvedValue(undefined) };
      (TransportWebHID.create as any).mockResolvedValue(mockTransport);

      const contractXdr = buildSorobanContractXdr(signerKeypair.publicKey(), true);
      const tx = TransactionBuilder.fromXDR(contractXdr, Networks.TESTNET);

      // Matching account succeeds using persisted path even if in-memory path reset to default
      setActiveLedgerBipPath(DEFAULT_STELLAR_BIP_PATH);
      mockStrApp.signTransaction.mockResolvedValue({
        signature: signerKeypair.sign(tx.hash()),
      });
      mockStrApp.getPublicKey.mockResolvedValue({
        rawPublicKey: signerKeypair.rawPublicKey(),
      });

      const signedXdr = await signWalletTransaction(contractXdr, "ledger");
      expect(mockStrApp.signTransaction).toHaveBeenCalledWith(
        "44'/148'/3'",
        expect.any(Uint8Array),
      );
      expect(
        verifySignedLedgerEnvelope(signedXdr, Networks.TESTNET, signerKeypair.publicKey()).valid,
      ).toBe(true);

      // Mismatched hardware account must be rejected before returning signed XDR
      const wrongAccount = Keypair.random();
      mockStrApp.signTransaction.mockResolvedValue({
        signature: wrongAccount.sign(tx.hash()),
      });
      mockStrApp.getPublicKey.mockResolvedValue({
        rawPublicKey: wrongAccount.rawPublicKey(),
      });

      await expect(signWalletTransaction(contractXdr, "ledger")).rejects.toThrow(
        "does not match the active wallet session",
      );

      // Active session getters/setters work cleanly
      setActiveLedgerSession(signerKeypair.publicKey(), "m/44'/148'/4'");
      expect(getActiveLedgerAddress()).toBe(signerKeypair.publicKey());
      expect(getActiveLedgerBipPath()).toBe("44'/148'/4'");
    });

    it("persists Ledger BIP path in Web3Provider, rolls back on sanctions rejection, and clears on disconnect", async () => {
      mockAssertNotSanctioned.mockResolvedValue(undefined);
      const mockTransport = { close: vi.fn().mockResolvedValue(undefined) };
      (TransportWebHID.create as any).mockResolvedValue(mockTransport);
      mockStrApp.getAppConfiguration.mockResolvedValue({ version: "2.5.0" });
      mockStrApp.getPublicKey.mockResolvedValue({
        rawPublicKey: signerKeypair.rawPublicKey(),
      });

      const wrapper = ({ children }: { children: React.ReactNode }) =>
        React.createElement(Web3Provider, null, children);
      const { result, unmount } = renderHook(() => useWeb3(), { wrapper });

      await act(async () => {
        await result.current.connectWallet("ledger", "m/44'/148'/2'");
      });

      expect(result.current.userAddress).toBe(signerKeypair.publicKey());
      expect(result.current.ledgerBipPath).toBe("44'/148'/2'");
      expect(loadPersistedWalletSession()?.ledgerBipPath).toBe("44'/148'/2'");

      await act(async () => {
        await result.current.updateUserRole("advertiser");
      });
      expect(loadPersistedWalletSession()?.ledgerBipPath).toBe("44'/148'/2'");

      // Sanctions rejection on a switch must roll back active Ledger session to previous account/path
      const sanctionedAccount = Keypair.random();
      mockStrApp.getPublicKey.mockResolvedValueOnce({
        rawPublicKey: sanctionedAccount.rawPublicKey(),
      });
      mockAssertNotSanctioned.mockRejectedValueOnce(new Error("Sanctioned address"));

      await act(async () => {
        await expect(result.current.connectWallet("ledger", "m/44'/148'/9'")).rejects.toThrow(
          "Sanctioned address",
        );
      });

      expect(result.current.userAddress).toBe(signerKeypair.publicKey());
      expect(result.current.ledgerBipPath).toBe("44'/148'/2'");
      expect(getActiveLedgerAddress()).toBe(signerKeypair.publicKey());
      expect(getActiveLedgerBipPath()).toBe("44'/148'/2'");

      // Disconnect clears active Ledger session
      await act(async () => {
        result.current.disconnectWallet();
      });
      await Promise.resolve();
      expect(getActiveLedgerAddress()).toBeNull();
      expect(loadPersistedWalletSession()).toBeNull();

      unmount();
    });
  });
});
