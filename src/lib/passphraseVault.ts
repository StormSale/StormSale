import { Keypair } from "@stellar/stellar-sdk";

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
export function zeroizeBytes(buffer: Uint8Array): void {
  buffer.fill(0);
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
export interface EncryptedVaultEnvelope {
  v: 1;
  iv: string;
  ciphertext: string;
}

export const generateRecoveryPassphrase = generatePassphrase;

export async function deriveEd25519SeedFromPassphrase(passphrase: string): Promise<Uint8Array> {
  const kp = await deriveKeypairFromPassphrase(passphrase);
  return new Uint8Array(kp.rawSecretKey());
}

export async function encryptVaultData(
  plaintext: Uint8Array,
  secret: Uint8Array,
): Promise<EncryptedVaultEnvelope> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const keyMaterial = new Uint8Array(secret).slice(0, 32);
  const key = await crypto.subtle.importKey("raw", keyMaterial, "AES-GCM", false, ["encrypt"]);
  const cipherBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new Uint8Array(plaintext));
  return {
    v: 1,
    iv: btoa(String.fromCharCode(...iv)),
    ciphertext: btoa(String.fromCharCode(...new Uint8Array(cipherBuf))),
  };
}

export async function decryptVaultData(
  envelope: EncryptedVaultEnvelope,
  secret: Uint8Array,
): Promise<Uint8Array> {
  const iv = Uint8Array.from(atob(envelope.iv), (c) => c.charCodeAt(0));
  const data = Uint8Array.from(atob(envelope.ciphertext), (c) => c.charCodeAt(0));
  const keyMaterial = new Uint8Array(secret).slice(0, 32);
  const key = await crypto.subtle.importKey("raw", keyMaterial, "AES-GCM", false, ["decrypt"]);
  const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data);
  return new Uint8Array(plainBuf);
}

export function clearPassphraseVault(stellarAddress?: string | null): void {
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

