export interface StrKeyValidationResult {
  valid: boolean;
  type: "public" | "secret" | "contract" | "unknown";
  rawHex: string | null;
  error?: string;
}

export const MAINNET_KEY_WARNING =
  "WARNING: Testnet developer sandbox keys only. Never use generated keys on Stellar Mainnet.";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function crc16Xmodem(bytes: Uint8Array): number {
  let crc = 0x0000;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

export function encodeBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function decodeBase32(input: string): Uint8Array | null {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of input) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

export function encodeStrKey(versionByte: number, payload: Uint8Array): string {
  const body = new Uint8Array(1 + payload.length);
  body[0] = versionByte;
  body.set(payload, 1);
  const checksum = crc16Xmodem(body);
  const full = new Uint8Array(body.length + 2);
  full.set(body, 0);
  full[body.length] = checksum & 0xff;
  full[body.length + 1] = (checksum >>> 8) & 0xff;
  return encodeBase32(full);
}

export function validateStrKey(key: string): StrKeyValidationResult {
  const trimmed = key.trim();
  if (trimmed.length !== 56) {
    return { valid: false, type: "unknown", rawHex: null, error: "StrKey must be 56 characters." };
  }
  const decoded = decodeBase32(trimmed);
  if (!decoded || decoded.length !== 35) {
    return { valid: false, type: "unknown", rawHex: null, error: "Invalid Base32 encoding." };
  }
  const version = decoded[0];
  const payload = decoded.slice(1, 33);
  const expectedChecksum = decoded[33] | (decoded[34] << 8);
  const actualChecksum = crc16Xmodem(decoded.slice(0, 33));
  if (expectedChecksum !== actualChecksum) {
    return { valid: false, type: "unknown", rawHex: null, error: "Invalid StrKey CRC16 checksum." };
  }
  const type =
    version === 6 << 3
      ? "public"
      : version === 18 << 3
        ? "secret"
        : version === 2 << 3
          ? "contract"
          : "unknown";
  if (type === "unknown") {
    return { valid: false, type: "unknown", rawHex: null, error: "Unsupported StrKey version byte." };
  }
  const rawHex = Array.from(payload, (b) => b.toString(16).padStart(2, "0")).join("");
  return { valid: true, type, rawHex };
}

export function maskSecretKey(secret: string): string {
  if (secret.length <= 10) return "****";
  return `${secret.slice(0, 4)}...${secret.slice(-4)}`;
}
