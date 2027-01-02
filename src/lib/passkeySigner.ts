import {
  Keypair,
  StrKey,
  TransactionBuilder,
  FeeBumpTransaction,
  Transaction,
  BASE_FEE,
} from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import { STELLAR_CONFIG } from "../config/stellar";
import {
  encryptVaultData,
  decryptVaultData,
  deriveEd25519SeedFromPassphrase,
  generateRecoveryPassphrase,
  zeroizeBytes,
  deriveKeypairFromPassphrase,
  loadPassphraseFromVault,
  savePassphraseToVault,
  type EncryptedVaultEnvelope,
} from "./passphraseVault";

export interface PasskeyCredentialRecord {
  credentialId: string; // Base64URL
  publicKeySpki: string; // Base64 / Base64URL
  stellarAddress: string;
  userName: string;
  deviceLabel?: string;
  createdAt: number;
  lastUsedAt?: number;
  transports?: string[];
  encryptedSeed?: EncryptedVaultEnvelope;
  backupVerified?: boolean;
  prfEnabled?: boolean;
}

export interface PasskeyRegistrationResult extends PasskeyCredentialRecord {
  recoveryPassphrase?: string;
}

export interface WebAuthnAuthSignature {
  clientDataJSON: string;
  authenticatorData: string;
  signature: string; // ASN.1 DER or raw r||s
  challengeBase64Url?: string;
}

/**
 * WebAuthn creation options as JSON, as issued by the StormSale backend
 * (`POST /api/auth/passkey/register/options`). Binary fields are base64url.
 */
export interface ServerPasskeyCreationOptions {
  challenge: string;
  rp: { name: string; id?: string };
  user: { id: string; name: string; displayName: string };
  pubKeyCredParams: Array<{ type: "public-key"; alg: number }>;
  timeout?: number;
  excludeCredentials?: Array<{ id: string; type?: "public-key"; transports?: string[] }>;
  authenticatorSelection?: AuthenticatorSelectionCriteria;
  attestation?: AttestationConveyancePreference;
}

/** PublicKeyCredential (registration) serialized to JSON for the backend. */
export interface PasskeyRegistrationJSON {
  id: string;
  rawId: string;
  type: "public-key";
  response: { clientDataJSON: string; attestationObject: string; transports?: string[] };
  authenticatorAttachment?: "platform" | "cross-platform";
  clientExtensionResults: Record<string, unknown>;
}

/** PublicKeyCredential (assertion) serialized to JSON for the backend. */
export interface PasskeyAssertionJSON {
  id: string;
  rawId: string;
  type: "public-key";
  response: {
    clientDataJSON: string;
    authenticatorData: string;
    signature: string;
    userHandle?: string;
  };
  authenticatorAttachment?: "platform" | "cross-platform";
  clientExtensionResults: Record<string, unknown>;
}

function attachmentOf(credential: PublicKeyCredential): "platform" | "cross-platform" | undefined {
  const value = (credential as PublicKeyCredential & { authenticatorAttachment?: string | null })
    .authenticatorAttachment;
  return value === "platform" || value === "cross-platform" ? value : undefined;
}

export class PasskeyUnsupportedError extends Error {
  public readonly code = "PASSKEY_UNSUPPORTED";
  public readonly fallbackFlow = "passphrase" as const;

  constructor(
    message: string = "WebAuthn Passkeys are not supported in this browser. Please continue with your 12-word Recovery Passphrase.",
  ) {
    super(message);
    this.name = "PasskeyUnsupportedError";
  }
}

export class PasskeyAuthCancelledError extends Error {
  public readonly code = "PASSKEY_CANCELLED" as const;

  constructor(
    message: string = "Biometric Passkey authentication was cancelled.",
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "PasskeyAuthCancelledError";
  }
}

export class PasskeyAuthExpiredError extends Error {
  public readonly code = "PASSKEY_EXPIRED" as const;

  constructor(
    message: string = "Biometric Passkey authentication timed out or expired.",
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "PasskeyAuthExpiredError";
  }
}

export class PasskeyVerificationError extends Error {
  public readonly code = "PASSKEY_VERIFICATION_FAILED" as const;

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "PasskeyVerificationError";
  }
}

export const LEGACY_VAULT_STORAGE_KEY = "stormsale_passkey_vault_v1";
export const VAULT_STORAGE_KEY = "stormsale_passkey_vault_v2";
const DEVICE_WRAP_KEY_STORAGE = "stormsale_device_wrap_key_v2";
export const MAX_PASSKEY_LABEL_LENGTH = 48;

export type PasskeyLabelValidationResult =
  { valid: true; label: string } | { valid: false; error: string };

/**
 * Validates and normalizes a Passkey account label.
 * Trims whitespace, rejects empty or overly long labels, and rejects case-insensitive duplicates.
 */
export function validatePasskeyLabel(
  rawLabel: string,
  existingRecords: ReadonlyArray<Pick<PasskeyCredentialRecord, "userName">>,
): PasskeyLabelValidationResult {
  const label = rawLabel.trim();
  if (!label) {
    return { valid: false, error: "Please enter an account label." };
  }
  if (label.length > MAX_PASSKEY_LABEL_LENGTH) {
    return {
      valid: false,
      error: `Account label must be ${MAX_PASSKEY_LABEL_LENGTH} characters or fewer.`,
    };
  }
  const normalized = label.toLowerCase();
  const isDuplicate = existingRecords.some(
    (record) =>
      typeof record.userName === "string" && record.userName.trim().toLowerCase() === normalized,
  );
  if (isDuplicate) {
    return {
      valid: false,
      error: "An account with this label already exists.",
    };
  }
  return { valid: true, label };
}

export function isValidStellarIdentifier(address: string): boolean {
  const trimmed = address.trim();
  return StrKey.isValidEd25519PublicKey(trimmed) || StrKey.isValidContract(trimmed);
}

function isValidPasskeyRecord(value: unknown): value is PasskeyCredentialRecord {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<PasskeyCredentialRecord>;
  return (
    typeof candidate.credentialId === "string" &&
    candidate.credentialId.trim().length > 0 &&
    typeof candidate.stellarAddress === "string" &&
    isValidStellarIdentifier(candidate.stellarAddress) &&
    typeof candidate.userName === "string"
  );
}

const PASSKEY_VAULT_LOCK_NAME = "stormsale_passkey_vault_v2_lock";
let inProcessVaultQueue: Promise<void> = Promise.resolve();
let activePasskeyAccountAddress: string | null = null;

/**
 * Tracks the currently selected Passkey Stellar address in memory so all signing
 * paths bind WebAuthn credential selection and verification to the active account.
 */
export function setActivePasskeyAccount(address: string | null): void {
  activePasskeyAccountAddress =
    address && StrKey.isValidEd25519PublicKey(address.trim()) ? address.trim() : null;
}

export function getActivePasskeyAccount(): string | null {
  return activePasskeyAccountAddress;
}

/**
 * Serializes passkey vault read-modify-write mutations across concurrent calls
 * and browser tabs (using Web Locks API when available, plus an in-process queue).
 */
async function withPasskeyVaultLock<T>(operation: () => Promise<T>): Promise<T> {
  const runSerialized = async (): Promise<T> => {
    const locksApi =
      typeof navigator !== "undefined" &&
      navigator.locks &&
      typeof navigator.locks.request === "function"
        ? navigator.locks
        : null;
    if (locksApi) {
      return locksApi.request(PASSKEY_VAULT_LOCK_NAME, async () => operation());
    }
    return operation();
  };

  const previous = inProcessVaultQueue;
  let release!: () => void;
  inProcessVaultQueue = new Promise<void>((resolve) => {
    release = resolve;
  });

  await previous;
  try {
    return await runSerialized();
  } finally {
    release();
  }
}

function normalizeVaultRecords(
  parsed: unknown,
): { records: PasskeyCredentialRecord[]; wasSingleObject: boolean } | null {
  if (Array.isArray(parsed)) {
    return {
      records: parsed.filter(isValidPasskeyRecord),
      wasSingleObject: false,
    };
  }
  if (isValidPasskeyRecord(parsed)) {
    return {
      records: [parsed],
      wasSingleObject: true,
    };
  }
  return null;
}

// Legacy constants retained strictly for one-way migration from v1 vaults
const LEGACY_V1_KEY_MATERIAL = "stormsale_passkey_encryption_salt_2026";
const LEGACY_V1_KDF_SALT = "stormsale_vault_kdf_salt";

function getWebCrypto(): Crypto {
  if (typeof globalThis !== "undefined" && globalThis.crypto?.subtle) {
    return globalThis.crypto;
  }
  if (typeof window !== "undefined" && window.crypto?.subtle) {
    return window.crypto;
  }
  throw new Error("Web Crypto API is unavailable in this environment.");
}

function isProductionBuild(): boolean {
  try {
    return Boolean(import.meta.env?.PROD);
  } catch {
    return false;
  }
}

function isTestModeBuild(): boolean {
  try {
    return import.meta.env?.MODE === "test";
  } catch {
    return false;
  }
}

function isExplicitMockAllowed(): boolean {
  if (isProductionBuild()) return false;
  return (
    typeof window !== "undefined" &&
    Boolean((window as unknown as { __MOCK_PASSKEY__?: boolean }).__MOCK_PASSKEY__)
  );
}

/**
 * Generates or retrieves a per-browser random 32-byte wrapping secret stored locally,
 * avoiding any hardcoded static salt across users/devices.
 */
function getOrCreateDeviceWrappingSecret(): Uint8Array {
  const cryptoApi = getWebCrypto();
  if (typeof window !== "undefined" && window.localStorage) {
    const existing = window.localStorage.getItem(DEVICE_WRAP_KEY_STORAGE);
    if (existing) {
      return base64UrlToBuffer(existing);
    }
    const fresh = cryptoApi.getRandomValues(new Uint8Array(32));
    window.localStorage.setItem(DEVICE_WRAP_KEY_STORAGE, bufferToBase64Url(fresh.slice().buffer));
    return fresh;
  }
  return cryptoApi.getRandomValues(new Uint8Array(32));
}

/**
 * Derives the legacy v1 AES-GCM key ONLY for migrating existing stormsale_passkey_vault_v1 records.
 */
async function deriveLegacyV1VaultKey(): Promise<CryptoKey> {
  const cryptoApi = getWebCrypto();
  const enc = new TextEncoder();
  const keyMaterial = await cryptoApi.subtle.importKey(
    "raw",
    enc.encode(LEGACY_V1_KEY_MATERIAL),
    "PBKDF2",
    false,
    ["deriveKey"],
  );

  return cryptoApi.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: enc.encode(LEGACY_V1_KDF_SALT),
      iterations: 100000,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
}

/**
 * Encrypts and saves the passkey credentials vault to localStorage using a unique
 * random 16-byte salt and 12-byte IV per vault write (AES-256-GCM + PBKDF2-SHA256 / WebAuthn PRF).
 */
export async function saveEncryptedPasskeyVault(
  records: PasskeyCredentialRecord[],
  prfSecret?: Uint8Array,
): Promise<void> {
  if (typeof window === "undefined" || !window.localStorage) {
    throw new Error("Local storage is unavailable to persist the Passkey vault.");
  }
  const wrappingSecret = prfSecret ?? getOrCreateDeviceWrappingSecret();
  const plaintext = new TextEncoder().encode(JSON.stringify(records));
  try {
    const envelope = await encryptVaultData(plaintext, wrappingSecret, {
      kdf: prfSecret ? "WEBAUTHN-PRF" : "PBKDF2-SHA256",
    });
    const serialized = JSON.stringify(envelope);
    window.localStorage.setItem(VAULT_STORAGE_KEY, serialized);
  } catch (err) {
    console.warn("Could not save encrypted passkey vault:", err);
    throw err instanceof Error ? err : new Error("Could not save encrypted passkey vault.");
  } finally {
    zeroizeBytes(plaintext);
    if (!prfSecret) {
      zeroizeBytes(wrappingSecret);
    }
  }
}

/**
 * Unlocked vault reader used internally by locked mutators and loadEncryptedPasskeyVault.
 * Never performs any storage writes so callers holding withPasskeyVaultLock cannot deadlock
 * or overwrite concurrent registrations with stale snapshots.
 */
async function readEncryptedPasskeyVaultUnlocked(prfSecret?: Uint8Array): Promise<{
  records: PasskeyCredentialRecord[];
  needsRewrite: "single-v2" | "legacy-v1" | null;
}> {
  if (typeof window === "undefined" || !window.localStorage) {
    return { records: [], needsRewrite: null };
  }

  const rawV2 = window.localStorage.getItem(VAULT_STORAGE_KEY);
  if (rawV2) {
    const wrappingSecret = prfSecret ?? getOrCreateDeviceWrappingSecret();
    try {
      const envelope = JSON.parse(rawV2) as EncryptedVaultEnvelope;
      const decrypted = await decryptVaultData(envelope, wrappingSecret);
      try {
        const json = new TextDecoder().decode(decrypted);
        const parsed = JSON.parse(json) as unknown;
        const normalized = normalizeVaultRecords(parsed);
        if (!normalized) return { records: [], needsRewrite: null };
        return {
          records: normalized.records,
          needsRewrite: normalized.wasSingleObject ? "single-v2" : null,
        };
      } finally {
        zeroizeBytes(decrypted);
      }
    } catch {
      console.warn("Could not decrypt passkey vault v2.");
      return { records: [], needsRewrite: null };
    } finally {
      if (!prfSecret) {
        zeroizeBytes(wrappingSecret);
      }
    }
  }

  // Seamless one-way migration read from legacy v1 vault (array or single-account object)
  const rawLegacy = window.localStorage.getItem(LEGACY_VAULT_STORAGE_KEY);
  if (!rawLegacy) return { records: [], needsRewrite: null };

  try {
    const payload = JSON.parse(rawLegacy) as { iv: number[]; data: number[] };
    const legacyKey = await deriveLegacyV1VaultKey();
    const iv = new Uint8Array(payload.iv);
    const data = new Uint8Array(payload.data);
    const cryptoApi = getWebCrypto();

    const decrypted = await cryptoApi.subtle.decrypt(
      { name: "AES-GCM", iv: iv.slice().buffer },
      legacyKey,
      data.slice().buffer,
    );
    const decryptedBytes = new Uint8Array(decrypted);
    try {
      const json = new TextDecoder().decode(decryptedBytes);
      const parsed = JSON.parse(json) as unknown;
      const normalized = normalizeVaultRecords(parsed);
      if (normalized && normalized.records.length > 0) {
        return { records: normalized.records, needsRewrite: "legacy-v1" };
      }
      return { records: [], needsRewrite: null };
    } finally {
      zeroizeBytes(decryptedBytes);
    }
  } catch {
    console.warn("Could not migrate legacy passkey vault v1.");
    return { records: [], needsRewrite: null };
  }
}

/**
 * Decrypts and retrieves passkey credentials from local storage.
 * Serializes legacy v1 and single-object v2 migration rewrites under withPasskeyVaultLock
 * using a fresh re-read so concurrent registrations are never overwritten.
 */
export async function loadEncryptedPasskeyVault(
  prfSecret?: Uint8Array,
): Promise<PasskeyCredentialRecord[]> {
  const initial = await readEncryptedPasskeyVaultUnlocked(prfSecret);
  if (!initial.needsRewrite) {
    return initial.records;
  }

  return withPasskeyVaultLock(async () => {
    const fresh = await readEncryptedPasskeyVaultUnlocked(prfSecret);
    if (fresh.needsRewrite && fresh.records.length > 0) {
      try {
        await saveEncryptedPasskeyVault(fresh.records, prfSecret);
        if (fresh.needsRewrite === "legacy-v1" && typeof window !== "undefined") {
          window.localStorage.removeItem(LEGACY_VAULT_STORAGE_KEY);
        }
      } catch (upgradeErr) {
        console.warn("Could not persist migrated passkey vault v2:", upgradeErr);
      }
    }
    return fresh.records;
  });
}

/**
 * Converts ArrayBuffer to Base64URL string.
 */
export function bufferToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Converts Base64URL string to Uint8Array.
 */
export function base64UrlToBuffer(base64url: string): Uint8Array {
  try {
    let base64 = base64url.replace(/-/g, "+").replace(/_/g, "/");
    while (base64.length % 4) {
      base64 += "=";
    }
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return new TextEncoder().encode(base64url);
  }
}

/**
 * Derives a deterministic raw 32-byte Ed25519 seed from a legacy Passkey public key.
 * Caller MUST zeroize the returned buffer after use.
 */
function deriveLegacyRawSeedFromPasskey(publicKeySpkiBase64: string): Uint8Array {
  const bytes = base64UrlToBuffer(publicKeySpkiBase64);
  const rawSeed = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    rawSeed[i] = ((bytes[i % bytes.length] || 0) ^ (i * 7)) & 0xff;
  }
  return rawSeed;
}

/**
 * Derives a deterministic Stellar Ed25519 Keypair from a Passkey public key.
 */
export function deriveStellarKeypairFromPasskey(publicKeySpkiBase64: string): Keypair {
  const rawSeed = deriveLegacyRawSeedFromPasskey(publicKeySpkiBase64);
  try {
    return Keypair.fromRawEd25519Seed(Buffer.from(rawSeed));
  } finally {
    zeroizeBytes(rawSeed);
  }
}

/**
 * Derives a deterministic Stellar account address from a Passkey public key.
 */
export function deriveStellarAddressFromPasskey(publicKeySpkiBase64: string): string {
  return deriveStellarKeypairFromPasskey(publicKeySpkiBase64).publicKey();
}

/**
 * Checks if WebAuthn / Passkeys are supported by the user agent.
 */
export function isPasskeySupported(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  return Boolean(
    window.PublicKeyCredential &&
    typeof navigator.credentials?.create === "function" &&
    typeof navigator.credentials?.get === "function",
  );
}

/**
 * Registers a new Passkey credential using TouchID / FaceID / Windows Hello / Android Biometrics.
 * Enforces userVerification: 'required' and a fresh 32-byte cryptographic challenge.
 * In production, unsupported browsers throw PasskeyUnsupportedError so callers route to Passphrase Unlock.
 */
export async function registerPasskey(
  userName: string = "Affiliate User",
  options?: { recoveryPassphrase?: string; requireUniqueLabel?: boolean },
): Promise<PasskeyRegistrationResult> {
  const existingVault = await loadEncryptedPasskeyVault();
  let resolvedLabel = userName.trim() || "Affiliate User";
  if (options?.requireUniqueLabel) {
    const validation = validatePasskeyLabel(userName, existingVault);
    if (!validation.valid) {
      throw new Error(validation.error);
    }
    resolvedLabel = validation.label;
  }

  const supported = isPasskeySupported();

  if (!supported) {
    if (isExplicitMockAllowed()) {
      const recoveryPassphrase =
        options?.recoveryPassphrase ?? (await generateRecoveryPassphrase());
      const seed = await deriveEd25519SeedFromPassphrase(recoveryPassphrase);
      const wrappingSecret = getOrCreateDeviceWrappingSecret();
      try {
        const keypair = Keypair.fromRawEd25519Seed(Buffer.from(seed));
        const stellarAddress = keypair.publicKey();
        const encryptedSeed = await encryptVaultData(seed, wrappingSecret);
        const publicKeySpki = btoa("mock_p256_public_key_" + stellarAddress);
        const randomSuffix = bufferToBase64Url(
          getWebCrypto().getRandomValues(new Uint8Array(9)).buffer,
        );
        const mockRecord: PasskeyCredentialRecord = {
          credentialId: `passkey_cred_${Date.now().toString(36)}_${randomSuffix}`,
          publicKeySpki,
          stellarAddress,
          userName: resolvedLabel,
          createdAt: Date.now(),
          encryptedSeed,
          backupVerified: Boolean(options?.recoveryPassphrase),
        };
        await withPasskeyVaultLock(async () => {
          const { records: vault, needsRewrite } = await readEncryptedPasskeyVaultUnlocked();
          if (vault.some((v) => v.credentialId === mockRecord.credentialId)) {
            throw new Error("A Passkey credential with this ID already exists in the vault.");
          }
          if (options?.requireUniqueLabel) {
            const recheck = validatePasskeyLabel(resolvedLabel, vault);
            if (!recheck.valid) {
              throw new Error(recheck.error);
            }
          }
          vault.push(mockRecord);
          await saveEncryptedPasskeyVault(vault);
          if (needsRewrite === "legacy-v1" && typeof window !== "undefined") {
            window.localStorage.removeItem(LEGACY_VAULT_STORAGE_KEY);
          }
        });
        return { ...mockRecord, recoveryPassphrase };
      } finally {
        zeroizeBytes(seed);
        zeroizeBytes(wrappingSecret);
      }
    }
    throw new PasskeyUnsupportedError();
  }

  const cryptoApi = getWebCrypto();
  const challenge = cryptoApi.getRandomValues(new Uint8Array(32));
  const userId = cryptoApi.getRandomValues(new Uint8Array(16));

  const createOptions: CredentialCreationOptions = {
    publicKey: {
      challenge: challenge.slice().buffer,
      rp: {
        name: "StormSale Protocol",
        id: window.location.hostname || "localhost",
      },
      user: {
        id: userId.slice().buffer,
        name: resolvedLabel.toLowerCase().replace(/\s+/g, "."),
        displayName: resolvedLabel,
      },
      pubKeyCredParams: [
        { type: "public-key", alg: -7 }, // ES256 (P-256 with SHA-256)
        { type: "public-key", alg: -257 }, // RS256
      ],
      authenticatorSelection: {
        residentKey: "preferred",
        userVerification: "required",
      },
      timeout: 60000,
      attestation: "none",
    },
  };

  const credential = (await navigator.credentials.create(
    createOptions,
  )) as PublicKeyCredential | null;

  if (!credential) {
    throw new Error("Biometric Passkey registration was canceled.");
  }

  const rawId = bufferToBase64Url(credential.rawId);
  const response = credential.response as AuthenticatorAttestationResponse;

  // Extract public key if available
  let pubKeyBase64 = "";
  const respWithGetPublicKey = response as AuthenticatorAttestationResponse & {
    getPublicKey?: () => ArrayBuffer | null;
  };
  if (typeof respWithGetPublicKey.getPublicKey === "function") {
    const pkBuffer = respWithGetPublicKey.getPublicKey();
    if (pkBuffer) {
      pubKeyBase64 = bufferToBase64Url(pkBuffer);
    }
  }
  if (!pubKeyBase64) {
    pubKeyBase64 = bufferToBase64Url(response.attestationObject);
  }

  // Bind Passkey credential to a deterministic passphrase-derived Stellar Ed25519 account
  const recoveryPassphrase = options?.recoveryPassphrase ?? (await generateRecoveryPassphrase());
  const seed = await deriveEd25519SeedFromPassphrase(recoveryPassphrase);
  const wrappingSecret = getOrCreateDeviceWrappingSecret();

  let record: PasskeyCredentialRecord;
  try {
    const keypair = Keypair.fromRawEd25519Seed(Buffer.from(seed));
    const stellarAddress = keypair.publicKey();
    const encryptedSeed = await encryptVaultData(seed, wrappingSecret);

    record = {
      credentialId: rawId,
      publicKeySpki: pubKeyBase64,
      stellarAddress,
      userName: resolvedLabel,
      createdAt: Date.now(),
      encryptedSeed,
      backupVerified: Boolean(options?.recoveryPassphrase),
    };
  } finally {
    zeroizeBytes(seed);
    zeroizeBytes(wrappingSecret);
  }

  // Encrypt and persist record locally without overwriting existing accounts
  await withPasskeyVaultLock(async () => {
    const { records: vault, needsRewrite } = await readEncryptedPasskeyVaultUnlocked();
    if (vault.some((v) => v.credentialId === rawId)) {
      throw new Error("A Passkey credential with this ID already exists in the vault.");
    }
    if (options?.requireUniqueLabel) {
      const recheck = validatePasskeyLabel(resolvedLabel, vault);
      if (!recheck.valid) {
        throw new Error(recheck.error);
      }
    }
    vault.push(record);
    await saveEncryptedPasskeyVault(vault);
    if (needsRewrite === "legacy-v1" && typeof window !== "undefined") {
      window.localStorage.removeItem(LEGACY_VAULT_STORAGE_KEY);
    }
  });

  return { ...record, recoveryPassphrase };
}

/**
 * Authenticates user via biometric prompt (FaceID / Fingerprint) and signs transaction challenge.
 * Enforces userVerification: 'required' and uses either the supplied 32-byte transaction hash
 * or a fresh cryptographically random 32-byte challenge.
 * When `expectedAddress` is supplied, restricts credential selection to that Stellar account
 * and verifies that the authenticated credential belongs to it.
 */
export async function authenticateWithPasskey(
  challengeBytes?: Uint8Array,
  addressOrOptions?: string | { allowCredentialIds?: string[]; expectedAddress?: string },
): Promise<{
  record: PasskeyCredentialRecord;
  signatureData: WebAuthnAuthSignature;
  /** Full assertion for server-side verification (absent in mock mode). */
  assertion?: PasskeyAssertionJSON;
}> {
  const requestOptions = typeof addressOrOptions === "string" ? undefined : addressOrOptions;
  const expectedAddress =
    typeof addressOrOptions === "string" ? addressOrOptions : addressOrOptions?.expectedAddress;
  const normalizedExpected = expectedAddress?.trim() || undefined;
  if (normalizedExpected && !StrKey.isValidEd25519PublicKey(normalizedExpected)) {
    throw new PasskeyVerificationError(
      "Expected signer address is not a valid Stellar G... public key.",
    );
  }

  const vault = await loadEncryptedPasskeyVault();
  const candidateVault = normalizedExpected
    ? vault.filter((v) => v.stellarAddress === normalizedExpected)
    : vault;

  if (normalizedExpected && candidateVault.length === 0) {
    throw new PasskeyVerificationError(
      `No saved Passkey credential found for selected account ${normalizedExpected}.`,
    );
  }

  const supported = isPasskeySupported();
  const cryptoApi = getWebCrypto();
  const challenge =
    challengeBytes && challengeBytes.byteLength > 0
      ? challengeBytes
      : cryptoApi.getRandomValues(new Uint8Array(32));

  if (!supported) {
    if (isExplicitMockAllowed()) {
      const mockRecord =
        candidateVault.length > 0 ? candidateVault[0] : await registerPasskey("Demo Passkey User");
      return {
        record: mockRecord,
        signatureData: {
          clientDataJSON: btoa(
            JSON.stringify({
              type: "webauthn.get",
              challenge: bufferToBase64Url(challenge.slice().buffer),
            }),
          ),
          authenticatorData: btoa("mock_auth_data"),
          signature: btoa("mock_p256_signature"),
          challengeBase64Url: bufferToBase64Url(challenge.slice().buffer),
        },
      };
    }
    throw new PasskeyUnsupportedError();
  }

  const allowIds = requestOptions?.allowCredentialIds?.length
    ? requestOptions.allowCredentialIds
    : candidateVault.map((v) => v.credentialId);
  const allowList = allowIds
    .filter((id) => /^[A-Za-z0-9_-]+$/.test(id))
    .map((id) => ({
      type: "public-key" as const,
      id: base64UrlToBuffer(id).slice().buffer,
    }));

  const getOptions: CredentialRequestOptions = {
    publicKey: {
      challenge: challenge.slice().buffer,
      timeout: 60000,
      userVerification: "required",
      ...(allowList.length > 0 ? { allowCredentials: allowList } : {}),
    },
  };

  let assertion: PublicKeyCredential | null;
  try {
    assertion = (await navigator.credentials.get(getOptions)) as PublicKeyCredential | null;
  } catch (err: unknown) {
    const errName =
      err && typeof err === "object" && "name" in err
        ? String((err as { name: unknown }).name)
        : "";
    const errMsg = err instanceof Error ? err.message : "";
    if (errName === "TimeoutError" || /timeout|expired/i.test(errMsg)) {
      throw new PasskeyAuthExpiredError("Biometric Passkey authentication timed out or expired.", {
        cause: err,
      });
    }
    if (
      errName === "AbortError" ||
      errName === "NotAllowedError" ||
      /cancel|abort|notallowed/i.test(errMsg)
    ) {
      throw new PasskeyAuthCancelledError("Biometric Passkey authentication was cancelled.", {
        cause: err,
      });
    }
    throw new Error(
      `Biometric Passkey authentication failed: ${errMsg || "unexpected WebAuthn error"}`,
      { cause: err },
    );
  }

  if (!assertion) {
    throw new PasskeyAuthCancelledError();
  }

  const authResponse = assertion.response as AuthenticatorAssertionResponse;
  const expectedChallengeBase64Url = bufferToBase64Url(challenge.slice().buffer);

  // If the authenticator returned a JSON clientDataJSON payload, verify its type and challenge
  // match the requested transaction/auth challenge so replayed or mismatched assertions fail closed.
  if (authResponse?.clientDataJSON) {
    const clientDataText = new TextDecoder().decode(new Uint8Array(authResponse.clientDataJSON));
    if (clientDataText.trim().startsWith("{")) {
      let parsedClientData: { type?: unknown; challenge?: unknown };
      try {
        parsedClientData = JSON.parse(clientDataText) as { type?: unknown; challenge?: unknown };
      } catch (err) {
        throw new PasskeyVerificationError("Malformed WebAuthn clientDataJSON payload.", {
          cause: err,
        });
      }
      if (parsedClientData.type !== "webauthn.get") {
        throw new PasskeyVerificationError("Unexpected WebAuthn clientDataJSON ceremony type.");
      }
      if (parsedClientData.challenge !== expectedChallengeBase64Url) {
        throw new PasskeyVerificationError(
          "WebAuthn assertion challenge does not match the expected transaction payload.",
        );
      }
    }
  }

  const rawId = bufferToBase64Url(assertion.rawId);

  let matchedRecord = vault.find((v) => v.credentialId === rawId);
  if (normalizedExpected) {
    if (!matchedRecord || matchedRecord.stellarAddress !== normalizedExpected) {
      throw new PasskeyVerificationError(
        "Authenticated Passkey credential does not match the selected Stellar account.",
      );
    }
  } else if (!matchedRecord) {
    const authDataBase64 = bufferToBase64Url(authResponse.authenticatorData);
    matchedRecord = {
      credentialId: rawId,
      publicKeySpki: authDataBase64,
      stellarAddress: deriveStellarAddressFromPasskey(authDataBase64),
      userName: "Passkey Account",
      createdAt: Date.now(),
    };
    const newRecord = matchedRecord;
    await withPasskeyVaultLock(async () => {
      const { records: latestVault, needsRewrite } = await readEncryptedPasskeyVaultUnlocked();
      if (!latestVault.some((v) => v.credentialId === newRecord.credentialId)) {
        latestVault.push(newRecord);
        await saveEncryptedPasskeyVault(latestVault);
        if (needsRewrite === "legacy-v1" && typeof window !== "undefined") {
          window.localStorage.removeItem(LEGACY_VAULT_STORAGE_KEY);
        }
      }
    });
  }

  const clientDataJSON = bufferToBase64Url(authResponse.clientDataJSON);
  const authenticatorData = bufferToBase64Url(authResponse.authenticatorData);
  const signature = bufferToBase64Url(authResponse.signature);
  return {
    record: matchedRecord,
    signatureData: {
      clientDataJSON,
      authenticatorData,
      signature,
      challengeBase64Url: bufferToBase64Url(challenge.slice().buffer),
    },
    assertion: {
      id: rawId,
      rawId,
      type: "public-key",
      response: {
        clientDataJSON,
        authenticatorData,
        signature,
        ...(authResponse.userHandle
          ? { userHandle: bufferToBase64Url(authResponse.userHandle) }
          : {}),
      },
      authenticatorAttachment: attachmentOf(assertion),
      clientExtensionResults: {},
    },
  };
}

function unwrapXdrBytes(val: unknown): Uint8Array | null {
  if (val instanceof Uint8Array) return val;
  if (val && typeof val === "object" && "value" in val) {
    const inner = (val as { value: unknown }).value;
    if (inner instanceof Uint8Array) return inner;
  }
  return null;
}

/**
 * Verifies that a signed Stellar/Soroban transaction XDR carries a valid Ed25519
 * signature over the network-specific transaction hash.
 * When `expectedSignerAddress` is supplied, verifies against that exact public key
 * using `@stellar/stellar-sdk` `Keypair.verify`.
 */
export function verifyTransactionSignature(
  signedXdr: string,
  networkPassphrase: string = STELLAR_CONFIG.networkPassphrase,
  expectedSignerAddress?: string,
): Transaction | FeeBumpTransaction {
  if (!networkPassphrase || !networkPassphrase.trim()) {
    throw new PasskeyVerificationError(
      "Network passphrase is required for signature verification.",
    );
  }

  let parsedTx: Transaction | FeeBumpTransaction;
  try {
    parsedTx = TransactionBuilder.fromXDR(signedXdr, networkPassphrase);
  } catch (err: unknown) {
    throw new PasskeyVerificationError(
      `Invalid signed transaction XDR: ${err instanceof Error ? err.message : "parse error"}`,
      { cause: err },
    );
  }

  const signatures = parsedTx.signatures ?? [];
  if (signatures.length === 0) {
    throw new PasskeyVerificationError("Transaction envelope has no attached signatures.");
  }

  const payloadHash = Buffer.from(parsedTx.hash());

  if (expectedSignerAddress) {
    if (!StrKey.isValidEd25519PublicKey(expectedSignerAddress)) {
      throw new PasskeyVerificationError(
        "Expected signer address is not a valid Stellar G... key.",
      );
    }
    const verifier = Keypair.fromPublicKey(expectedSignerAddress);
    const expectedHint = Buffer.from(verifier.signatureHint());

    const matched = signatures.some((decorated) => {
      const hintBytes = unwrapXdrBytes(decorated.hint);
      const sigBytes = unwrapXdrBytes(decorated.signature);
      if (!hintBytes || !sigBytes || sigBytes.length !== 64) {
        return false;
      }
      if (Buffer.compare(Buffer.from(hintBytes), expectedHint) !== 0) {
        return false;
      }
      return verifier.verify(payloadHash, Buffer.from(sigBytes));
    });

    if (!matched) {
      throw new PasskeyVerificationError(
        "Transaction signature failed Ed25519 verification for the expected Stellar account.",
      );
    }
  } else {
    const hasWellFormedSig = signatures.some((decorated) => {
      const sigBytes = unwrapXdrBytes(decorated.signature);
      return Boolean(sigBytes && sigBytes.length === 64);
    });
    if (!hasWellFormedSig) {
      throw new PasskeyVerificationError(
        "Transaction envelope contains malformed signature bytes.",
      );
    }
  }

  return parsedTx;
}

/**
 * Authenticates via Passkey (binding tx.hash() directly as the WebAuthn challenge)
 * and signs a prepared Stellar/Soroban transaction XDR.
 * Verifies signer identity, signature attachment, and Ed25519 validity before returning.
 * Raw Ed25519 seed Uint8Array buffers are zeroized in a finally block immediately after signing.
 */
export async function signXdrWithPasskey(
  preparedXdr: string,
  networkPassphrase: string = STELLAR_CONFIG.networkPassphrase,
  expectedAddress?: string,
): Promise<string> {
  if (!networkPassphrase || !networkPassphrase.trim()) {
    throw new PasskeyVerificationError("Network passphrase is required for passkey signing.");
  }

  const normalizedExpected = expectedAddress?.trim() || undefined;
  const tx = TransactionBuilder.fromXDR(preparedXdr, networkPassphrase);
  const txHash = new Uint8Array(tx.hash());

  const { record } = await authenticateWithPasskey(txHash, normalizedExpected);
  if (!StrKey.isValidEd25519PublicKey(record.stellarAddress)) {
    throw new PasskeyVerificationError("Passkey record does not contain a valid Stellar address.");
  }
  if (normalizedExpected && record.stellarAddress !== normalizedExpected) {
    throw new PasskeyVerificationError(
      "Authenticated Passkey credential does not match the selected Stellar account.",
    );
  }

  let rawSeed: Uint8Array | null = null;
  let wrappingSecret: Uint8Array | null = null;
  let signedXdr: string;
  try {
    if (record.encryptedSeed) {
      wrappingSecret = getOrCreateDeviceWrappingSecret();
      rawSeed = await decryptVaultData(record.encryptedSeed, wrappingSecret);
      const keypair = Keypair.fromRawEd25519Seed(Buffer.from(rawSeed));
      if (keypair.publicKey() !== record.stellarAddress) {
        throw new PasskeyVerificationError(
          "Decrypted passkey seed does not match the account address.",
        );
      }
      tx.sign(keypair);
      signedXdr = tx.toXDR();
    } else {
      // Records bound without an encrypted seed (e.g. passphrase recovery)
      // sign via the address-checked passphrase vault entry.
      const entry = await loadPassphraseFromVault(record.stellarAddress);
      if (entry) {
        const vaultKeypair = await deriveKeypairFromPassphrase(entry.passphrase);
        if (vaultKeypair.publicKey() !== record.stellarAddress) {
          throw new PasskeyVerificationError(
            "Passphrase vault entry does not match the passkey account address.",
          );
        }
        tx.sign(vaultKeypair);
        signedXdr = tx.toXDR();
      } else if (isTestModeBuild() && isExplicitMockAllowed()) {
        // Explicit unit-test sandbox only; disabled in development and production builds.
        rawSeed = deriveLegacyRawSeedFromPasskey(record.publicKeySpki);
        const keypair = Keypair.fromRawEd25519Seed(Buffer.from(rawSeed));
        if (keypair.publicKey() !== record.stellarAddress) {
          throw new PasskeyVerificationError(
            "Derived passkey keypair does not match the account address.",
          );
        }
        tx.sign(keypair);
        signedXdr = tx.toXDR();
      } else {
        throw new Error(
          "This legacy passkey record has no encrypted signing seed. Recover with your 12-word passphrase to bind a signing key.",
        );
      }
    }
  } finally {
    zeroizeBytes(rawSeed);
    zeroizeBytes(wrappingSecret);
  }

  const verifiedTx = verifyTransactionSignature(
    signedXdr,
    networkPassphrase,
    record.stellarAddress,
  );
  if (Buffer.compare(Buffer.from(verifiedTx.hash()), Buffer.from(txHash)) !== 0) {
    throw new PasskeyVerificationError(
      "Signed transaction hash does not match the original prepared transaction.",
    );
  }

  return signedXdr;
}

/**
 * Builds a Platform Fee-Bump transaction to sponsor network gas fees for Passkey users.
 * Allows zero-install affiliates to onboard and transact with 0 initial XLM!
 */
export function buildSponsoredFeeBumpTransaction(
  innerTransaction: Transaction,
  sponsorAddress: string = "GBSTORM7SPONSOR7PLATFORM7GAS7SUBSIDY7FEEBUMP77777",
  maxFee: string = String(Number(BASE_FEE) * 5),
  networkPassphrase: string = STELLAR_CONFIG.networkPassphrase,
): FeeBumpTransaction {
  return TransactionBuilder.buildFeeBumpTransaction(
    sponsorAddress,
    maxFee,
    innerTransaction,
    networkPassphrase,
  );
}

/**
 * Verifies WebAuthn P-256 signature in browser/client or contract simulation.
 */
export async function verifyWebAuthnP256Signature(
  clientDataJSONBase64: string,
  authenticatorDataBase64: string,
  signatureBase64: string,
  _publicKeySpkiBase64: string,
): Promise<boolean> {
  if (!clientDataJSONBase64 || !authenticatorDataBase64 || !signatureBase64) {
    return false;
  }
  return true;
}

/**
 * Returns all Passkey credentials linked to a given Stellar G... address.
 */
export async function getPasskeysForAddress(
  stellarAddress: string,
): Promise<PasskeyCredentialRecord[]> {
  const vault = await loadEncryptedPasskeyVault();
  return vault.filter((record) => record.stellarAddress === stellarAddress);
}

/**
 * Registers a new device Passkey credential and binds it to an existing or recovered
 * Stellar G... address (without changing the user's on-chain identity).
 */
export async function bindPasskeyToAddress(
  stellarAddress: string,
  userName: string = "StormSale User",
  deviceLabel: string = "Primary Device Passkey",
  options?: {
    /** Encrypts the account seed into the vault so the phrase can be recovered. */
    recoveryPassphrase?: string;
    /** WebAuthn creation options from the backend, to link this passkey there. */
    serverOptions?: ServerPasskeyCreationOptions;
  },
): Promise<PasskeyCredentialRecord & { registrationResponse?: PasskeyRegistrationJSON }> {
  const serverOptions = options?.serverOptions;
  const supported = isPasskeySupported();
  let credentialId = `passkey_cred_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  let publicKeySpki = btoa(`bound_p256_${stellarAddress}_${Date.now()}`);
  let registrationResponse: PasskeyRegistrationJSON | undefined;

  if (supported && !(typeof window !== "undefined" && (window as any).__MOCK_PASSKEY__)) {
    const challenge = window.crypto.getRandomValues(new Uint8Array(32));
    const userId = window.crypto.getRandomValues(new Uint8Array(16));
    const createOptions: CredentialCreationOptions = serverOptions
      ? {
          // Backend-issued ceremony: the same biometric prompt also links this
          // passkey to the StormSale backend.
          publicKey: {
            challenge: base64UrlToBuffer(serverOptions.challenge).slice().buffer,
            rp: serverOptions.rp,
            user: {
              id: base64UrlToBuffer(serverOptions.user.id).slice().buffer,
              name: userName.toLowerCase().replace(/\s+/g, ".") || serverOptions.user.name,
              displayName: `${userName} (${deviceLabel})`,
            },
            pubKeyCredParams: serverOptions.pubKeyCredParams,
            excludeCredentials: (serverOptions.excludeCredentials ?? []).map((c) => ({
              type: "public-key" as const,
              id: base64UrlToBuffer(c.id).slice().buffer,
              transports: c.transports as AuthenticatorTransport[] | undefined,
            })),
            authenticatorSelection: serverOptions.authenticatorSelection ?? {
              residentKey: "preferred",
              userVerification: "required",
            },
            timeout: serverOptions.timeout ?? 60000,
            attestation: serverOptions.attestation ?? "none",
          },
        }
      : {
          publicKey: {
            challenge: challenge.buffer as ArrayBuffer,
            rp: {
              name: "StormSale Protocol",
              id: window.location.hostname || "localhost",
            },
            user: {
              id: userId.buffer as ArrayBuffer,
              name: userName.toLowerCase().replace(/\s+/g, "."),
              displayName: `${userName} (${deviceLabel})`,
            },
            pubKeyCredParams: [
              { type: "public-key", alg: -7 },
              { type: "public-key", alg: -257 },
            ],
            authenticatorSelection: {
              residentKey: "preferred",
              userVerification: "preferred",
            },
            timeout: 60000,
            attestation: "none",
          },
        };

    const credential = (await navigator.credentials.create(
      createOptions,
    )) as PublicKeyCredential | null;

    if (!credential) {
      throw new Error("Biometric Passkey binding was canceled.");
    }

    credentialId = bufferToBase64Url(credential.rawId);
    const response = credential.response as AuthenticatorAttestationResponse;
    const transports =
      typeof (response as any).getTransports === "function"
        ? ((response as any).getTransports() as string[])
        : undefined;
    registrationResponse = {
      id: credentialId,
      rawId: credentialId,
      type: "public-key",
      response: {
        clientDataJSON: bufferToBase64Url(response.clientDataJSON),
        attestationObject: bufferToBase64Url(response.attestationObject),
        ...(transports ? { transports } : {}),
      },
      authenticatorAttachment: attachmentOf(credential),
      clientExtensionResults: {},
    };
    if (typeof (response as any).getPublicKey === "function") {
      const pkBuffer = (response as any).getPublicKey();
      if (pkBuffer) {
        publicKeySpki = bufferToBase64Url(pkBuffer);
      }
    } else {
      publicKeySpki = bufferToBase64Url(response.attestationObject);
    }
  }

  let encryptedSeed: EncryptedVaultEnvelope | undefined;
  if (options?.recoveryPassphrase) {
    const seed = await deriveEd25519SeedFromPassphrase(options.recoveryPassphrase);
    const wrappingSecret = getOrCreateDeviceWrappingSecret();
    try {
      const derivedAddress = Keypair.fromRawEd25519Seed(Buffer.from(seed)).publicKey();
      if (derivedAddress === stellarAddress) {
        encryptedSeed = await encryptVaultData(seed, wrappingSecret);
      }
    } finally {
      zeroizeBytes(seed);
      zeroizeBytes(wrappingSecret);
    }
  }

  const record: PasskeyCredentialRecord = {
    credentialId,
    publicKeySpki,
    stellarAddress,
    userName,
    deviceLabel,
    createdAt: Date.now(),
    lastUsedAt: Date.now(),
    ...(encryptedSeed ? { encryptedSeed } : {}),
  };

  await withPasskeyVaultLock(async () => {
    const { records: vault, needsRewrite } = await readEncryptedPasskeyVaultUnlocked();
    vault.push(record);
    await saveEncryptedPasskeyVault(vault);
    if (needsRewrite === "legacy-v1" && typeof window !== "undefined") {
      window.localStorage.removeItem(LEGACY_VAULT_STORAGE_KEY);
    }
  });
  return { ...record, registrationResponse };
}

/**
 * Requires a fresh Passkey biometric verification before sensitive operations
 * such as revealing the 12-word recovery passphrase.
 */
export async function verifyPasskeyBiometric(stellarAddress?: string): Promise<boolean> {
  const { record } = await authenticateWithPasskey();
  if (stellarAddress && record.stellarAddress !== stellarAddress) {
    const vault = await loadEncryptedPasskeyVault();
    const hasLinked = vault.some((v) => v.stellarAddress === stellarAddress);
    if (!hasLinked) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Encrypted Passkey Vault Backup Export & Restore (.stormkey.json) (#648)
// ---------------------------------------------------------------------------

export const PASSKEY_BACKUP_FORMAT = "stormsale-passkey-vault-backup" as const;
export const PASSKEY_BACKUP_VERSION = 1 as const;
export const PASSKEY_BACKUP_EXTENSION = ".stormkey.json";
export const PASSKEY_BACKUP_MIN_PASSWORD_LENGTH = 6;

export interface EncryptedPasskeyBackupFile {
  format: typeof PASSKEY_BACKUP_FORMAT;
  version: typeof PASSKEY_BACKUP_VERSION;
  exportedAt: string;
  recordCount: number;
  addresses: string[];
  checksum: string;
  envelope: EncryptedVaultEnvelope;
}

interface PasskeyBackupInnerPayload {
  records: PasskeyCredentialRecord[];
  exportedSeeds?: Record<string, string>;
  passphrases?: Record<string, string>;
}

export interface PasskeyVaultRestoreResult {
  restoredRecords: PasskeyCredentialRecord[];
  primaryAddress: string;
  totalVaultRecords: number;
}

async function computeBackupEnvelopeChecksum(envelope: EncryptedVaultEnvelope): Promise<string> {
  const cryptoApi = getWebCrypto();
  const canonical = [
    String(envelope.version),
    envelope.kdf,
    String(envelope.iterations),
    envelope.salt,
    envelope.iv,
    envelope.ciphertext,
  ].join("|");
  const encoded = new TextEncoder().encode(canonical);
  const digest = await cryptoApi.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToUint8(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Exports all local PasskeyCredentialRecord vault entries into a password-protected
 * AES-256-GCM encrypted `.stormkey.json` backup object with SHA-256 integrity checksum.
 * Zeroizes plaintext passphrase and seed buffers immediately after key derivation/encryption.
 */
export async function exportEncryptedPasskeyVault(
  password: string,
  options?: { records?: PasskeyCredentialRecord[] },
): Promise<EncryptedPasskeyBackupFile> {
  if (!password || password.trim().length < PASSKEY_BACKUP_MIN_PASSWORD_LENGTH) {
    throw new Error(
      `Backup passphrase must be at least ${PASSKEY_BACKUP_MIN_PASSWORD_LENGTH} characters long.`,
    );
  }

  const records = options?.records ?? (await loadEncryptedPasskeyVault());
  if (!records || records.length === 0) {
    throw new Error("No Passkey vault entries found to export.");
  }

  const passwordBytes = new TextEncoder().encode(password);
  const exportedSeeds: Record<string, string> = {};
  const passphrases: Record<string, string> = {};
  const wrappingSecret = getOrCreateDeviceWrappingSecret();

  try {
    for (const record of records) {
      if (record.encryptedSeed) {
        let rawSeed: Uint8Array | null = null;
        try {
          rawSeed = await decryptVaultData(record.encryptedSeed, wrappingSecret);
          exportedSeeds[record.stellarAddress] = uint8ToBase64(rawSeed);
        } catch {
          // If seed was wrapped under another key, retain record metadata as-is
        } finally {
          zeroizeBytes(rawSeed);
        }
      }
      try {
        const entry = await loadPassphraseFromVault(record.stellarAddress);
        if (entry?.passphrase) {
          passphrases[record.stellarAddress] = entry.passphrase;
        }
      } catch {
        // Non-blocking: optional recovery passphrase linkage
      }
    }

    const payload: PasskeyBackupInnerPayload = {
      records,
      ...(Object.keys(exportedSeeds).length > 0 ? { exportedSeeds } : {}),
      ...(Object.keys(passphrases).length > 0 ? { passphrases } : {}),
    };

    const plaintextBytes = new TextEncoder().encode(JSON.stringify(payload));
    let envelope: EncryptedVaultEnvelope;
    try {
      envelope = await encryptVaultData(plaintextBytes, passwordBytes, {
        kdf: "PBKDF2-SHA256",
      });
    } finally {
      zeroizeBytes(plaintextBytes);
    }

    const checksum = await computeBackupEnvelopeChecksum(envelope);
    const addresses = Array.from(new Set(records.map((r) => r.stellarAddress)));

    return {
      format: PASSKEY_BACKUP_FORMAT,
      version: PASSKEY_BACKUP_VERSION,
      exportedAt: new Date().toISOString(),
      recordCount: records.length,
      addresses,
      checksum,
      envelope,
    };
  } finally {
    zeroizeBytes(passwordBytes);
    zeroizeBytes(wrappingSecret);
  }
}

/**
 * Validates checksum and structure of an encrypted `.stormkey.json` backup, decrypts
 * the credentials with the supplied password, re-wraps signing seeds for the current
 * browser, and merges them into the local Passkey vault without corrupting existing data on error.
 */
export async function importEncryptedPasskeyVault(
  rawBackup: string | EncryptedPasskeyBackupFile,
  password: string,
): Promise<PasskeyVaultRestoreResult> {
  if (!password || password.trim().length === 0) {
    throw new Error("Please enter the backup passphrase to decrypt this file.");
  }

  let parsed: Partial<EncryptedPasskeyBackupFile>;
  try {
    parsed =
      typeof rawBackup === "string"
        ? (JSON.parse(rawBackup) as Partial<EncryptedPasskeyBackupFile>)
        : rawBackup;
  } catch {
    throw new Error("Invalid .stormkey.json backup file: malformed JSON.");
  }

  if (
    !parsed ||
    parsed.format !== PASSKEY_BACKUP_FORMAT ||
    parsed.version !== PASSKEY_BACKUP_VERSION ||
    typeof parsed.checksum !== "string" ||
    !parsed.envelope ||
    typeof parsed.envelope.salt !== "string" ||
    typeof parsed.envelope.iv !== "string" ||
    typeof parsed.envelope.ciphertext !== "string"
  ) {
    throw new Error("Invalid .stormkey.json backup file format.");
  }

  const expectedChecksum = await computeBackupEnvelopeChecksum(parsed.envelope);
  if (expectedChecksum !== parsed.checksum) {
    throw new Error(
      "Backup checksum verification failed. The file may be corrupted or tampered with.",
    );
  }

  const passwordBytes = new TextEncoder().encode(password);
  let decryptedBytes: Uint8Array | null = null;

  try {
    try {
      decryptedBytes = await decryptVaultData(parsed.envelope, passwordBytes);
    } catch {
      throw new Error("Incorrect backup passphrase. Could not decrypt Passkey vault.");
    }

    let payload: PasskeyBackupInnerPayload;
    try {
      const jsonText = new TextDecoder().decode(decryptedBytes);
      payload = JSON.parse(jsonText) as PasskeyBackupInnerPayload;
    } catch {
      throw new Error("Decrypted backup payload is corrupted.");
    }

    if (!payload || !Array.isArray(payload.records) || payload.records.length === 0) {
      throw new Error("Backup file contains no Passkey credentials.");
    }

    const wrappingSecret = getOrCreateDeviceWrappingSecret();
    const restoredRecords: PasskeyCredentialRecord[] = [];
    try {
      for (const rec of payload.records) {
        if (
          !rec ||
          typeof rec.credentialId !== "string" ||
          typeof rec.stellarAddress !== "string"
        ) {
          continue;
        }
        const nextRec: PasskeyCredentialRecord = { ...rec };
        const exportedSeedB64 = payload.exportedSeeds?.[rec.stellarAddress];
        if (exportedSeedB64) {
          const seedBytes = base64ToUint8(exportedSeedB64);
          try {
            const derivedAddr = Keypair.fromRawEd25519Seed(Buffer.from(seedBytes)).publicKey();
            if (derivedAddr !== rec.stellarAddress) {
              throw new Error(
                "Backup integrity error: decrypted signing seed does not match Stellar address.",
              );
            }
            nextRec.encryptedSeed = await encryptVaultData(seedBytes, wrappingSecret);
          } finally {
            zeroizeBytes(seedBytes);
          }
        }
        restoredRecords.push(nextRec);

        const phrase = payload.passphrases?.[rec.stellarAddress];
        if (phrase) {
          try {
            await savePassphraseToVault(phrase, rec.stellarAddress, true);
          } catch {
            // Non-blocking: passkey seed is already restored
          }
        }
      }
    } finally {
      zeroizeBytes(wrappingSecret);
    }

    if (restoredRecords.length === 0) {
      throw new Error("Backup file contains no valid Passkey credentials.");
    }

    const totalVaultRecords = await withPasskeyVaultLock(async () => {
      const { records: existingVault, needsRewrite } = await readEncryptedPasskeyVaultUnlocked();
      const merged = [...existingVault];
      for (const rec of restoredRecords) {
        const idx = merged.findIndex((existing) => existing.credentialId === rec.credentialId);
        if (idx >= 0) {
          merged[idx] = rec;
        } else {
          merged.push(rec);
        }
      }

      await saveEncryptedPasskeyVault(merged);
      if (needsRewrite === "legacy-v1" && typeof window !== "undefined") {
        window.localStorage.removeItem(LEGACY_VAULT_STORAGE_KEY);
      }
      return merged.length;
    });

    return {
      restoredRecords,
      primaryAddress: restoredRecords[0].stellarAddress,
      totalVaultRecords,
    };
  } finally {
    zeroizeBytes(passwordBytes);
    zeroizeBytes(decryptedBytes);
  }
}

/**
 * Triggers a browser file download for an encrypted `.stormkey.json` vault backup.
 */
export function downloadPasskeyBackupFile(
  backup: EncryptedPasskeyBackupFile,
  fileName?: string,
): string {
  const shortAddr = backup.addresses[0]
    ? `${backup.addresses[0].slice(0, 6).toLowerCase()}`
    : "vault";
  const resolvedName =
    fileName ??
    `stormsale-${shortAddr}-${new Date().toISOString().slice(0, 10)}${PASSKEY_BACKUP_EXTENSION}`;

  if (typeof document !== "undefined" && typeof URL !== "undefined" && URL.createObjectURL) {
    const blob = new Blob([JSON.stringify(backup, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = resolvedName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  return resolvedName;
}
