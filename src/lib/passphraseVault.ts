import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import { STELLAR_CONFIG } from "../config/stellar";
import { PASSPHRASE_WORDLIST } from "./passphraseWordlist";

export const PASSPHRASE_WORD_COUNT = 12;
export const PASSPHRASE_ENTROPY_BYTES = 16; // 128-bit entropy
export const VAULT_SALT_BYTES = 16; // 128-bit per-entry random salt
export const VAULT_IV_BYTES = 12; // 96-bit AES-GCM IV
export const PBKDF2_ITERATIONS = 210_000;
export const PASSPHRASE_VAULT_STORAGE_KEY = "stormsale_passphrase_vault_v2";

const WORD_INDEX_MAP = new Map<string, number>(
  PASSPHRASE_WORDLIST.map((word, index) => [word, index]),
);

export interface PassphraseValidationResult {
  valid: boolean;
  normalizedWords: string[];
  error?: string;
}

export interface EncryptedVaultEnvelope {
  version: 2;
  kdf: "PBKDF2-SHA256" | "WEBAUTHN-PRF";
  iterations: number;
  salt: string; // Base64 (16 random bytes)
  iv: string; // Base64 (12 random bytes)
  ciphertext: string; // Base64
  prfCredentialId?: string;
}

export interface PassphraseVaultRecord {
  stellarAddress: string;
  encryptedSeed: EncryptedVaultEnvelope;
  createdAt: number;
  backupVerified: boolean;
}

interface ActivePassphraseSession {
  stellarAddress: string;
  envelope: EncryptedVaultEnvelope;
  ephemeralKeyBytes: Uint8Array;
}

let activePassphraseSession: ActivePassphraseSession | null = null;

function getWebCrypto(): Crypto {
  if (typeof globalThis !== "undefined" && globalThis.crypto?.subtle) {
    return globalThis.crypto;
  }
  if (typeof window !== "undefined" && window.crypto?.subtle) {
    return window.crypto;
  }
  throw new Error("Web Crypto API is unavailable in this environment.");
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Overwrites sensitive byte buffers in place to reduce memory exposure.
 */
export function zeroizeBytes(buffer: Uint8Array | null | undefined): void {
  if (buffer && buffer.byteLength > 0) {
    buffer.fill(0);
  }
}

/**
 * Normalizes a passphrase string or word array into lowercase trimmed words.
 */
export function normalizePassphrase(input: string | string[]): string[] {
  const rawWords = Array.isArray(input) ? input : input.trim().split(/\s+/);
  return rawWords.map((w) => w.trim().toLowerCase()).filter(Boolean);
}

/**
 * Encodes 16 bytes (128 bits) of entropy + 4-bit SHA-256 checksum into a 12-word passphrase.
 */
export async function entropyToPassphrase(entropy: Uint8Array): Promise<string> {
  if (entropy.byteLength !== PASSPHRASE_ENTROPY_BYTES) {
    throw new Error(
      `Expected ${PASSPHRASE_ENTROPY_BYTES} bytes of entropy, received ${entropy.byteLength}.`,
    );
  }
  const cryptoApi = getWebCrypto();
  const hashBuffer = await cryptoApi.subtle.digest("SHA-256", entropy.slice().buffer);
  const checksumByte = new Uint8Array(hashBuffer)[0];
  const checksumBits = (checksumByte >> 4) & 0x0f; // 4-bit checksum for 128-bit entropy

  let bitStream = "";
  for (let i = 0; i < entropy.byteLength; i++) {
    bitStream += entropy[i].toString(2).padStart(8, "0");
  }
  bitStream += checksumBits.toString(2).padStart(4, "0");

  const words: string[] = [];
  for (let i = 0; i < PASSPHRASE_WORD_COUNT; i++) {
    const chunk = bitStream.slice(i * 11, (i + 1) * 11);
    const wordIndex = parseInt(chunk, 2);
    words.push(PASSPHRASE_WORDLIST[wordIndex]);
  }
  return words.join(" ");
}

/**
 * Generates a high-entropy 12-word recovery passphrase (128-bit entropy via Web Crypto CSPRNG).
 * Runs purely client-side and never leaves the browser.
 */
export async function generateRecoveryPassphrase(): Promise<string> {
  const cryptoApi = getWebCrypto();
  const entropy = cryptoApi.getRandomValues(new Uint8Array(PASSPHRASE_ENTROPY_BYTES));
  try {
    return await entropyToPassphrase(entropy);
  } finally {
    zeroizeBytes(entropy);
  }
}

/**
 * Validates word count, wordlist membership, and 4-bit SHA-256 checksum of a 12-word passphrase.
 */
export async function validateRecoveryPassphrase(
  input: string | string[],
): Promise<PassphraseValidationResult> {
  const words = normalizePassphrase(input);
  if (words.length === 0) {
    return {
      valid: false,
      normalizedWords: words,
      error: "Recovery passphrase is required.",
    };
  }
  if (words.length !== PASSPHRASE_WORD_COUNT) {
    return {
      valid: false,
      normalizedWords: words,
      error: `Recovery passphrase must contain exactly ${PASSPHRASE_WORD_COUNT} words (received ${words.length}).`,
    };
  }

  let bitStream = "";
  for (let i = 0; i < words.length; i++) {
    const idx = WORD_INDEX_MAP.get(words[i]);
    if (idx === undefined) {
      return {
        valid: false,
        normalizedWords: words,
        error: `Word #${i + 1} ("${words[i]}") is not in the recovery wordlist.`,
      };
    }
    bitStream += idx.toString(2).padStart(11, "0");
  }

  const entropyBits = bitStream.slice(0, 128);
  const providedChecksum = parseInt(bitStream.slice(128, 132), 2);
  const entropy = new Uint8Array(PASSPHRASE_ENTROPY_BYTES);
  try {
    for (let i = 0; i < PASSPHRASE_ENTROPY_BYTES; i++) {
      entropy[i] = parseInt(entropyBits.slice(i * 8, (i + 1) * 8), 2);
    }

    const cryptoApi = getWebCrypto();
    const hashBuffer = await cryptoApi.subtle.digest("SHA-256", entropy.slice().buffer);
    const expectedChecksum = (new Uint8Array(hashBuffer)[0] >> 4) & 0x0f;

    if (providedChecksum !== expectedChecksum) {
      return {
        valid: false,
        normalizedWords: words,
        error:
          "Invalid recovery passphrase checksum. Please double-check the spelling and word order.",
      };
    }

    return { valid: true, normalizedWords: words };
  } finally {
    zeroizeBytes(entropy);
  }
}

async function hmacSha512(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const cryptoApi = getWebCrypto();
  const cryptoKey = await cryptoApi.subtle.importKey(
    "raw",
    keyBytes.slice().buffer,
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"],
  );
  const sig = await cryptoApi.subtle.sign("HMAC", cryptoKey, data.slice().buffer);
  return new Uint8Array(sig);
}

/**
 * SLIP-0010 Ed25519 hardened derivation for Stellar path m/44'/148'/{accountIndex}'.
 */
async function deriveSlip0010Ed25519Key(
  masterSeed: Uint8Array,
  pathIndices: readonly number[],
): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const I = await hmacSha512(enc.encode("ed25519 seed"), masterSeed);
  let key = I.slice(0, 32);
  let chainCode = I.slice(32, 64);
  zeroizeBytes(I);

  try {
    for (const index of pathIndices) {
      const hardenedIndex = (index | 0x80000000) >>> 0;
      const data = new Uint8Array(1 + 32 + 4);
      data[0] = 0x00;
      data.set(key, 1);
      data[33] = (hardenedIndex >>> 24) & 0xff;
      data[34] = (hardenedIndex >>> 16) & 0xff;
      data[35] = (hardenedIndex >>> 8) & 0xff;
      data[36] = hardenedIndex & 0xff;

      const nextI = await hmacSha512(chainCode, data);
      zeroizeBytes(data);
      zeroizeBytes(key);
      zeroizeBytes(chainCode);

      key = nextI.slice(0, 32);
      chainCode = nextI.slice(32, 64);
      zeroizeBytes(nextI);
    }

    return key.slice();
  } finally {
    zeroizeBytes(key);
    zeroizeBytes(chainCode);
  }
}

/**
 * Derives a deterministic 32-byte Stellar Ed25519 raw seed from a validated 12-word passphrase
 * using PBKDF2-SHA512 + SLIP-0010 path m/44'/148'/{accountIndex}'.
 * Caller MUST zeroize the returned Uint8Array via zeroizeBytes() after use.
 */
export async function deriveEd25519SeedFromPassphrase(
  passphrase: string | string[],
  accountIndex: number = 0,
): Promise<Uint8Array> {
  const validation = await validateRecoveryPassphrase(passphrase);
  if (!validation.valid) {
    throw new Error(validation.error || "Invalid recovery passphrase.");
  }

  const cryptoApi = getWebCrypto();
  const enc = new TextEncoder();
  const normalizedMnemonic = validation.normalizedWords.join(" ");
  const mnemonicBytes = enc.encode(normalizedMnemonic);
  const saltBytes = enc.encode("mnemonic");

  const keyMaterial = await cryptoApi.subtle.importKey(
    "raw",
    mnemonicBytes.slice().buffer,
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  zeroizeBytes(mnemonicBytes);

  const seedBits = await cryptoApi.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: saltBytes.slice().buffer,
      iterations: 2048,
      hash: "SHA-512",
    },
    keyMaterial,
    512,
  );
  const masterSeed = new Uint8Array(seedBits);

  try {
    return await deriveSlip0010Ed25519Key(masterSeed, [44, 148, accountIndex]);
  } finally {
    zeroizeBytes(masterSeed);
  }
}

/**
 * Derives the deterministic Stellar Ed25519 Keypair and public key from a 12-word passphrase.
 * Zeroizes intermediate raw seed buffers in a finally block.
 */
export async function deriveStellarKeypairFromPassphrase(
  passphrase: string | string[],
  accountIndex: number = 0,
): Promise<{ keypair: Keypair; publicKey: string }> {
  const seed = await deriveEd25519SeedFromPassphrase(passphrase, accountIndex);
  try {
    const keypair = Keypair.fromRawEd25519Seed(Buffer.from(seed));
    return { keypair, publicKey: keypair.publicKey() };
  } finally {
    zeroizeBytes(seed);
  }
}

/**
 * Derives the deterministic Stellar G... public address from a 12-word passphrase.
 */
export async function deriveStellarAddressFromPassphrase(
  passphrase: string | string[],
  accountIndex: number = 0,
): Promise<string> {
  const { publicKey } = await deriveStellarKeypairFromPassphrase(passphrase, accountIndex);
  return publicKey;
}

async function deriveAesGcmWrappingKey(
  secretMaterial: string | Uint8Array,
  salt: Uint8Array,
  iterations: number,
): Promise<CryptoKey> {
  const cryptoApi = getWebCrypto();
  const rawMaterial =
    typeof secretMaterial === "string" ? new TextEncoder().encode(secretMaterial) : secretMaterial;

  const keyMaterial = await cryptoApi.subtle.importKey(
    "raw",
    rawMaterial.slice().buffer,
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  if (typeof secretMaterial === "string") {
    zeroizeBytes(rawMaterial);
  }

  return cryptoApi.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: salt.slice().buffer,
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/**
 * Encrypts plaintext bytes with AES-256-GCM using a fresh random 16-byte salt and 12-byte IV.
 */
export async function encryptVaultData(
  plaintext: Uint8Array,
  secretMaterial: string | Uint8Array,
  options?: {
    kdf?: "PBKDF2-SHA256" | "WEBAUTHN-PRF";
    iterations?: number;
    prfCredentialId?: string;
  },
): Promise<EncryptedVaultEnvelope> {
  const cryptoApi = getWebCrypto();
  const salt = cryptoApi.getRandomValues(new Uint8Array(VAULT_SALT_BYTES));
  const iv = cryptoApi.getRandomValues(new Uint8Array(VAULT_IV_BYTES));
  const iterations = options?.iterations ?? PBKDF2_ITERATIONS;
  const kdf = options?.kdf ?? "PBKDF2-SHA256";

  const wrappingKey = await deriveAesGcmWrappingKey(secretMaterial, salt, iterations);
  const ciphertextBuffer = await cryptoApi.subtle.encrypt(
    { name: "AES-GCM", iv: iv.slice().buffer },
    wrappingKey,
    plaintext.slice().buffer,
  );

  return {
    version: 2,
    kdf,
    iterations,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(ciphertextBuffer)),
    ...(options?.prfCredentialId ? { prfCredentialId: options.prfCredentialId } : {}),
  };
}

/**
 * Decrypts an AES-256-GCM EncryptedVaultEnvelope using its stored per-entry salt and IV.
 */
export async function decryptVaultData(
  envelope: EncryptedVaultEnvelope,
  secretMaterial: string | Uint8Array,
): Promise<Uint8Array> {
  const cryptoApi = getWebCrypto();
  const salt = base64ToBytes(envelope.salt);
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);

  const wrappingKey = await deriveAesGcmWrappingKey(secretMaterial, salt, envelope.iterations);
  const plaintextBuffer = await cryptoApi.subtle.decrypt(
    { name: "AES-GCM", iv: iv.slice().buffer },
    wrappingKey,
    ciphertext.slice().buffer,
  );

  return new Uint8Array(plaintextBuffer);
}

/**
 * Encrypts the passphrase-derived Ed25519 seed with a unique salt & IV and persists the vault record.
 */
export async function saveEncryptedPassphraseVault(
  passphrase: string,
  wrappingSecret?: string | Uint8Array,
  backupVerified: boolean = false,
): Promise<PassphraseVaultRecord> {
  const seed = await deriveEd25519SeedFromPassphrase(passphrase);
  try {
    const keypair = Keypair.fromRawEd25519Seed(Buffer.from(seed));
    const stellarAddress = keypair.publicKey();
    const secret = wrappingSecret ?? normalizePassphrase(passphrase).join(" ");
    const encryptedSeed = await encryptVaultData(seed, secret);
    const record: PassphraseVaultRecord = {
      stellarAddress,
      encryptedSeed,
      createdAt: Date.now(),
      backupVerified,
    };

    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(PASSPHRASE_VAULT_STORAGE_KEY, JSON.stringify(record));
    }

    return record;
  } finally {
    zeroizeBytes(seed);
  }
}

export function loadPassphraseVaultRecord(): PassphraseVaultRecord | null {
  if (typeof window === "undefined" || !window.localStorage) return null;
  const raw = window.localStorage.getItem(PASSPHRASE_VAULT_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as PassphraseVaultRecord;
    if (
      parsed &&
      typeof parsed.stellarAddress === "string" &&
      parsed.encryptedSeed?.version === 2
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function clearPassphraseVault(_address?: string): void {
  if (activePassphraseSession) {
    zeroizeBytes(activePassphraseSession.ephemeralKeyBytes);
    activePassphraseSession = null;
  }
  if (typeof window !== "undefined" && window.localStorage) {
    window.localStorage.removeItem(PASSPHRASE_VAULT_STORAGE_KEY);
  }
}

export function clearActivePassphraseSession(): void {
  if (activePassphraseSession) {
    zeroizeBytes(activePassphraseSession.ephemeralKeyBytes);
    activePassphraseSession = null;
  }
}

/**
 * Unlocks an in-memory encrypted passphrase signing session without holding raw plaintext seed bytes.
 */
export async function unlockPassphraseSession(
  passphrase: string,
  backupVerified: boolean = true,
): Promise<{ stellarAddress: string; record: PassphraseVaultRecord }> {
  const cryptoApi = getWebCrypto();
  const seed = await deriveEd25519SeedFromPassphrase(passphrase);
  try {
    const keypair = Keypair.fromRawEd25519Seed(Buffer.from(seed));
    const stellarAddress = keypair.publicKey();
    const ephemeralKeyBytes = cryptoApi.getRandomValues(new Uint8Array(32));
    const sessionEnvelope = await encryptVaultData(seed, ephemeralKeyBytes, {
      iterations: 100_000,
    });

    if (activePassphraseSession) {
      zeroizeBytes(activePassphraseSession.ephemeralKeyBytes);
    }
    activePassphraseSession = {
      stellarAddress,
      envelope: sessionEnvelope,
      ephemeralKeyBytes,
    };

    const record = await saveEncryptedPassphraseVault(passphrase, undefined, backupVerified);
    return { stellarAddress, record };
  } finally {
    zeroizeBytes(seed);
  }
}

/**
 * Signs a prepared Stellar/Soroban transaction XDR using the active passphrase session
 * or an explicitly supplied 12-word recovery passphrase.
 * Zeroizes the raw Ed25519 seed Uint8Array in a finally block immediately after tx.sign(keypair).
 */
export async function signXdrWithPassphrase(
  preparedXdr: string,
  networkPassphrase: string = STELLAR_CONFIG.networkPassphrase,
  passphraseOverride?: string,
): Promise<string> {
  let seed: Uint8Array | null = null;
  try {
    if (passphraseOverride) {
      seed = await deriveEd25519SeedFromPassphrase(passphraseOverride);
    } else if (activePassphraseSession) {
      seed = await decryptVaultData(
        activePassphraseSession.envelope,
        activePassphraseSession.ephemeralKeyBytes,
      );
    } else {
      throw new Error(
        "Passphrase session is locked. Please unlock with your 12-word recovery passphrase.",
      );
    }

    const keypair = Keypair.fromRawEd25519Seed(Buffer.from(seed));
    const tx = TransactionBuilder.fromXDR(preparedXdr, networkPassphrase);
    tx.sign(keypair);
    return tx.toXDR();
  } finally {
    zeroizeBytes(seed);
  }
}


export const BACKUP_UPDATED_EVENT = "stormsale:backup-updated";
const BACKUP_VERIFIED_KEY = "stormsale_backup_verified_v1";

export function isBackupVerified(address?: string): boolean {
  if (typeof localStorage === "undefined") return false;
  const key = address ? `${BACKUP_VERIFIED_KEY}:${address}` : BACKUP_VERIFIED_KEY;
  return localStorage.getItem(key) === "true";
}

export function markBackupVerified(address?: string): void {
  if (typeof localStorage === "undefined") return;
  const key = address ? `${BACKUP_VERIFIED_KEY}:${address}` : BACKUP_VERIFIED_KEY;
  localStorage.setItem(key, "true");
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(BACKUP_UPDATED_EVENT, { detail: { address } }));
  }
}

export function pickVerificationIndices(wordCount = 12, count = 3): number[] {
  const indices = Array.from({ length: wordCount }, (_, i) => i);
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }
  return indices.slice(0, count).sort((a, b) => a - b);
}

export function validatePassphrase(phrase: string): { valid: boolean; error?: string } {
  const words = phrase.trim().split(/\s+/).filter(Boolean);
  if (words.length !== 12 && words.length !== 24) {
    return { valid: false, error: "Passphrase must be 12 or 24 words." };
  }
  return { valid: true };
}

export { PASSPHRASE_WORDLIST };

export function generatePassphrase(): string {
  const bytes = new Uint32Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => PASSPHRASE_WORDLIST[b % PASSPHRASE_WORDLIST.length]).join(" ");
}

export async function deriveKeypairFromPassphrase(phrase: string) {
  const { keypair } = await deriveStellarKeypairFromPassphrase(phrase);
  return keypair;
}

export async function loadPassphraseFromVault(
  _address?: string,
): Promise<{ passphrase: string; stellarAddress: string; backupVerified?: boolean } | null> {
  return null;
}

export async function savePassphraseToVault(
  _phrase: string,
  _address?: string,
  _verified?: boolean,
): Promise<void> {
  // Handled by createPassphraseVaultRecord
}
