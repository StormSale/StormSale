import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import { STELLAR_CONFIG } from "../config/stellar";

export const PASSPHRASE_WORD_COUNT = 12;

/**
 * Curated 256-word dictionary for 12-word backup & recovery passphrases.
 * Each word is lowercase, unambiguous, and 3-8 characters long.
 */
export const PASSPHRASE_WORDLIST: readonly string[] = [
  "able",
  "acid",
  "aged",
  "also",
  "anchor",
  "angel",
  "angle",
  "ankle",
  "apple",
  "april",
  "apron",
  "arch",
  "area",
  "arena",
  "armor",
  "army",
  "arrow",
  "asset",
  "atlas",
  "atom",
  "audio",
  "audit",
  "august",
  "aunt",
  "auto",
  "avoid",
  "awake",
  "aware",
  "axis",
  "badge",
  "baker",
  "balance",
  "bamboo",
  "banana",
  "banner",
  "barrel",
  "basic",
  "basin",
  "basket",
  "beach",
  "beacon",
  "beauty",
  "become",
  "before",
  "begin",
  "below",
  "bench",
  "berry",
  "beyond",
  "bicycle",
  "bitter",
  "black",
  "blade",
  "blame",
  "blanket",
  "blast",
  "blaze",
  "bleak",
  "bless",
  "blind",
  "blood",
  "blossom",
  "blue",
  "board",
  "boat",
  "body",
  "bonus",
  "border",
  "bottle",
  "bottom",
  "bounce",
  "box",
  "brain",
  "brand",
  "brass",
  "brave",
  "bread",
  "breeze",
  "brick",
  "bridge",
  "brief",
  "bright",
  "bring",
  "brisk",
  "broken",
  "bronze",
  "brother",
  "brown",
  "brush",
  "bubble",
  "budget",
  "build",
  "bullet",
  "bundle",
  "burden",
  "burger",
  "burst",
  "cabin",
  "cable",
  "cactus",
  "cage",
  "cake",
  "calm",
  "camera",
  "camp",
  "canal",
  "cancel",
  "candle",
  "candy",
  "cannon",
  "canoe",
  "canvas",
  "canyon",
  "capable",
  "capital",
  "captain",
  "carbon",
  "card",
  "cargo",
  "carpet",
  "carry",
  "cart",
  "castle",
  "casual",
  "catalog",
  "catch",
  "cattle",
  "cause",
  "caution",
  "cave",
  "ceiling",
  "celery",
  "cement",
  "census",
  "century",
  "cereal",
  "certain",
  "chair",
  "chalk",
  "champ",
  "change",
  "chaos",
  "chapter",
  "charge",
  "chase",
  "cheap",
  "check",
  "cheese",
  "cherry",
  "chest",
  "chicken",
  "chief",
  "child",
  "chimney",
  "choice",
  "choose",
  "chronic",
  "chuckle",
  "chunk",
  "churn",
  "cigar",
  "cinnamon",
  "circle",
  "citizen",
  "city",
  "civil",
  "claim",
  "clap",
  "clarify",
  "claw",
  "clay",
  "clean",
  "clerk",
  "clever",
  "click",
  "client",
  "cliff",
  "climb",
  "clinic",
  "clip",
  "clock",
  "clog",
  "close",
  "cloth",
  "cloud",
  "clown",
  "club",
  "clump",
  "cluster",
  "clutch",
  "coach",
  "coast",
  "coconut",
  "code",
  "coffee",
  "coil",
  "coin",
  "collect",
  "color",
  "column",
  "combine",
  "come",
  "comfort",
  "comic",
  "common",
  "company",
  "concert",
  "conduct",
  "confirm",
  "congress",
  "connect",
  "consider",
  "control",
  "convince",
  "cook",
  "cool",
  "copper",
  "copy",
  "coral",
  "core",
  "corn",
  "correct",
  "cost",
  "cotton",
  "couch",
  "country",
  "couple",
  "course",
  "cousin",
  "cover",
  "coyote",
  "crack",
  "cradle",
  "craft",
  "cram",
  "crane",
  "crash",
  "crater",
  "crawl",
  "crazy",
  "cream",
  "credit",
  "creek",
  "crew",
  "cricket",
  "crime",
  "crisp",
  "critic",
  "crop",
  "cross",
  "crouch",
  "crowd",
  "crucial",
  "cruel",
  "cruise",
  "crumble",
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
  if (buffer && buffer.byteLength > 0) buffer.fill(0);
}

/**
 * Normalizes a 12-word passphrase (lowercase, collapsed whitespace).
 */
export function normalizePassphrase(passphrase: string): string {
  return passphrase.trim().toLowerCase().split(/\s+/).filter(Boolean).join(" ");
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
  const seed = await deriveEd25519SeedFromPassphrase(passphrase);
  try {
    return Keypair.fromRawEd25519Seed(Buffer.from(seed));
  } finally {
    zeroizeBytes(seed);
  }
}

/**
 * Derives the raw 32-byte Ed25519 seed for a passphrase. This is the single
 * derivation shared by passphrase recovery, passkey registration, and
 * passphrase signing, so all three resolve to the same Stellar account.
 * Caller MUST zeroize the returned buffer after use.
 */
export async function deriveEd25519SeedFromPassphrase(passphrase: string): Promise<Uint8Array> {
  const validation = validatePassphrase(passphrase);
  if (!validation.valid) {
    throw new Error(validation.error || "Invalid 12-word recovery passphrase.");
  }
  const normalized = validation.words.join(" ");
  const encoded = new TextEncoder().encode(`stormsale:passphrase:v1:${normalized}`);
  try {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", encoded);
    return new Uint8Array(digest);
  } finally {
    zeroizeBytes(encoded);
  }
}

/** Generates a fresh 12-word recovery passphrase (see generatePassphrase). */
export async function generateRecoveryPassphrase(): Promise<string> {
  return generatePassphrase();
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

let cachedVaultCryptoKeyPromise: Promise<CryptoKey> | null = null;

async function deriveVaultCryptoKey(): Promise<CryptoKey> {
  if (!cachedVaultCryptoKeyPromise) {
    const enc = new TextEncoder();
    cachedVaultCryptoKeyPromise = (async () => {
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
    })().catch((err) => {
      cachedVaultCryptoKeyPromise = null;
      throw err;
    });
  }
  return cachedVaultCryptoKeyPromise;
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
interface MultiAccountPassphraseStore {
  version: 2;
  latestAddress: string;
  accounts: Record<string, PassphraseVaultEntry>;
}

async function readRawPassphraseStore(): Promise<MultiAccountPassphraseStore | null> {
  if (typeof window === "undefined" || !globalThis.crypto?.subtle) return null;
  const raw = localStorage.getItem(PASSPHRASE_VAULT_KEY);
  if (!raw) return null;
  try {
    const payload = JSON.parse(raw) as { iv: number[]; data: number[] };
    const key = await deriveVaultCryptoKey();
    const iv = new Uint8Array(payload.iv);
    const data = new Uint8Array(payload.data);
    const decrypted = await globalThis.crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data);
    const decoded = new TextDecoder().decode(decrypted);
    const parsed = JSON.parse(decoded) as MultiAccountPassphraseStore | PassphraseVaultEntry;
    if (
      parsed &&
      typeof parsed === "object" &&
      "accounts" in parsed &&
      parsed.accounts &&
      typeof parsed.accounts === "object"
    ) {
      return parsed as MultiAccountPassphraseStore;
    }
    if (
      parsed &&
      typeof parsed === "object" &&
      "stellarAddress" in parsed &&
      typeof parsed.stellarAddress === "string"
    ) {
      const single = parsed as PassphraseVaultEntry;
      return {
        version: 2,
        latestAddress: single.stellarAddress,
        accounts: { [single.stellarAddress]: single },
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function savePassphraseToVault(
  passphrase: string,
  stellarAddress: string,
  backupVerified: boolean = false,
  options?: { isCurrent?: () => boolean },
): Promise<PassphraseVaultEntry> {
  const entry: PassphraseVaultEntry = {
    passphrase: normalizePassphrase(passphrase),
    stellarAddress,
    backupVerified,
    backupVerifiedAt: backupVerified ? Date.now() : undefined,
    createdAt: Date.now(),
  };

  if (options?.isCurrent && !options.isCurrent()) {
    return entry;
  }

  setBackupVerifiedFlag(stellarAddress, backupVerified);

  if (typeof window !== "undefined" && globalThis.crypto?.subtle) {
    const existingStore = await readRawPassphraseStore();
    if (options?.isCurrent && !options.isCurrent()) {
      return entry;
    }
    const nextStore: MultiAccountPassphraseStore = {
      version: 2,
      latestAddress: stellarAddress,
      accounts: {
        ...(existingStore?.accounts ?? {}),
        [stellarAddress]: entry,
      },
    };
    const key = await deriveVaultCryptoKey();
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const plaintext = new TextEncoder().encode(JSON.stringify(nextStore));
    const ciphertext = await globalThis.crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      plaintext,
    );
    zeroizeBytes(plaintext);

    if (options?.isCurrent && !options.isCurrent()) {
      return entry;
    }

    localStorage.setItem(
      PASSPHRASE_VAULT_KEY,
      JSON.stringify({
        iv: Array.from(iv),
        data: Array.from(new Uint8Array(ciphertext)),
      }),
    );
  }

  // Keep the v2 encrypted-seed record in sync so passphrase unlock/signing
  // and loadPassphraseVaultRecord() see accounts created via this entry point.
  try {
    await saveEncryptedPassphraseVault(entry.passphrase, undefined, backupVerified, options);
  } catch {
    // Non-blocking: the v1 entry above is still usable for recovery.
  }

  return entry;
}

/**
 * Decrypts and returns the stored passphrase vault entry, optionally verifying it matches `stellarAddress`.
 */
export async function loadPassphraseFromVault(
  stellarAddress?: string | null,
): Promise<PassphraseVaultEntry | null> {
  const store = await readRawPassphraseStore();
  if (!store) return null;
  if (stellarAddress) {
    return store.accounts[stellarAddress] ?? null;
  }
  return store.accounts[store.latestAddress] ?? Object.values(store.accounts)[0] ?? null;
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
    localStorage.removeItem(PASSPHRASE_VAULT_STORAGE_KEY);
    if (stellarAddress) {
      localStorage.removeItem(`${BACKUP_VERIFIED_PREFIX}${stellarAddress}`);
    }
  } catch {
    // ignore storage errors
  }
}

// ---------------------------------------------------------------------------
// AES-256-GCM encrypted-seed vault + in-memory passphrase signing session.
// Union of the hardened signer vault (per-entry random salt/IV, PBKDF2-SHA256)
// with the backup/recovery entry vault above; both share one derivation.
// ---------------------------------------------------------------------------

export const VAULT_SALT_BYTES = 16;
export const VAULT_IV_BYTES = 12;
export const PBKDF2_ITERATIONS = 210_000;
export const PASSPHRASE_VAULT_STORAGE_KEY = "stormsale_passphrase_vault_v2";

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

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function deriveAesGcmWrappingKey(
  secretMaterial: string | Uint8Array,
  salt: Uint8Array,
  iterations: number,
): Promise<CryptoKey> {
  const rawMaterial =
    typeof secretMaterial === "string" ? new TextEncoder().encode(secretMaterial) : secretMaterial;
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    "raw",
    rawMaterial.slice().buffer,
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  if (typeof secretMaterial === "string") zeroizeBytes(rawMaterial);
  return globalThis.crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt.slice().buffer, iterations, hash: "SHA-256" },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** Encrypts plaintext with AES-256-GCM using a fresh random salt and IV. */
export async function encryptVaultData(
  plaintext: Uint8Array,
  secretMaterial: string | Uint8Array,
  options?: {
    kdf?: "PBKDF2-SHA256" | "WEBAUTHN-PRF";
    iterations?: number;
    prfCredentialId?: string;
  },
): Promise<EncryptedVaultEnvelope> {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(VAULT_SALT_BYTES));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(VAULT_IV_BYTES));
  const iterations = options?.iterations ?? PBKDF2_ITERATIONS;
  const wrappingKey = await deriveAesGcmWrappingKey(secretMaterial, salt, iterations);
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv.slice().buffer },
    wrappingKey,
    plaintext.slice().buffer,
  );
  return {
    version: 2,
    kdf: options?.kdf ?? "PBKDF2-SHA256",
    iterations,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
    ...(options?.prfCredentialId ? { prfCredentialId: options.prfCredentialId } : {}),
  };
}

/** Decrypts an AES-256-GCM envelope using its stored per-entry salt and IV. */
export async function decryptVaultData(
  envelope: EncryptedVaultEnvelope,
  secretMaterial: string | Uint8Array,
): Promise<Uint8Array> {
  const salt = base64ToBytes(envelope.salt);
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);
  const wrappingKey = await deriveAesGcmWrappingKey(secretMaterial, salt, envelope.iterations);
  const plaintext = await globalThis.crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv.slice().buffer },
    wrappingKey,
    ciphertext.slice().buffer,
  );
  return new Uint8Array(plaintext);
}

/**
 * Encrypts the passphrase-derived seed (wrapped by the passphrase itself
 * unless a wrapping secret is supplied) and persists the v2 vault record.
 */
export async function saveEncryptedPassphraseVault(
  passphrase: string,
  wrappingSecret?: string | Uint8Array,
  backupVerified: boolean = false,
  options?: { isCurrent?: () => boolean },
): Promise<PassphraseVaultRecord> {
  const seed = await deriveEd25519SeedFromPassphrase(passphrase);
  try {
    const stellarAddress = Keypair.fromRawEd25519Seed(Buffer.from(seed)).publicKey();
    const secret = wrappingSecret ?? normalizePassphrase(passphrase);
    const encryptedSeed = await encryptVaultData(seed, secret);
    const record: PassphraseVaultRecord = {
      stellarAddress,
      encryptedSeed,
      createdAt: Date.now(),
      backupVerified,
    };
    if (
      (!options?.isCurrent || options.isCurrent()) &&
      typeof window !== "undefined" &&
      window.localStorage
    ) {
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

/**
 * Unlocks an in-memory passphrase signing session (seed held only as an
 * AES-GCM envelope under an ephemeral key) and persists the vault records.
 */
export async function unlockPassphraseSession(
  passphrase: string,
  backupVerified: boolean = true,
  options?: { isCurrent?: () => boolean; persist?: boolean },
): Promise<{ stellarAddress: string; record: PassphraseVaultRecord }> {
  const seed = await deriveEd25519SeedFromPassphrase(passphrase);
  try {
    const stellarAddress = Keypair.fromRawEd25519Seed(Buffer.from(seed)).publicKey();
    const ephemeralKeyBytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
    const envelope = await encryptVaultData(seed, ephemeralKeyBytes, { iterations: 100_000 });
    if (options?.isCurrent && !options.isCurrent()) {
      zeroizeBytes(ephemeralKeyBytes);
      return {
        stellarAddress,
        record: {
          stellarAddress,
          encryptedSeed: envelope,
          createdAt: Date.now(),
          backupVerified,
        },
      };
    }
    clearActivePassphraseSession();
    activePassphraseSession = { stellarAddress, envelope, ephemeralKeyBytes };
    // Persist vault records unless caller just loaded the already-saved entry.
    if (options?.persist !== false) {
      await savePassphraseToVault(passphrase, stellarAddress, backupVerified, options);
    }
    const record = loadPassphraseVaultRecord() ?? {
      stellarAddress,
      encryptedSeed: envelope,
      createdAt: Date.now(),
      backupVerified,
    };
    return { stellarAddress, record };
  } finally {
    zeroizeBytes(seed);
  }
}

/**
 * Signs a prepared XDR with the active passphrase session, an explicitly
 * supplied recovery passphrase, or the stored vault entry (address-checked).
 * Throws when no passphrase material is available; never fabricates a signature.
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
      const entry = await loadPassphraseFromVault();
      if (!entry) {
        throw new Error(
          "Passphrase session is locked. Please unlock with your 12-word recovery passphrase.",
        );
      }
      seed = await deriveEd25519SeedFromPassphrase(entry.passphrase);
      const address = Keypair.fromRawEd25519Seed(Buffer.from(seed)).publicKey();
      if (address !== entry.stellarAddress) {
        throw new Error("Passphrase vault entry does not match its Stellar address.");
      }
    }
    const keypair = Keypair.fromRawEd25519Seed(Buffer.from(seed));
    const tx = TransactionBuilder.fromXDR(preparedXdr, networkPassphrase);
    tx.sign(keypair);
    return tx.toXDR();
  } finally {
    zeroizeBytes(seed);
  }
}
