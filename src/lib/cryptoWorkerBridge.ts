type Pending = {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
};

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();

function getWorker(): Worker | null {
  if (typeof Worker === "undefined") return null;
  if (!worker) {
    worker = new Worker(new URL("./crypto.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; result?: unknown; error?: string }>) => {
      const job = pending.get(event.data.id);
      if (!job) return;
      pending.delete(event.data.id);
      if (event.data.ok) job.resolve(event.data.result);
      else job.reject(new Error(event.data.error || "Crypto worker failed"));
    };
  }
  return worker;
}

async function post(op: "encrypt" | "decrypt", key: CryptoKey, extra: Record<string, unknown>) {
  const instance = getWorker();
  if (!instance) return null;
  const keyRaw = await crypto.subtle.exportKey("raw", key);
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    instance.postMessage({ id, op, keyRaw, ...extra });
  });
}

export async function encryptPayloadInWorker(
  payload: object,
  aesKey: CryptoKey,
): Promise<string | null> {
  try {
    const result = await post("encrypt", aesKey, { payload });
    return typeof result === "string" ? result : null;
  } catch {
    return null;
  }
}

export async function decryptPayloadInWorker(
  envelope: string,
  aesKey: CryptoKey,
): Promise<object | null> {
  try {
    const result = await post("decrypt", aesKey, { envelope });
    return result && typeof result === "object" ? (result as object) : null;
  } catch {
    return null;
  }
}
