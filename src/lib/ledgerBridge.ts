import StrApp from "@ledgerhq/hw-app-str";
import TransportWebHID from "@ledgerhq/hw-transport-webhid";
import { Address, Keypair, TransactionBuilder, StrKey } from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import { STELLAR_CONFIG } from "../config/stellar";

export interface LedgerDeviceInfo {
  address: string;
  bipPath: string;
  appVersion?: string;
}

export interface LedgerErrorDetails {
  code: string;
  friendlyMessage: string;
  originalError: any;
}

export interface LedgerVerificationDetails {
  txHash: string;
  contractId: string | null;
  operationType: string;
  functionName?: string | null;
  authEntriesCount?: number;
  hasSorobanAuthEntries?: boolean;
  requiresBlindSigning?: boolean;
  blindSigningWarning?: string | null;
}

export type LedgerSigningStep =
  "connecting" | "awaiting_confirmation" | "verifying_signature" | "completed" | "failed";

export interface LedgerSigningPrompt {
  step: LedgerSigningStep;
  title: string;
  message: string;
  steps: string[];
  details?: LedgerVerificationDetails;
}

export interface LedgerEnvelopeVerificationResult {
  valid: boolean;
  signatureCount: number;
  txHash?: string;
  error?: string;
}

export interface LedgerSignOptions {
  onPromptChange?: (prompt: LedgerSigningPrompt) => void;
}

/**
 * Standard BIP-44 Derivation Path for Stellar:
 * m / purpose' / coin_type' / account'
 * Stellar coin_type = 148'
 */
export const DEFAULT_STELLAR_BIP_PATH = "44'/148'/0'";

let activeLedgerBipPath = DEFAULT_STELLAR_BIP_PATH;
let currentSigningPrompt: LedgerSigningPrompt | null = null;
const signingPromptListeners = new Set<(prompt: LedgerSigningPrompt | null) => void>();

export function setActiveLedgerBipPath(bipPath: string): void {
  activeLedgerBipPath = formatBipPath(bipPath);
}

export function getActiveLedgerBipPath(): string {
  return activeLedgerBipPath;
}

export function getCurrentLedgerSigningPrompt(): LedgerSigningPrompt | null {
  return currentSigningPrompt;
}

export function subscribeLedgerSigningPrompt(
  listener: (prompt: LedgerSigningPrompt | null) => void,
): () => void {
  signingPromptListeners.add(listener);
  listener(currentSigningPrompt);
  return () => {
    signingPromptListeners.delete(listener);
  };
}

function emitLedgerSigningPrompt(
  prompt: LedgerSigningPrompt | null,
  onPromptChange?: (prompt: LedgerSigningPrompt) => void,
): void {
  currentSigningPrompt = prompt;
  if (prompt && onPromptChange) {
    onPromptChange(prompt);
  }
  for (const listener of signingPromptListeners) {
    listener(prompt);
  }
}

/**
 * Normalizes a BIP-44 derivation path for the Ledger Stellar app.
 * Accepts "m/44'/148'/0'" or "44'/148'/0'" and converts to "44'/148'/0'".
 */
export function formatBipPath(inputPath?: string): string {
  if (!inputPath || !inputPath.trim()) return DEFAULT_STELLAR_BIP_PATH;
  let cleaned = inputPath.trim();
  if (cleaned.startsWith("m/")) {
    cleaned = cleaned.slice(2);
  }
  return cleaned;
}

/**
 * Derives BIP-44 path from account index: e.g. index 0 -> "44'/148'/0'"
 */
export function getBipPathForAccount(accountIndex: number): string {
  const safeIndex = Math.max(0, Math.floor(accountIndex));
  return `44'/148'/${safeIndex}'`;
}

/**
 * Categorizes and formats errors from Ledger transport and app interaction:
 * - Device locked (0x6b0c)
 * - Transport disconnect / no device selected
 * - User / app rejection (0x6985)
 * - Stellar app not opened on device (0x6d00)
 */
export function parseLedgerError(err: any): LedgerErrorDetails {
  const errMsg = String(err?.message || err?.name || err || "").toLowerCase();
  const errName = String(err?.name || "").toLowerCase();
  const rawStatusCode = err?.statusCode ?? err?.statusText ?? err?.errorCode;
  const statusCode =
    typeof rawStatusCode === "string" && /^0x[0-9a-f]+$/i.test(rawStatusCode.trim())
      ? parseInt(rawStatusCode.trim(), 16)
      : rawStatusCode;

  // 1. Device locked
  if (
    statusCode === 0x6b0c ||
    statusCode === 27404 ||
    errMsg.includes("locked") ||
    errMsg.includes("device locked") ||
    errMsg.includes("0x6b0c")
  ) {
    return {
      code: "DEVICE_LOCKED",
      friendlyMessage:
        "Your Ledger device is locked. Please unlock it with your PIN code and try again.",
      originalError: err,
    };
  }

  // 2. Transport disconnect / WebHID / WebUSB error (check before generic "cancelled" check)
  if (
    errName.includes("transport") ||
    errName.includes("disconnecteddevice") ||
    errName === "notfounderror" ||
    errName === "notallowederror" ||
    errName === "networkerror" ||
    errName === "securityerror" ||
    errName === "invalidstateerror" ||
    errMsg.includes("no device selected") ||
    errMsg.includes("the device was disconnected") ||
    errMsg.includes("disconnected") ||
    errMsg.includes("cannot open device") ||
    errMsg.includes("failed to open") ||
    errMsg.includes("transporterror") ||
    errMsg.includes("transportopenusercancelled") ||
    errMsg.includes("navigator.hid is not defined") ||
    errMsg.includes("webhid not supported") ||
    errMsg.includes("webhid") ||
    errMsg.includes("navigator.usb is not defined") ||
    errMsg.includes("webusb not supported") ||
    errMsg.includes("webusb") ||
    errMsg.includes("no usb device")
  ) {
    return {
      code: "TRANSPORT_DISCONNECT",
      friendlyMessage:
        "Ledger device was disconnected or WebHID/WebUSB transport permission was canceled. Ensure your USB/Bluetooth is connected.",
      originalError: err,
    };
  }

  // 3. User declined / rejected on device
  if (
    statusCode === 0x6985 ||
    statusCode === 27013 ||
    errMsg.includes("condition of use not satisfied") ||
    errMsg.includes("denied") ||
    errMsg.includes("rejected") ||
    errMsg.includes("cancelled") ||
    errMsg.includes("0x6985")
  ) {
    return {
      code: "USER_REJECTED",
      friendlyMessage: "Transaction or connection request was declined on your Ledger device.",
      originalError: err,
    };
  }

  // 3. Stellar app not opened
  if (
    statusCode === 0x6d00 ||
    statusCode === 0x6e00 ||
    statusCode === 27904 ||
    statusCode === 28160 ||
    errMsg.includes("app not open") ||
    errMsg.includes("cla not supported") ||
    errMsg.includes("ins not supported") ||
    errMsg.includes("0x6d00") ||
    errMsg.includes("0x6e00") ||
    errMsg.includes("stellar app not open")
  ) {
    return {
      code: "APP_NOT_OPEN",
      friendlyMessage: "Please open the official Stellar application on your Ledger device.",
      originalError: err,
    };
  }

  // 4. Blind signing / Hash signing disabled on Ledger device
  if (
    statusCode === 0x6807 ||
    statusCode === 0x6a80 ||
    errMsg.includes("blind signing") ||
    errMsg.includes("hash signing") ||
    errMsg.includes("enable blind signing") ||
    errMsg.includes("blind signing must be enabled")
  ) {
    return {
      code: "BLIND_SIGNING_DISABLED",
      friendlyMessage:
        "Blind signing is disabled on your Ledger device. Please enable 'Blind signing' or 'Hash signing' in the Stellar app settings on your device.",
      originalError: err,
    };
  }

  // 6. Transaction approval timeout
  if (
    statusCode === "TIMEOUT" ||
    statusCode === "ETIMEDOUT" ||
    errMsg.includes("approval timed out")
  ) {
    return {
      code: "TRANSACTION_TIMEOUT",
      friendlyMessage:
        "Approval timed out on your Ledger device. Please verify and confirm the transaction promptly.",
      originalError: err,
    };
  }

  // Generic fallback
  return {
    code: "UNKNOWN_LEDGER_ERROR",
    friendlyMessage: err?.message || "Failed to communicate with Ledger hardware wallet.",
    originalError: err,
  };
}

/**
 * Checks if WebHID is supported in the current browser environment.
 */
export async function isWebHIDSupported(): Promise<boolean> {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  try {
    return "hid" in navigator && typeof (navigator as any).hid?.requestDevice === "function";
  } catch {
    return false;
  }
}

/**
 * Checks if WebUSB is supported in the current browser environment.
 */
export async function isWebUSBSupported(): Promise<boolean> {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  try {
    return "usb" in navigator && typeof (navigator as any).usb?.requestDevice === "function";
  } catch {
    return false;
  }
}

/**
 * Checks overall browser hardware transport support (WebHID and WebUSB).
 */
export async function isHardwareTransportSupported(): Promise<{ hid: boolean; usb: boolean }> {
  const [hid, usb] = await Promise.all([isWebHIDSupported(), isWebUSBSupported()]);
  return { hid, usb };
}

/**
 * Connects to a Ledger Nano S/X/Plus via WebHID/WebUSB and retrieves the Stellar public key.
 */
export async function connectLedgerDevice(
  bipPath: string = DEFAULT_STELLAR_BIP_PATH,
): Promise<LedgerDeviceInfo> {
  const normalizedPath = formatBipPath(bipPath);

  const hidSupported = await isWebHIDSupported();
  const usbSupported = await isWebUSBSupported();
  if (!hidSupported && !usbSupported) {
    if (typeof window !== "undefined" && Boolean((window as any).__MOCK_LEDGER__)) {
      const mockKeypair = Keypair.random();
      setActiveLedgerBipPath(normalizedPath);
      return {
        address: mockKeypair.publicKey(),
        bipPath: normalizedPath,
        appVersion: "2.5.0",
      };
    }
    throw new Error(
      "WebHID and WebUSB are not supported on this browser. Please use Chrome, Brave, or Edge on Desktop.",
    );
  }

  let transport: any = null;
  try {
    transport = await TransportWebHID.create();
    const app = new StrApp(transport);

    // Fetch Stellar app configuration and public key
    const versionConfig = await app.getAppConfiguration().catch(() => null);
    const pubKeyResult = await app.getPublicKey(normalizedPath, false);

    if (!pubKeyResult || !pubKeyResult.rawPublicKey) {
      throw new Error("Ledger returned an empty public key response.");
    }

    const stellarAddress = StrKey.encodeEd25519PublicKey(pubKeyResult.rawPublicKey);
    setActiveLedgerBipPath(normalizedPath);

    return {
      address: stellarAddress,
      bipPath: normalizedPath,
      appVersion: versionConfig?.version || "Ready",
    };
  } catch (err: unknown) {
    const parsed = parseLedgerError(err);
    throw new Error(parsed.friendlyMessage, { cause: err });
  } finally {
    if (transport) {
      try {
        await transport.close();
      } catch {
        // Ignore transport close cleanup errors
      }
    }
  }
}

/**
 * Prepares and extracts transaction details (Soroban contract ID & transaction hash)
 * for user verification on the physical Ledger device screen.
 * Detects contract operations requiring Blind Signing on Ledger devices.
 */
export function extractLedgerVerificationDetails(
  preparedXdr: string,
  networkPassphrase: string = STELLAR_CONFIG.networkPassphrase,
): LedgerVerificationDetails {
  try {
    const tx = TransactionBuilder.fromXDR(preparedXdr, networkPassphrase);
    const hashBytes = tx.hash();
    const txHash = Array.from(hashBytes)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

    let contractId: string | null = null;
    let operationType = "Transaction";
    let functionName: string | null = null;
    let authEntriesCount = 0;

    if (tx.operations && tx.operations.length > 0) {
      const firstOp: any = tx.operations[0];
      operationType = firstOp.type || "Soroban Operation";
      if (Array.isArray(firstOp.auth)) {
        authEntriesCount = firstOp.auth.length;
      }
      if (firstOp.func || firstOp.type === "invokeHostFunction") {
        contractId = firstOp.contractId || null;
        try {
          const invokeArgs =
            typeof firstOp.func?.invokeContract === "function"
              ? firstOp.func.invokeContract()
              : typeof firstOp.func?.value === "function"
                ? firstOp.func.value()
                : firstOp.func?.value;
          const scAddr =
            typeof invokeArgs?.contractAddress === "function"
              ? invokeArgs.contractAddress()
              : invokeArgs?.contractAddress;
          if (!contractId && scAddr) {
            contractId = Address.fromScAddress(scAddr).toString();
          }
          const fnVal =
            typeof invokeArgs?.functionName === "function"
              ? invokeArgs.functionName()
              : invokeArgs?.functionName;
          if (fnVal !== undefined && fnVal !== null) {
            functionName = fnVal.toString();
          }
        } catch {
          // Fall back to configured contract ID if XDR host function inspection fails
        }
        contractId = contractId || STELLAR_CONFIG.contractId;
      }
    }

    const hasSorobanAuthEntries = authEntriesCount > 0;
    const isSoroban = Boolean(
      contractId ||
      hasSorobanAuthEntries ||
      operationType.toLowerCase().includes("soroban") ||
      operationType.toLowerCase().includes("invoke"),
    );

    const requiresBlindSigning = isSoroban;
    const blindSigningWarning = requiresBlindSigning
      ? "This transaction invokes a Soroban smart contract. Ensure 'Blind signing' or 'Hash signing' is enabled in your Ledger Stellar app settings to review and approve on device."
      : null;

    return {
      txHash,
      contractId: contractId || STELLAR_CONFIG.contractId,
      operationType,
      functionName,
      authEntriesCount,
      hasSorobanAuthEntries,
      requiresBlindSigning,
      blindSigningWarning,
    };
  } catch {
    return {
      txHash: "Unknown",
      contractId: STELLAR_CONFIG.contractId,
      operationType: "Soroban Invocation",
      functionName: null,
      authEntriesCount: 0,
      hasSorobanAuthEntries: false,
      requiresBlindSigning: true,
      blindSigningWarning:
        "This transaction invokes a Soroban smart contract. Ensure 'Blind signing' or 'Hash signing' is enabled in your Ledger Stellar app settings.",
    };
  }
}

/**
 * Verifies a signed Stellar / Soroban XDR transaction envelope before submitting to Soroban RPC.
 * Ensures the envelope is parseable, contains at least one valid 64-byte signature, and when
 * an expected signer public key is provided, cryptographically verifies the Ed25519 signature.
 */
export function verifySignedLedgerEnvelope(
  signedXdr: string,
  networkPassphrase: string = STELLAR_CONFIG.networkPassphrase,
  expectedSignerPublicKey?: string,
): LedgerEnvelopeVerificationResult {
  if (!signedXdr || !signedXdr.trim()) {
    return {
      valid: false,
      signatureCount: 0,
      error: "Signed XDR envelope is empty.",
    };
  }

  let tx: ReturnType<typeof TransactionBuilder.fromXDR>;
  try {
    tx = TransactionBuilder.fromXDR(signedXdr, networkPassphrase);
  } catch (err: unknown) {
    return {
      valid: false,
      signatureCount: 0,
      error: `Invalid signed XDR envelope: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const signatures = tx.signatures ?? [];
  if (signatures.length === 0) {
    return {
      valid: false,
      signatureCount: 0,
      error: "Signed XDR envelope contains no signatures.",
    };
  }

  const txHashBuffer = tx.hash();
  const txHash = Array.from(txHashBuffer)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  const unwrapBytes = (raw: any): Uint8Array | undefined => {
    const resolved = typeof raw === "function" ? raw() : raw;
    if (!resolved) return undefined;
    if (resolved instanceof Uint8Array) return resolved;
    if (resolved.value instanceof Uint8Array) return resolved.value;
    return undefined;
  };
  const getHint = (sig: any): Uint8Array | undefined => unwrapBytes(sig.hint);
  const getSigBytes = (sig: any): Uint8Array | undefined => unwrapBytes(sig.signature);

  for (const sig of signatures) {
    const hint = getHint(sig);
    const sigBytes = getSigBytes(sig);
    if (!hint || hint.length !== 4 || !sigBytes || sigBytes.length !== 64) {
      return {
        valid: false,
        signatureCount: signatures.length,
        txHash,
        error: "Signed XDR envelope contains a malformed signature.",
      };
    }
  }

  if (expectedSignerPublicKey) {
    if (!StrKey.isValidEd25519PublicKey(expectedSignerPublicKey)) {
      return {
        valid: false,
        signatureCount: signatures.length,
        txHash,
        error: "Expected Ledger signer public key is invalid.",
      };
    }
    const keypair = Keypair.fromPublicKey(expectedSignerPublicKey);
    const hasValidSignature = signatures.some((sig) => {
      const sigBytes = getSigBytes(sig);
      return Boolean(sigBytes && keypair.verify(txHashBuffer, Buffer.from(sigBytes)));
    });
    if (!hasValidSignature) {
      return {
        valid: false,
        signatureCount: signatures.length,
        txHash,
        error: "Ledger signature failed cryptographic verification against transaction hash.",
      };
    }
  }

  return {
    valid: true,
    signatureCount: signatures.length,
    txHash,
  };
}

/**
 * Signs a prepared Stellar / Soroban transaction using a Ledger Hardware Wallet.
 * Supports configurable approval timeout, step-by-step confirmation prompts,
 * envelope verification, and translates Ledger hardware errors.
 */
export async function signLedgerTransaction(
  preparedXdr: string,
  bipPath: string = DEFAULT_STELLAR_BIP_PATH,
  networkPassphrase: string = STELLAR_CONFIG.networkPassphrase,
  timeoutMs: number = 60000,
  options?: LedgerSignOptions,
): Promise<string> {
  const normalizedPath = formatBipPath(bipPath);
  const hidSupported = await isWebHIDSupported();
  const usbSupported = await isWebUSBSupported();
  const details = extractLedgerVerificationDetails(preparedXdr, networkPassphrase);

  if (!hidSupported && !usbSupported) {
    if (typeof window !== "undefined" && Boolean((window as any).__MOCK_LEDGER__)) {
      const tx = TransactionBuilder.fromXDR(preparedXdr, networkPassphrase);
      const mockSigner = Keypair.random();
      tx.sign(mockSigner);
      return tx.toXDR();
    }
    throw new Error(
      "WebHID and WebUSB are not supported on this browser. Please use Chrome, Brave, or Edge on Desktop.",
    );
  }

  const confirmationSteps = [
    "Ensure your Ledger is unlocked and the Stellar app is open.",
    ...(details.requiresBlindSigning
      ? ["Enable Blind signing / Hash signing in Stellar app settings if prompted."]
      : []),
    ...(details.hasSorobanAuthEntries
      ? [`Review ${details.authEntriesCount} Soroban auth entry(s) on your device.`]
      : []),
    "Press both buttons on your Ledger device to Confirm and sign.",
  ];

  let transport: any = null;
  const executeSigning = async () => {
    try {
      emitLedgerSigningPrompt(
        {
          step: "connecting",
          title: "Connecting to Ledger device",
          message: "Opening WebHID/WebUSB transport to your Ledger hardware wallet...",
          steps: confirmationSteps,
          details,
        },
        options?.onPromptChange,
      );

      transport = await TransportWebHID.create();
      const app = new StrApp(transport);

      const tx = TransactionBuilder.fromXDR(preparedXdr, networkPassphrase);

      emitLedgerSigningPrompt(
        {
          step: "awaiting_confirmation",
          title: "Confirm on Ledger device",
          message: details.requiresBlindSigning
            ? "Review the Soroban transaction hash and confirm on your Ledger device."
            : "Review the transaction details and confirm on your Ledger device.",
          steps: confirmationSteps,
          details,
        },
        options?.onPromptChange,
      );

      const signatureBuffer = await app.signTransaction(
        normalizedPath,
        Buffer.from(tx.signatureBase()),
      );

      const pubKeyResult = await app.getPublicKey(normalizedPath, false);
      if (!pubKeyResult || !pubKeyResult.rawPublicKey) {
        throw new Error("Ledger returned an empty public key response.");
      }
      const publicKey = StrKey.encodeEd25519PublicKey(pubKeyResult.rawPublicKey);

      emitLedgerSigningPrompt(
        {
          step: "verifying_signature",
          title: "Verifying signed XDR envelope",
          message: "Validating hardware signature before Soroban RPC submission...",
          steps: confirmationSteps,
          details,
        },
        options?.onPromptChange,
      );

      // Attach signature to Stellar transaction envelope
      const signatureBase64 = Buffer.from(signatureBuffer.signature).toString("base64");
      tx.addSignature(publicKey, signatureBase64);
      const signedXdr = tx.toXDR();

      const verification = verifySignedLedgerEnvelope(signedXdr, networkPassphrase, publicKey);
      if (!verification.valid) {
        throw new Error(
          verification.error || "Ledger signature verification failed before Soroban submission.",
        );
      }

      emitLedgerSigningPrompt(
        {
          step: "completed",
          title: "Signature verified",
          message: "Ledger signature attached and verified.",
          steps: confirmationSteps,
          details,
        },
        options?.onPromptChange,
      );

      return signedXdr;
    } catch (err: unknown) {
      const parsed = parseLedgerError(err);
      emitLedgerSigningPrompt(
        {
          step: "failed",
          title: "Ledger signing failed",
          message: parsed.friendlyMessage,
          steps: confirmationSteps,
          details,
        },
        options?.onPromptChange,
      );
      throw new Error(parsed.friendlyMessage, { cause: err });
    } finally {
      if (transport) {
        try {
          await transport.close();
        } catch {
          // Ignore close errors
        }
      }
    }
  };

  if (timeoutMs > 0 && timeoutMs < Infinity) {
    let timer: any;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(async () => {
        if (transport) {
          try {
            await transport.close();
          } catch {
            // Ignore close errors on timeout
          }
        }
        const timeoutErr = new Error(
          "Approval timed out on your Ledger device. Please verify and confirm the transaction promptly.",
        );
        (timeoutErr as any).statusCode = "TIMEOUT";
        reject(timeoutErr);
      }, timeoutMs);
    });

    try {
      return await Promise.race([executeSigning(), timeoutPromise]);
    } finally {
      clearTimeout(timer);
    }
  }

  return await executeSigning();
}
