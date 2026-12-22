/// <reference lib="webworker" />

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

interface WorkerRequest {
  id: number;
  op: "encrypt" | "decrypt";
  keyRaw: ArrayBuffer;
  payload?: object;
  envelope?: string;
}

function base64Encode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64Decode(input: string): Uint8Array<ArrayBuffer> {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function importAesKey(raw: ArrayBuffer): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { id, op, keyRaw } = event.data;
  try {
    const key = await importAesKey(keyRaw);
    if (op === "encrypt") {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const plaintext = TEXT_ENCODER.encode(JSON.stringify(event.data.payload ?? {}));
      const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);
      const envelope = base64Encode(
        TEXT_ENCODER.encode(
          JSON.stringify({
            v: 1,
            alg: "AES-GCM-256",
            iv: base64Encode(iv),
            data: base64Encode(new Uint8Array(ct)),
          }),
        ),
      );
      self.postMessage({ id, ok: true, result: envelope });
      return;
    }

    const env = JSON.parse(TEXT_DECODER.decode(base64Decode(event.data.envelope ?? "")));
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: base64Decode(env.iv) },
      key,
      base64Decode(env.data),
    );
    self.postMessage({
      id,
      ok: true,
      result: JSON.parse(TEXT_DECODER.decode(pt)),
    });
  } catch (error) {
    self.postMessage({
      id,
      ok: false,
      error: error instanceof Error ? error.message : "Crypto worker failed",
    });
  }
};
