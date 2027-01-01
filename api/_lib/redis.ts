/**
 * Shared Redis client for StormSale Vercel Serverless Functions.
 *
 * Uses Upstash Redis (the current Vercel-recommended Redis integration).
 * Configure the following environment variables in Vercel's dashboard
 * (and locally in .env.local for development):
 *
 *   UPSTASH_REDIS_REST_URL  — REST URL for your Upstash Redis database
 *   UPSTASH_REDIS_REST_TOKEN — REST token for your Upstash Redis database
 *
 * These are provided automatically if you connect an Upstash Redis database
 * from the Vercel Marketplace (Integrations → Storage → Upstash Redis).
 */
import { Redis } from "@upstash/redis";

// Lazily instantiated so the module can be imported in tests without env vars.
let _redis: Redis | null = null;

/** Machine-readable code returned when the Redis store is not configured. */
export const REDIS_NOT_CONFIGURED_CODE = "REDIS_NOT_CONFIGURED";

export const REDIS_CONFIG_GUIDANCE =
  "Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN in the Vercel " +
  "project environment variables (or .env.local for local development) — " +
  "connect an Upstash Redis database from the Vercel Marketplace " +
  "(Integrations -> Storage -> Upstash Redis) — then redeploy.";

/**
 * Distinct, typed error for a missing Redis configuration so API routes can
 * answer 503 with actionable guidance instead of an unhandled throw / bare
 * 500 that looks like a transient failure.
 */
export class RedisConfigError extends Error {
  readonly code = REDIS_NOT_CONFIGURED_CODE;
  readonly missingEnvVars: string[];
  readonly guidance = REDIS_CONFIG_GUIDANCE;

  constructor(missingEnvVars: string[]) {
    super(
      `Redis store is not configured: missing required environment ` +
        `variable(s) ${missingEnvVars.join(", ")}. ${REDIS_CONFIG_GUIDANCE}`,
    );
    this.name = "RedisConfigError";
    this.missingEnvVars = missingEnvVars;
  }
}

export function isRedisConfigError(err: unknown): err is RedisConfigError {
  return err instanceof RedisConfigError;
}

/**
 * Maps an error thrown inside an API route to an HTTP status + JSON body.
 * Configuration problems are a distinct 503 carrying the error code, the
 * names of the missing environment variables, and setup guidance; anything
 * else is a plain 500.
 */
export function redisErrorResponse(err: unknown): {
  status: number;
  body: Record<string, unknown>;
} {
  if (isRedisConfigError(err)) {
    return {
      status: 503,
      body: {
        error: err.message,
        code: err.code,
        missingEnvVars: err.missingEnvVars,
        guidance: err.guidance,
      },
    };
  }
  return {
    status: 500,
    body: { error: err instanceof Error ? err.message : "Internal server error" },
  };
}

export function getRedisClient(): Redis {
  if (_redis) return _redis;

  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;

  const missing: string[] = [];
  if (!url) missing.push("UPSTASH_REDIS_REST_URL");
  if (!token) missing.push("UPSTASH_REDIS_REST_TOKEN");
  if (missing.length > 0) {
    throw new RedisConfigError(missing);
  }

  _redis = new Redis({ url: url as string, token: token as string });
  return _redis;
}

/** KV key for slug → CustomShortLink mapping */
export const slugKey = (slug: string) => `sl:slug:${slug.toLowerCase()}`;

/** KV key for affiliate wallet → Set of owned slugs */
export const affiliateKey = (wallet: string) => `sl:wallet:${wallet}`;

/** KV key for click counter (separate for atomic INCR) */
export const clickKey = (slug: string) => `sl:clicks:${slug.toLowerCase()}`;

/**
 * KV key for a slug's click stream: a sorted set of country-level events
 * scored by timestamp (ms). See api/_lib/clickStream.ts.
 */
export const clickEventsKey = (slug: string) => `sl:events:${slug.toLowerCase()}`;

/** KV keys for persistent affiliate issue reports and request protection. */
export const affiliateIssueReportKey = (id: string) => `affiliate-issues:report:${id}`;
export const affiliateIssueReportsKey = (wallet: string) =>
  `affiliate-issues:wallet:${wallet}:reports`;
export const affiliateIssueProofKey = (signature: string) => `affiliate-issues:proof:${signature}`;
export const affiliateIssueRateLimitKey = (wallet: string, action: string) =>
  `affiliate-issues:rate:${action}:${wallet}`;

/** Expose for testing / injection */
export function _setRedisClientForTesting(client: Redis): void {
  _redis = client;
}

export function _resetRedisClient(): void {
  _redis = null;
}
