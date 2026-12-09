import { describe, it, expect } from "vitest";
import {
  MAINNET_KEY_WARNING,
  encodeStrKey,
  maskSecretKey,
  validateStrKey,
} from "./devSandboxKeypair";

describe("devSandboxKeypair", () => {
  it("encodes and validates Stellar G public keys and S secret keys with CRC16", () => {
    const raw = new Uint8Array(32).map((_, i) => i + 1);
    const pub = encodeStrKey(6 << 3, raw);
    const sec = encodeStrKey(18 << 3, raw);

    expect(pub.startsWith("G")).toBe(true);
    expect(sec.startsWith("S")).toBe(true);

    const pubRes = validateStrKey(pub);
    expect(pubRes.valid).toBe(true);
    expect(pubRes.type).toBe("public");
    expect(pubRes.rawHex).toHaveLength(64);

    const secRes = validateStrKey(sec);
    expect(secRes.valid).toBe(true);
    expect(secRes.type).toBe("secret");
  });

  it("rejects corrupted StrKey checksums and masks secrets safely", () => {
    const raw = new Uint8Array(32).fill(7);
    const pub = encodeStrKey(6 << 3, raw);
    const tampered = pub.slice(0, -1) + (pub.endsWith("A") ? "B" : "A");
    const res = validateStrKey(tampered);
    expect(res.valid).toBe(false);
    expect(res.error).toContain("checksum");
    expect(maskSecretKey(pub)).toMatch(/^G.{3}\.\.\..{4}$/);
    expect(MAINNET_KEY_WARNING).toContain("Mainnet");
  });
});
