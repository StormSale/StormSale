import { STELLAR_CONFIG } from "../../config/stellar";
import { ANCHOR_TIMEOUT_MS, AnchorError, requireAnchorUrl } from "./http";

/** The stellar.toml (SEP-1) fields the ramp flows use. */
export interface AnchorToml {
  domain: string;
  networkPassphrase: string | null;
  signingKey: string | null;
  webAuthEndpoint: string | null;
  transferServerSep24: string | null;
  quoteServer: string | null;
  orgName: string | null;
  /** [[CURRENCIES]] entries: the assets this anchor issues or handles. */
  currencies: { code: string; issuer: string | null }[];
}

/** Extracts `code` / `issuer` from each [[CURRENCIES]] table. */
export function parseTomlCurrencies(source: string): { code: string; issuer: string | null }[] {
  const out: { code: string; issuer: string | null }[] = [];
  const blocks = source.split(/^\s*\[\[CURRENCIES\]\]\s*$/m).slice(1);
  for (const block of blocks) {
    const body = block.split(/^\s*\[/m)[0];
    const code = /^\s*code\s*=\s*"([^"]+)"/m.exec(body)?.[1];
    if (!code) continue;
    const issuer = /^\s*issuer\s*=\s*"([^"]+)"/m.exec(body)?.[1] ?? null;
    out.push({ code, issuer });
  }
  return out;
}

/** Normalises user input such as "https://TestAnchor.stellar.org/" to "testanchor.stellar.org". */
export function normalizeAnchorDomain(input: string): string {
  const trimmed = input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");
  if (
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?::\d{1,5})?$|^localhost(?::\d{1,5})?$/.test(
      trimmed,
    )
  ) {
    throw new AnchorError("Enter an anchor domain such as testanchor.stellar.org");
  }
  return trimmed;
}

/** Reads top-level `KEY = "value"` pairs (everything before the first [table]). */
export function parseTopLevelToml(source: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith("[")) break;
    const match = /^([A-Z0-9_]+)\s*=\s*"((?:[^"\\]|\\.)*)"\s*(?:#.*)?$/.exec(trimmed);
    if (match) out[match[1]] = match[2].replace(/\\"/g, '"');
  }
  return out;
}

const cache = new Map<string, { at: number; toml: AnchorToml }>();
const CACHE_MS = 5 * 60 * 1000;

export async function fetchAnchorToml(domainInput: string): Promise<AnchorToml> {
  const domain = normalizeAnchorDomain(domainInput);
  const hit = cache.get(domain);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.toml;

  const scheme = domain.startsWith("localhost") ? "http" : "https";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ANCHOR_TIMEOUT_MS);
  let text: string;
  try {
    const res = await fetch(`${scheme}://${domain}/.well-known/stellar.toml`, {
      signal: controller.signal,
    });
    if (!res.ok)
      throw new AnchorError(`${domain} has no stellar.toml (HTTP ${res.status})`, res.status);
    text = await res.text();
  } catch (err) {
    if (err instanceof AnchorError) throw err;
    throw new AnchorError(`Could not load stellar.toml from ${domain}`, null, { cause: err });
  } finally {
    clearTimeout(timer);
  }

  const raw = parseTopLevelToml(text);
  const optionalUrl = (key: string) => (raw[key] ? requireAnchorUrl(raw[key], key) : null);
  const toml: AnchorToml = {
    domain,
    networkPassphrase: raw.NETWORK_PASSPHRASE ?? null,
    signingKey: raw.SIGNING_KEY ?? null,
    webAuthEndpoint: optionalUrl("WEB_AUTH_ENDPOINT"),
    transferServerSep24: optionalUrl("TRANSFER_SERVER_SEP0024"),
    quoteServer: optionalUrl("ANCHOR_QUOTE_SERVER"),
    orgName: null,
    currencies: parseTomlCurrencies(text),
  };
  const org = /^\s*ORG_NAME\s*=\s*"([^"]*)"/m.exec(text);
  toml.orgName = org ? org[1] : null;

  if (toml.networkPassphrase && toml.networkPassphrase !== STELLAR_CONFIG.networkPassphrase) {
    throw new AnchorError(`${domain} serves a different Stellar network than this app`);
  }
  cache.set(domain, { at: Date.now(), toml });
  return toml;
}

export function clearAnchorTomlCache() {
  cache.clear();
}
