export interface PlaygroundEncryptedPayload {
  ciphertextHex: string;
  ivHex: string;
  authTagHex: string;
  ephemeralPublicKeyJwk: JsonWebKey;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  if (clean.length % 2 !== 0) {
    throw new Error("Invalid hex length");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export async function generateEcdhKeyPair(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveKey"],
  );
}

export async function encryptWithEcdhAesGcm(
  plaintext: string,
  recipientPublicKey: CryptoKey,
): Promise<PlaygroundEncryptedPayload> {
  const ephemeral = await generateEcdhKeyPair();
  const sharedAesKey = await crypto.subtle.deriveKey(
    { name: "ECDH", public: recipientPublicKey },
    ephemeral.privateKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );

  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const encryptedBuffer = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, tagLength: 128 },
    sharedAesKey,
    encoded,
  );
  const encryptedBytes = new Uint8Array(encryptedBuffer);
  const ciphertext = encryptedBytes.slice(0, encryptedBytes.length - 16);
  const authTag = encryptedBytes.slice(encryptedBytes.length - 16);
  const ephemeralPublicKeyJwk = await crypto.subtle.exportKey("jwk", ephemeral.publicKey);

  return {
    ciphertextHex: bytesToHex(ciphertext),
    ivHex: bytesToHex(iv),
    authTagHex: bytesToHex(authTag),
    ephemeralPublicKeyJwk,
  };
}

export async function decryptWithEcdhAesGcm(
  payload: PlaygroundEncryptedPayload,
  recipientPrivateKey: CryptoKey,
): Promise<string> {
  const ephemeralPublicKey = await crypto.subtle.importKey(
    "jwk",
    payload.ephemeralPublicKeyJwk,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const sharedAesKey = await crypto.subtle.deriveKey(
    { name: "ECDH", public: ephemeralPublicKey },
    recipientPrivateKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );

  const iv = hexToBytes(payload.ivHex);
  const ciphertext = hexToBytes(payload.ciphertextHex);
  const authTag = hexToBytes(payload.authTagHex);
  const combined = new Uint8Array(ciphertext.length + authTag.length);
  combined.set(ciphertext, 0);
  combined.set(authTag, ciphertext.length);

  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv, tagLength: 128 },
    sharedAesKey,
    combined,
  );
  return new TextDecoder().decode(decrypted);
}
