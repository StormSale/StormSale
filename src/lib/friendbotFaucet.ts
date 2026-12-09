export interface FriendbotResult {
  ok: boolean;
  fundedXlm: number;
  rateLimited: boolean;
  retryAfterSeconds: number;
  message: string;
}

export interface FriendbotOptions {
  fetchImpl?: typeof fetch;
  cooldownMs?: number;
  nowMs?: () => number;
}

const STELLAR_G_KEY_REGEX = /^G[A-Z2-7]{55}$/;
const DEFAULT_COOLDOWN_MS = 60_000;

export function isValidStellarPublicKey(publicKey: string): boolean {
  return STELLAR_G_KEY_REGEX.test(publicKey.trim());
}

export class FriendbotFaucetClient {
  private readonly lastRequestByKey = new Map<string, number>();
  private readonly fetchImpl: typeof fetch;
  private readonly cooldownMs: number;
  private readonly nowMs: () => number;

  constructor(options: FriendbotOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.cooldownMs = options.cooldownMs ?? DEFAULT_COOLDOWN_MS;
    this.nowMs = options.nowMs ?? (() => Date.now());
  }

  getRemainingCooldownSeconds(publicKey: string): number {
    const last = this.lastRequestByKey.get(publicKey);
    if (last === undefined) return 0;
    const remainingMs = this.cooldownMs - (this.nowMs() - last);
    return remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0;
  }

  async requestFunds(publicKey: string): Promise<FriendbotResult> {
    const key = publicKey.trim();
    if (!isValidStellarPublicKey(key)) {
      return {
        ok: false,
        fundedXlm: 0,
        rateLimited: false,
        retryAfterSeconds: 0,
        message: "Invalid Stellar public key format.",
      };
    }

    const cooldown = this.getRemainingCooldownSeconds(key);
    if (cooldown > 0) {
      return {
        ok: false,
        fundedXlm: 0,
        rateLimited: true,
        retryAfterSeconds: cooldown,
        message: `Cooldown active. Please wait ${cooldown}s before requesting again.`,
      };
    }

    const url = `https://friendbot.stellar.org?addr=${encodeURIComponent(key)}`;
    const response = await this.fetchImpl(url);

    if (response.status === 429) {
      const retryHeader = response.headers.get("retry-after");
      const retryAfterSeconds = Math.max(1, Number.parseInt(retryHeader ?? "60", 10) || 60);
      this.lastRequestByKey.set(key, this.nowMs());
      return {
        ok: false,
        fundedXlm: 0,
        rateLimited: true,
        retryAfterSeconds,
        message: `Friendbot rate limit reached (HTTP 429). Retry after ${retryAfterSeconds}s.`,
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        fundedXlm: 0,
        rateLimited: false,
        retryAfterSeconds: 0,
        message: `Friendbot request failed with HTTP ${response.status}.`,
      };
    }

    this.lastRequestByKey.set(key, this.nowMs());
    return {
      ok: true,
      fundedXlm: 10_000,
      rateLimited: false,
      retryAfterSeconds: 0,
      message: "Account funded with 10,000 testnet XLM.",
    };
  }
}
