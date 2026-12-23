import { describe, expect, it } from "vitest";
import { decryptPayload, encryptPayload, generateAESKey } from "../lib/crypto";

describe("AES crypto worker bridge (#77)", () => {
  it("encrypts and decrypts a payload through the worker or main-thread fallback", async () => {
    const key = await generateAESKey();
    const envelope = await encryptPayload({ saleId: "s-1", amount: 12 }, key);
    await expect(decryptPayload(envelope, key)).resolves.toEqual({ saleId: "s-1", amount: 12 });
  });
});
