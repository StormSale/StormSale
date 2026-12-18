/**
 * Client-side cryptographic playground primitives (Issue #187).
 *
 * Everything in this module runs in the browser through WebCrypto:
 *   1. ECDH over P-256 establishes a shared secret between the ephemeral
 *      private key and the recipient public key.
 *   2. HKDF-SHA-256 derives a 256-bit AES-GCM key from that shared secret.
 *   3. AES-256-GCM encrypts the payload with a fresh 96-bit IV and returns a
 *      detached 128-bit authentication tag (NIST SP 800-38D).
 *
 * No plaintext, key material, ciphertext or tag is ever sent over the network.
 */

export const CRYPTO_PLAYGROUND_CURVE = "P-256" as const;
export const CRYPTO_PLAYGROUND_ALGORITHM = "AES-256-GCM" as const;
export const CRYPTO_PLAYGROUND_KDF = "HKDF-SHA-256" as const;
export const AES_GCM_IV_BYTES = 12;
export const AES_GCM_TAG_BYTES = 16;

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();
const HKDF_SALT = TEXT_ENCODER.encode("stormsale-crypto-playground-v1");
const HKDF_INFO = TEXT_ENCODER.encode("stormsale-aes-256-gcm");

export interface CryptoPlaygroundKeyPair {
  /** Base64 raw uncompressed P-256 public key (65 bytes, starts with 0x04). */
  publicKey: string;
  /** Base64 PKCS#8 private key. */
  privateKey: string;
}

export interface EcdhEncryptedPayload {
  ciphertext: string;
  /** base64 96-bit (12 byte) initialization vector. */
  iv: string;
  /** base64 128-bit (16 byte) GCM authentication tag. */
  authTag: string;
  /** base64 ciphertext || authTag (what WebCrypto returns). */
  combined: string;
  algorithm: typeof CRYPTO_PLAYGROUND_ALGORITHM;
  keyExchange: "ECDH-P-256";
  kdf: typeof CRYPTO_PLAYGROUND_KDF;
  plaintextLength: number;
}

export interface CryptoPlaygroundSelfTestResult {
  passed: boolean;
  plaintext: string;
  decrypted: string;
  ciphertext: string;
  iv: string;
  authTag: string;
  tagVerified: boolean;
  tamperedCiphertextRejected: boolean;
  durationMs: number;
}

function getSubtle(): SubtleCrypto {
  const subtle =
    globalThis.crypto?.subtle ??
    (globalThis as unknown as { webcrypto?: Crypto }).webcrypto?.subtle;
  if (!subtle) {
    throw new Error("WebCrypto SubtleCrypto is unavailable in this environment.");
  }
  return subtle;
}

function getCrypto(): Crypto {
  const c = globalThis.crypto ?? (globalThis as unknown as { webcrypto?: Crypto }).webcrypto;
  if (!c) {
    throw new Error("Secure random number generator is unavailable in this environment.");
  }
  return c;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToBytes(input: string): Uint8Array<ArrayBuffer> {
  const normalized = input
    .trim()
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .replace(/\s+/g, "");
  if (!normalized || !/^[A-Za-z0-9+/=]+$/.test(normalized)) {
    throw new Error("Invalid base64 key or payload encoding.");
  }
  const padded =
    normalized.length % 4 === 0 ? normalized : normalized + "=".repeat(4 - (normalized.length % 4));
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new Error("Invalid base64 key or payload encoding.");
  }
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.replace(/^0x/i, "").replace(/\s+/g, "");
  if (clean.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(clean)) {
    throw new Error("Invalid hexadecimal key encoding.");
  }
  const bytes = new Uint8Array(new ArrayBuffer(clean.length / 2));
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function stripPem(value: string): string {
  return value
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\s+/g, "");
}

function decodeKeyBytes(value: string): Uint8Array<ArrayBuffer> {
  const trimmed = value.trim();
  if (!trimmed) throw new Error("Key material is required.");
  if (/^[0-9a-fA-F\s]+$/.test(trimmed) && !trimmed.includes("+") && !trimmed.includes("/")) {
    return hexToBytes(trimmed);
  }
  return base64ToBytes(stripPem(trimmed));
}

function concatBytes(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const result = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function randomIv(iv?: Uint8Array): Uint8Array<ArrayBuffer> {
  if (iv) {
    if (iv.length !== AES_GCM_IV_BYTES) {
      throw new Error(`AES-GCM IV must be exactly ${AES_GCM_IV_BYTES} bytes (96 bits).`);
    }
    const copy = new Uint8Array(new ArrayBuffer(iv.length));
    copy.set(iv);
    return copy;
  }
  const generated = new Uint8Array(new ArrayBuffer(AES_GCM_IV_BYTES));
  getCrypto().getRandomValues(generated);
  return generated;
}

async function importEcdhPublicKey(input: string): Promise<CryptoKey> {
  const trimmed = input.trim();
  if (!trimmed) throw new Error("Recipient public key is required.");
  const subtle = getSubtle();

  if (trimmed.startsWith("{")) {
    let jwk: JsonWebKey;
    try {
      jwk = JSON.parse(trimmed) as JsonWebKey;
    } catch {
      throw new Error("Public key JSON could not be parsed.");
    }
    try {
      return await subtle.importKey(
        "jwk",
        { ...jwk, kty: jwk.kty ?? "EC", crv: jwk.crv ?? CRYPTO_PLAYGROUND_CURVE },
        { name: "ECDH", namedCurve: CRYPTO_PLAYGROUND_CURVE },
        true,
        [],
      );
    } catch {
      throw new Error("Invalid P-256 public key JWK.");
    }
  }

  let raw = decodeKeyBytes(trimmed);
  if (raw.length === 64) {
    // Allow raw x||y without the 0x04 uncompressed prefix.
    const prefixed = new Uint8Array(new ArrayBuffer(65));
    prefixed[0] = 0x04;
    prefixed.set(raw, 1);
    raw = prefixed;
  }
  if (raw.length !== 65 || raw[0] !== 0x04) {
    throw new Error(
      "Recipient public key must be a base64/JWK P-256 public key (65-byte uncompressed point).",
    );
  }

  try {
    return await subtle.importKey(
      "raw",
      raw,
      { name: "ECDH", namedCurve: CRYPTO_PLAYGROUND_CURVE },
      true,
      [],
    );
  } catch {
    throw new Error("Invalid P-256 public key.");
  }
}

async function importEcdhPrivateKey(input: string): Promise<CryptoKey> {
  const trimmed = input.trim();
  if (!trimmed) throw new Error("Ephemeral private key is required.");
  const subtle = getSubtle();

  if (trimmed.startsWith("{")) {
    let jwk: JsonWebKey;
    try {
      jwk = JSON.parse(trimmed) as JsonWebKey;
    } catch {
      throw new Error("Private key JSON could not be parsed.");
    }
    try {
      return await subtle.importKey(
        "jwk",
        { ...jwk, kty: jwk.kty ?? "EC", crv: jwk.crv ?? CRYPTO_PLAYGROUND_CURVE },
        { name: "ECDH", namedCurve: CRYPTO_PLAYGROUND_CURVE },
        true,
        ["deriveBits", "deriveKey"],
      );
    } catch {
      throw new Error("Invalid P-256 private key JWK.");
    }
  }

  const raw = decodeKeyBytes(trimmed);
  try {
    return await subtle.importKey(
      "pkcs8",
      raw,
      { name: "ECDH", namedCurve: CRYPTO_PLAYGROUND_CURVE },
      true,
      ["deriveBits", "deriveKey"],
    );
  } catch {
    throw new Error("Private key must be a base64/JWK PKCS#8 P-256 private key.");
  }
}

/**
 * Generates an extractable ECDH P-256 keypair and serializes it in a format the
 * playground inputs accept.
 */
export async function generateEcdhKeyPair(): Promise<CryptoPlaygroundKeyPair> {
  const subtle = getSubtle();
  const keyPair = await subtle.generateKey(
    { name: "ECDH", namedCurve: CRYPTO_PLAYGROUND_CURVE },
    true,
    ["deriveBits", "deriveKey"],
  );
  const publicKey = await subtle.exportKey("raw", keyPair.publicKey);
  const privateKey = await subtle.exportKey("pkcs8", keyPair.privateKey);
  return {
    publicKey: bytesToBase64(new Uint8Array(publicKey)),
    privateKey: bytesToBase64(new Uint8Array(privateKey)),
  };
}

/** Alias with an explicit, descriptive name for UI callers. */
export const generateCryptoPlaygroundKeypair = generateEcdhKeyPair;

/**
 * Derives the AES-256-GCM key from an ECDH shared secret (HKDF-SHA-256).
 * Works for both encryption (ephemeral private + recipient public) and
 * decryption (recipient private + ephemeral public).
 */
export async function deriveSharedAesKey(
  privateKeyInput: string,
  publicKeyInput: string,
): Promise<CryptoKey> {
  const subtle = getSubtle();
  const privateKey = await importEcdhPrivateKey(privateKeyInput);
  const publicKey = await importEcdhPublicKey(publicKeyInput);

  let sharedSecret: ArrayBuffer;
  try {
    sharedSecret = await subtle.deriveBits(
      { name: "ECDH", public: publicKey },
      privateKey,
      256,
    );
  } catch {
    throw new Error("ECDH key agreement failed. Check the key pair and curve.");
  }

  const hkdfKey = await subtle.importKey("raw", sharedSecret, "HKDF", false, ["deriveKey"]);
  return subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: HKDF_SALT,
      info: HKDF_INFO,
    },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function encryptWithAesKey(
  plaintext: string,
  aesKey: CryptoKey,
  ivInput?: Uint8Array,
): Promise<EcdhEncryptedPayload> {
  if (typeof plaintext !== "string" || plaintext.length === 0) {
    throw new Error("Plaintext payload is required.");
  }
  const subtle = getSubtle();
  const iv = randomIv(ivInput);
  const plaintextBytes = TEXT_ENCODER.encode(plaintext);

  let encrypted: ArrayBuffer;
  try {
    encrypted = await subtle.encrypt(
      { name: "AES-GCM", iv, tagLength: AES_GCM_TAG_BYTES * 8 },
      aesKey,
      plaintextBytes,
    );
  } catch {
    throw new Error("AES-256-GCM encryption failed.");
  }

  const combined = new Uint8Array(encrypted);
  if (combined.length < AES_GCM_TAG_BYTES) {
    throw new Error("Encryption produced an invalid AES-GCM envelope.");
  }
  const ciphertext = combined.slice(0, combined.length - AES_GCM_TAG_BYTES);
  const authTag = combined.slice(combined.length - AES_GCM_TAG_BYTES);

  return {
    ciphertext: bytesToBase64(ciphertext),
    iv: bytesToBase64(iv),
    authTag: bytesToBase64(authTag),
    combined: bytesToBase64(combined),
    algorithm: CRYPTO_PLAYGROUND_ALGORITHM,
    keyExchange: "ECDH-P-256",
    kdf: CRYPTO_PLAYGROUND_KDF,
    plaintextLength: plaintextBytes.length,
  };
}

export async function decryptWithAesKey(
  payload: Pick<EcdhEncryptedPayload, "ciphertext" | "iv" | "authTag">,
  aesKey: CryptoKey,
): Promise<string> {
  const subtle = getSubtle();
  const iv = base64ToBytes(payload.iv);
  if (iv.length !== AES_GCM_IV_BYTES) {
    throw new Error(`Invalid IV length: expected ${AES_GCM_IV_BYTES} bytes (96 bits).`);
  }
  const ciphertext = base64ToBytes(payload.ciphertext);
  const authTag = base64ToBytes(payload.authTag);
  if (authTag.length !== AES_GCM_TAG_BYTES) {
    throw new Error(`Invalid authentication tag length: expected ${AES_GCM_TAG_BYTES} bytes.`);
  }
  if (ciphertext.length === 0) {
    throw new Error("Ciphertext is required.");
  }

  const combined = concatBytes(ciphertext, authTag);
  try {
    const decrypted = await subtle.decrypt(
      { name: "AES-GCM", iv, tagLength: AES_GCM_TAG_BYTES * 8 },
      aesKey,
      combined,
    );
    return TEXT_DECODER.decode(decrypted);
  } catch {
    throw new Error(
      "NIST SP 800-38D authentication tag verification failed: ciphertext or tag was modified.",
    );
  }
}

/**
 * High-level ECDH + AES-256-GCM encryption using the three playground inputs:
 * plaintext, recipient public key, and ephemeral private key.
 */
export async function encryptPayloadWithEcdh(params: {
  plaintext: string;
  recipientPublicKey: string;
  ephemeralPrivateKey: string;
  iv?: Uint8Array;
}): Promise<EcdhEncryptedPayload> {
  if (!params.plaintext) throw new Error("Plaintext payload is required.");
  if (!params.recipientPublicKey.trim()) throw new Error("Recipient public key is required.");
  if (!params.ephemeralPrivateKey.trim()) throw new Error("Ephemeral private key is required.");

  const aesKey = await deriveSharedAesKey(
    params.ephemeralPrivateKey,
    params.recipientPublicKey,
  );
  return encryptWithAesKey(params.plaintext, aesKey, params.iv);
}

/**
 * High-level decryption counterpart: derives the same AES key from the
 * recipient private key + ephemeral public key, then verifies the GCM tag
 * while decrypting. Throws on any tampering.
 */
export async function decryptPayloadWithEcdh(params: {
  payload: Pick<EcdhEncryptedPayload, "ciphertext" | "iv" | "authTag">;
  recipientPrivateKey: string;
  ephemeralPublicKey: string;
}): Promise<string> {
  if (!params.recipientPrivateKey.trim()) throw new Error("Recipient private key is required.");
  if (!params.ephemeralPublicKey.trim()) throw new Error("Ephemeral public key is required.");

  const aesKey = await deriveSharedAesKey(
    params.recipientPrivateKey,
    params.ephemeralPublicKey,
  );
  return decryptWithAesKey(params.payload, aesKey);
}

/**
 * NIST SP 800-38D verification helper: returns true only when the GCM
 * authentication tag authenticates the ciphertext and IV.
 */
export async function verifyGcmAuthenticationTag(params: {
  payload: Pick<EcdhEncryptedPayload, "ciphertext" | "iv" | "authTag">;
  recipientPrivateKey: string;
  ephemeralPublicKey: string;
}): Promise<boolean> {
  try {
    await decryptPayloadWithEcdh(params);
    return true;
  } catch {
    return false;
  }
}

/** Deterministically mutates one bit of the ciphertext for tag-tamper tests. */
export function tamperCiphertext(ciphertextBase64: string): string {
  const bytes = base64ToBytes(ciphertextBase64);
  if (bytes.length === 0) throw new Error("Ciphertext is empty.");
  bytes[0] ^= 0x01;
  return bytesToBase64(bytes);
}

/**
 * Runs a full client-side round trip: keygen, ECDH, encrypt, decrypt, tag check
 * and tamper rejection.
 */
export async function runCryptoPlaygroundSelfTest(
  plaintext = "StormSale NIST SP 800-38D client-side verification payload",
): Promise<CryptoPlaygroundSelfTestResult> {
  const started = typeof performance !== "undefined" ? performance.now() : Date.now();
  const recipient = await generateEcdhKeyPair();
  const ephemeral = await generateEcdhKeyPair();

  const encrypted = await encryptPayloadWithEcdh({
    plaintext,
    recipientPublicKey: recipient.publicKey,
    ephemeralPrivateKey: ephemeral.privateKey,
  });

  const decrypted = await decryptPayloadWithEcdh({
    payload: encrypted,
    recipientPrivateKey: recipient.privateKey,
    ephemeralPublicKey: ephemeral.publicKey,
  });

  const tagVerified = await verifyGcmAuthenticationTag({
    payload: encrypted,
    recipientPrivateKey: recipient.privateKey,
    ephemeralPublicKey: ephemeral.publicKey,
  });

  let tamperedCiphertextRejected = false;
  try {
    await decryptPayloadWithEcdh({
      payload: {
        ...encrypted,
        ciphertext: tamperCiphertext(encrypted.ciphertext),
      },
      recipientPrivateKey: recipient.privateKey,
      ephemeralPublicKey: ephemeral.publicKey,
    });
  } catch {
    tamperedCiphertextRejected = true;
  }

  const ended = typeof performance !== "undefined" ? performance.now() : Date.now();
  return {
    passed: decrypted === plaintext && tagVerified && tamperedCiphertextRejected,
    plaintext,
    decrypted,
    ciphertext: encrypted.ciphertext,
    iv: encrypted.iv,
    authTag: encrypted.authTag,
    tagVerified,
    tamperedCiphertextRejected,
    durationMs: Math.max(0, Math.round((ended - started) * 100) / 100),
  };
}
