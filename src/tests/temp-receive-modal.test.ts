import { describe, expect, it, vi } from "vitest";
import { StrKey } from "@stellar/stellar-sdk";
import {
  FRIENDBOT_URL,
  buildReceiveLink,
  generateAndFundTempAccount,
} from "../components/wallet/TempReceiveModal";

describe("TempReceiveModal helpers", () => {
  it("generates a valid Stellar G... address and funds it via Friendbot", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });

    const result = await generateAndFundTempAccount(fetchMock as unknown as typeof fetch);

    expect(StrKey.isValidEd25519PublicKey(result.publicKey)).toBe(true);
    expect(StrKey.isValidEd25519SecretSeed(result.secretKey)).toBe(true);
    expect(result.funded).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      `${FRIENDBOT_URL}?addr=${encodeURIComponent(result.publicKey)}`,
    );
  });

  it("throws when Friendbot funding fails without falling back to mock data", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 503 });

    await expect(
      generateAndFundTempAccount(fetchMock as unknown as typeof fetch),
    ).rejects.toThrow("Friendbot funding failed (503)");
  });

  it("builds a shareable /receive link with optional recipient label", () => {
    expect(buildReceiveLink("https://stormsale.app/", "Alice")).toBe(
      "https://stormsale.app/receive?label=Alice",
    );
    expect(buildReceiveLink("https://stormsale.app")).toBe(
      "https://stormsale.app/receive",
    );
  });
});
