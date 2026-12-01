import { describe, expect, it } from "vitest";

import { extractAffiliateToken, normalizeCheckoutAmount } from "../../api/_lib/stripeConversion";

describe("extractAffiliateToken", () => {
  it("returns a valid token after trimming surrounding whitespace", () => {
    expect(
      extractAffiliateToken({
        metadata: { affiliate_token: "  affiliate_123  " },
      }),
    ).toBe("affiliate_123");
  });

  it.each<Record<string, string> | null | undefined>([
    undefined,
    null,
    {},
    { affiliate_token: "short" },
    { affiliate_token: "a".repeat(129) },
    { affiliate_token: "invalid token!" },
  ])("rejects missing or invalid metadata: %o", (metadata) => {
    expect(extractAffiliateToken({ metadata })).toBeNull();
  });
});

describe("normalizeCheckoutAmount", () => {
  it("normalizes a positive integer amount and uppercases the currency", () => {
    expect(normalizeCheckoutAmount({ amount_total: 1250, currency: "eur" })).toEqual({
      minorUnits: 1250,
      currency: "EUR",
    });
  });

  it("defaults the currency to USD when Stripe omits it", () => {
    expect(normalizeCheckoutAmount({ amount_total: 1 })).toEqual({
      minorUnits: 1,
      currency: "USD",
    });
  });

  it.each([undefined, null, 0, -1, 1.5, Number.NaN])(
    "rejects an invalid amount_total: %s",
    (amount_total) => {
      expect(() => normalizeCheckoutAmount({ amount_total })).toThrow(
        "Stripe checkout session is missing a positive amount_total",
      );
    },
  );
});
