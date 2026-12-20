// @vitest-environment jsdom
import { Buffer } from "buffer";
globalThis.Buffer = Buffer;

if (typeof TextEncoder !== "undefined") {
  const origEncode = TextEncoder.prototype.encode;
  TextEncoder.prototype.encode = (function (this: TextEncoder, input?: string) {
    const arr = origEncode.call(this, input);
    return Buffer.from(arr) as unknown as Uint8Array;
  }) as unknown as typeof TextEncoder.prototype.encode;
}

import { describe, expect, it, vi } from "vitest";

describe("crypto.worker encrypt handler", () => {
  it("encrypts payloads through the worker onmessage handler", async () => {
    await import("../lib/crypto.worker");
    const postMessage = vi.fn();
    (self as unknown as { postMessage: typeof postMessage }).postMessage = postMessage;

    const key = await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      true,
      ["encrypt", "decrypt"],
    );
    const keyRaw = await crypto.subtle.exportKey("raw", key);
    const handler = (self as unknown as {
      onmessage: (event: { data: Record<string, unknown> }) => Promise<void>;
    }).onmessage;

    await handler({
      data: { id: 7, op: "encrypt", keyRaw, payload: { hello: "worker" } },
    });

    expect(postMessage).toHaveBeenCalledTimes(1);
    const message = postMessage.mock.calls[0][0] as { id: number; ok: boolean; result: string };
    expect(message.id).toBe(7);
    expect(message.ok).toBe(true);
    const envelope = JSON.parse(atob(message.result)) as {
      v: number;
      alg: string;
      iv: string;
      data: string;
    };
    expect(envelope.v).toBe(1);
    expect(envelope.alg).toBe("AES-GCM-256");
    expect(envelope.iv.length).toBeGreaterThan(0);
    expect(envelope.data.length).toBeGreaterThan(0);
  });
});
