import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import { PASSPHRASE_WORDLIST as RECOVERY_WORDLIST } from "./passphraseWordlist";
import { STELLAR_CONFIG } from "../config/stellar";

export const PASSPHRASE_WORD_COUNT = 12;

/**
 * Curated 256-word dictionary for 12-word backup & recovery passphrases.
 * Each word is lowercase, unambiguous, and 3-8 characters long.
 */
export const PASSPHRASE_WORDLIST: readonly string[] = [
  "able", "acid", "aged", "also", "anchor", "angel", "angle", "ankle",
  "apple", "april", "apron", "arch", "area", "arena", "armor", "army",
  "arrow", "asset", "atlas", "atom", "audio", "audit", "august", "aunt",
  "auto", "avoid", "awake", "aware", "axis", "badge", "baker", "balance",
  "bamboo", "banana", "banner", "barrel", "basic", "basin", "basket", "beach",
  "beacon", "beauty", "become", "before", "begin", "below", "bench", "berry",
  "beyond", "bicycle", "bitter", "black", "blade", "blame", "blanket", "blast",
  "blaze", "bleak", "bless", "blind", "blood", "blossom", "blue", "board",
  "boat", "body", "bonus", "border", "bottle", "bottom", "bounce", "box",
  "brain", "brand", "brass", "brave", "bread", "breeze", "brick", "bridge",
  "brief", "bright", "bring", "brisk", "broken", "bronze", "brother", "brown",
  "brush", "bubble", "budget", "build", "bullet", "bundle", "burden", "burger",
  "burst", "cabin", "cable", "cactus", "cage", "cake", "calm", "camera",
  "camp", "canal", "cancel", "candle", "candy", "cannon", "canoe", "canvas",
  "canyon", "capable", "capital", "captain", "carbon", "card", "cargo", "carpet",
  "carry", "cart", "castle", "casual", "catalog", "catch", "cattle", "cause",
  "caution", "cave", "ceiling", "celery", "cement", "census", "century", "cereal",
  "certain", "chair", "chalk", "champ", "change", "chaos", "chapter", "charge",
  "chase", "cheap", "check", "cheese", "cherry", "chest", "chicken", "chief",
  "child", "chimney", "choice", "choose", "chronic", "chuckle", "chunk", "churn",
  "cigar", "cinnamon", "circle", "citizen", "city", "civil", "claim", "clap",
  "clarify", "claw", "clay", "clean", "clerk", "clever", "click", "client",
  "cliff", "climb", "clinic", "clip", "clock", "clog", "close", "cloth",
  "cloud", "clown", "club", "clump", "cluster", "clutch", "coach", "coast",
  "coconut", "code", "coffee", "coil", "coin", "collect", "color", "column",
  "combine", "come", "comfort", "comic", "common", "company", "concert", "conduct",
  "confirm", "congress", "connect", "consider", "control", "convince", "cook", "cool",
  "copper", "copy", "coral", "core", "corn", "correct", "cost", "cotton",
  "couch", "country", "couple", "course", "cousin", "cover", "coyote", "crack",
  "cradle", "craft", "cram", "crane", "crash", "crater", "crawl", "crazy",
  "cream", "credit", "creek", "crew", "cricket", "crime", "crisp", "critic",
  "crop", "cross", "crouch", "crowd", "crucial", "cruel", "cruise", "crumble",
];

const WORD_SET = new Set(PASSPHRASE_WORDLIST);

const PASSPHRASE_VAULT_KEY = "stormsale_passphrase_vault_v1";
const BACKUP_VERIFIED_PREFIX = "stormsale_backup_verified_";
const VAULT_SALT = "stormsale_passphrase_vault_salt_2026";
export const BACKUP_UPDATED_EVENT = "stormsale:backup-updated";

export interface PassphraseVaultEntry {
  passphrase: string;
  stellarAddress: string;
  backupVerified: boolean;
  backupVerifiedAt?: number;
  createdAt: number;
}

export interface PassphraseValidationResult {
  valid: boolean;
  words: string[];
  error?: string;
}

/**
 * Overwrites a mutable byte buffer with zeros to minimize secret lifetime in memory.
 */
export function zeroizeBytes(buffer: Uint8Array | null | undefined): void {
  if (buffer && buffer.byteLength > 0) {
    buffer.fill(0);
  }
}

/**
 * Normalizes a 12-word passphrase (lowercase, collapsed whitespace).
 */
export function normalizePassphrase(passphrase: string): string {
  return passphrase
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
}

/**
 * Generates a cryptographically random 12-word backup passphrase.
 */
export function generatePassphrase(): string {
  const randomBytes = new Uint8Array(PASSPHRASE_WORD_COUNT * 2);
  globalThis.crypto.getRandomValues(randomBytes);
  const words: string[] = [];
  for (let i = 0; i < PASSPHRASE_WORD_COUNT; i++) {
    const val = (randomBytes[i * 2] << 8) | randomBytes[i * 2 + 1];
    words.push(PASSPHRASE_WORDLIST[val % PASSPHRASE_WORDLIST.length]);
  }
  zeroizeBytes(randomBytes);
  return words.join(" ");
}

/**
 * Validates that a passphrase contains exactly 12 words from the dictionary.
 */
export function validatePassphrase(passphrase: string): PassphraseValidationResult {
  const normalized = normalizePassphrase(passphrase);
  const words = normalized ? normalized.split(" ") : [];

  if (words.length !== PASSPHRASE_WORD_COUNT) {
    return {
      valid: false,
      words,
      error: `Passphrase must contain exactly ${PASSPHRASE_WORD_COUNT} words (found ${words.length}).`,
    };
  }

  const invalidWords = words.filter((w) => !WORD_SET.has(w));
  if (invalidWords.length > 0) {
    return {
      valid: false,
      words,
      error: `Unrecognized recovery word(s): ${invalidWords.slice(0, 3).join(", ")}.`,
    };
  }

  return { valid: true, words };
}

/**
 * Deterministically derives a Stellar Ed25519 Keypair from a valid 12-word passphrase.
 */
export async function deriveKeypairFromPassphrase(passphrase: string): Promise<Keypair> {
  const validation = validatePassphrase(passphrase);
  if (!validation.valid) {
    throw new Error(validation.error || "Invalid 12-word recovery passphrase.");
  }

  const normalized = validation.words.join(" ");
  const encoded = new TextEncoder().encode(`stormsale:passphrase:v1:${normalized}`);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", encoded);
  const seed = new Uint8Array(digest);
  try {
    return Keypair.fromRawEd25519Seed(Buffer.from(seed));
  } finally {
    zeroizeBytes(encoded);
    zeroizeBytes(seed);
  }
}

/**
 * Picks `count` distinct random 0-based word positions (sorted ascending) for backup verification.
 */
export function pickVerificationIndices(
  wordCount: number = PASSPHRASE_WORD_COUNT,
  count: number = 3,
): number[] {
  const indices: number[] = [];
  const pool = Array.from({ length: wordCount }, (_, i) => i);
  const rand = new Uint8Array(count);
  globalThis.crypto.getRandomValues(rand);

  for (let i = 0; i < count && pool.length > 0; i++) {
    const pick = rand[i] % pool.length;
    indices.push(pool[pick]);
    pool.splice(pick, 1);
  }
  zeroizeBytes(rand);
  return indices.sort((a, b) => a - b);
}

async function deriveVaultCryptoKey(): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    "raw",
    enc.encode(VAULT_SALT),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return globalThis.crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: enc.encode("stormsale_passphrase_kdf_salt"),
      iterations: 100000,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

function setBackupVerifiedFlag(stellarAddress: string, verified: boolean): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(`${BACKUP_VERIFIED_PREFIX}${stellarAddress}`, verified ? "true" : "false");
    window.dispatchEvent(
      new CustomEvent(BACKUP_UPDATED_EVENT, { detail: { stellarAddress, verified } }),
    );
  } catch {
    // Non-blocking when storage is restricted
  }
}

/**
 * Synchronous check for whether a Stellar address has completed passphrase backup verification.
 */
export function isBackupVerified(stellarAddress?: string | null): boolean {
  if (!stellarAddress || typeof window === "undefined") return false;
  try {
    return localStorage.getItem(`${BACKUP_VERIFIED_PREFIX}${stellarAddress}`) === "true";
  } catch {
    return false;
  }
}

/**
 * Encrypts and stores the passphrase entry in the local vault.
 */
export async function savePassphraseToVault(
  passphrase: string,
  stellarAddress: string,
  backupVerified: boolean = false,
): Promise<PassphraseVaultEntry> {
  const entry: PassphraseVaultEntry = {
    passphrase: normalizePassphrase(passphrase),
    stellarAddress,
    backupVerified,
    backupVerifiedAt: backupVerified ? Date.now() : undefined,
    createdAt: Date.now(),
  };

  setBackupVerifiedFlag(stellarAddress, backupVerified);

  if (typeof window !== "undefined" && globalThis.crypto?.subtle) {
    const key = await deriveVaultCryptoKey();
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const plaintext = new TextEncoder().encode(JSON.stringify(entry));
    const ciphertext = await globalThis.crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      plaintext,
    );
    zeroizeBytes(plaintext);

    localStorage.setItem(
      PASSPHRASE_VAULT_KEY,
      JSON.stringify({
        iv: Array.from(iv),
        data: Array.from(new Uint8Array(ciphertext)),
      }),
    );
  }

  return entry;
}

/**
 * Decrypts and returns the stored passphrase vault entry, optionally verifying it matches `stellarAddress`.
 */
export async function loadPassphraseFromVault(
  stellarAddress?: string | null,
): Promise<PassphraseVaultEntry | null> {
  if (typeof window === "undefined" || !globalThis.crypto?.subtle) return null;
  const raw = localStorage.getItem(PASSPHRASE_VAULT_KEY);
  if (!raw) return null;

  try {
    const payload = JSON.parse(raw) as { iv: number[]; data: number[] };
    const key = await deriveVaultCryptoKey();
    const iv = new Uint8Array(payload.iv);
    const data = new Uint8Array(payload.data);
    const decrypted = await globalThis.crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      key,
      data,
    );
    const decoded = new TextDecoder().decode(decrypted);
    const entry = JSON.parse(decoded) as PassphraseVaultEntry;
    if (stellarAddress && entry.stellarAddress !== stellarAddress) {
      return null;
    }
    return entry;
  } catch {
    return null;
  }
}

/**
 * Marks an existing vault entry as backup-verified.
 */
export async function markBackupVerified(stellarAddress: string): Promise<void> {
  setBackupVerifiedFlag(stellarAddress, true);
  const existing = await loadPassphraseFromVault(stellarAddress);
  if (existing) {
    await savePassphraseToVault(existing.passphrase, stellarAddress, true);
  }
}

/**
 * Clears the encrypted passphrase vault and verification flags from storage.
 */
export function clearPassphraseVault(stellarAddress?: string | null): void {
  clearActivePassphraseSession();
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(PASSPHRASE_VAULT_KEY);
    if (stellarAddress) {
      localStorage.removeItem(`${BACKUP_VERIFIED_PREFIX}${stellarAddress}`);
    }
  } catch {
    // ignore storage errors
  }
}


// ---------------------------------------------------------------------------
// Recovery-passphrase vault v2 (128-bit entropy, SLIP-0010 derivation, AES-GCM
// per-entry salt/IV) used by the passkey/passphrase cryptographic signer.
// ---------------------------------------------------------------------------

export const PASSPHRASE_ENTROPY_BYTES = 16; // 128-bit entropy
export const VAULT_SALT_BYTES = 16; // 128-bit per-entry random salt
export const VAULT_IV_BYTES = 12; // 96-bit AES-GCM IV
export const PBKDF2_ITERATIONS = 210_000;
export const PASSPHRASE_VAULT_STORAGE_KEY = "stormsale_passphrase_vault_v2";

const RECOVERY_WORD_INDEX_MAP = new Map<string, number>(
  RECOVERY_WORDLIST.map((word, index) => [word, index]),
);

export interface RecoveryPassphraseValidationResult {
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

function normalizeRecoveryWords(input: string | string[]): string[] {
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
  const checksumBits = (checksumByte >> 4) & 0x0f;

  let bitStream = "";
  for (let i = 0; i < entropy.byteLength; i++) {
    bitStream += entropy[i].toString(2).padStart(8, "0");
  }
  bitStream += checksumBits.toString(2).padStart(4, "0");

  const words: string[] = [];
  for (let i = 0; i < PASSPHRASE_WORD_COUNT; i++) {
    const chunk = bitStream.slice(i * 11, (i + 1) * 11);
    const wordIndex = parseInt(chunk, 2);
    words.push(RECOVERY_WORDLIST[wordIndex]);
  }
  return words.join(" ");
}

/**
 * Generates a high-entropy 12-word recovery passphrase (128-bit entropy via Web Crypto CSPRNG).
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
): Promise<RecoveryPassphraseValidationResult> {
  const words = normalizeRecoveryWords(input);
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
    const idx = RECOVERY_WORD_INDEX_MAP.get(words[i]);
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

export async function saveEncryptedPassphraseVault(
  passphrase: string,
  wrappingSecret?: string | Uint8Array,
  backupVerified: boolean = false,
): Promise<PassphraseVaultRecord> {
  const seed = await deriveEd25519SeedFromPassphrase(passphrase);
  try {
    const keypair = Keypair.fromRawEd25519Seed(Buffer.from(seed));
    const stellarAddress = keypair.publicKey();
    const secret = wrappingSecret ?? normalizeRecoveryWords(passphrase).join(" ");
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

export function clearActivePassphraseSession(): void {
  if (activePassphraseSession) {
    zeroizeBytes(activePassphraseSession.ephemeralKeyBytes);
    activePassphraseSession = null;
  }
}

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
