/**
 * GET /api/custom-links/list?wallet=:affiliateWallet
 *
 * Returns all custom short-links registered by a given affiliate wallet
 * from the shared Upstash Redis store.
 *
 * Query params:
 *   wallet (string) — Stellar affiliate wallet public key
 *
 * Responses:
 *   200 OK  — CustomShortLink[] (clickCount merged from the authoritative
 *             atomic counter key, not just the possibly-lagging record)
 *   400     — { error: "Missing wallet" }
 *   503     — { error, code: "REDIS_NOT_CONFIGURED", missingEnvVars, guidance }
 */
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { getRedisClient, redisErrorResponse, affiliateKey, slugKey, clickKey } from "../_lib/redis";
import type { CustomShortLink } from "../../src/types/affiliateLink";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  const wallet = typeof req.query.wallet === "string" ? req.query.wallet.trim() : "";

  if (!wallet) {
    return res.status(400).json({ error: "Missing required query parameter: wallet." });
  }

  try {
    const redis = getRedisClient();

    // Retrieve all slugs owned by this affiliate wallet
    const slugs: string[] = await redis.smembers(affiliateKey(wallet));

    if (!slugs.length) {
      return res.status(200).json([]);
    }

    // Fetch link records and their authoritative click counters in parallel.
    // The counter key is incremented atomically on every resolve; the
    // clickCount stored on the record is a best-effort rewrite that can lag,
    // so the counter wins (monotonic max guards a missing counter key).
    const [records, counters] = await Promise.all([
      Promise.all(slugs.map((slug) => redis.get<CustomShortLink>(slugKey(slug)))),
      Promise.all(slugs.map((slug) => redis.get<number>(clickKey(slug)))),
    ]);

    const links = records
      .map((record, i) =>
        record === null
          ? null
          : { ...record, clickCount: Math.max(record.clickCount ?? 0, counters[i] ?? 0) },
      )
      .filter((r): r is CustomShortLink => r !== null)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    return res.status(200).json(links);
  } catch (err: unknown) {
    const { status, body } = redisErrorResponse(err);
    return res.status(status).json(body);
  }
}
