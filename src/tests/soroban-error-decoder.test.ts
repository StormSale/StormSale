import { describe, it, expect } from "vitest";
import { decodeSorobanContractError } from "../lib/stellar";

const EXPECTED_CONTRACT_ERROR_MAP: Record<number, string> = {
  1: "Contract is already initialized.",
  2: "Escrow contract is not initialized yet.",
  3: "Unauthorized: this wallet does not have the required on-chain role (Advertiser or Auditor).",
  4: "Invalid amount: value must be greater than zero.",
  5: "Campaign not found on-chain.",
  6: "No recorded sale found for this campaign and affiliate.",
  7: "This sale's commission has already been claimed.",
  8: "Clearing period has not elapsed yet — payout is still maturing.",
  9: "Sale has not been approved by an Auditor yet.",
  10: "Campaign escrow has insufficient remaining budget.",
  11: "Campaign is no longer active.",
  12: "Contract is currently paused for maintenance.",
  14: "Invalid split shares: total recipient shares must equal 100% (10,000 bps).",
  15: "Split recipient list is empty or exceeds the maximum allowed recipients.",
};

describe("decodeSorobanContractError (#751)", () => {
  describe("Storm-Contract error codes #1 through #16", () => {
    it.each(Object.entries(EXPECTED_CONTRACT_ERROR_MAP))(
      "decodes Error(Contract, #%s) to its exact human-readable message",
      (code, expectedMessage) => {
        const error = new Error(`HostError: Error(Contract, #${code})`);
        expect(decodeSorobanContractError(error)).toBe(expectedMessage);
      },
    );

    it("passes through unmapped contract codes (#13, #16, #0, #999) safely", () => {
      for (const code of [13, 16, 0, 999]) {
        const raw = `HostError: Error(Contract, #${code})`;
        expect(decodeSorobanContractError(new Error(raw))).toBe(raw);
        expect(decodeSorobanContractError(raw)).toBe(raw);
      }
    });
  });

  describe("nested, case-insensitive, and whitespace variations", () => {
    it("extracts contract error codes from nested simulation / RPC error messages", () => {
      const nested = new Error(
        "Transaction simulation failed: HostError: Error(Contract, #10)\nEvent log (newest first): [budget exceeded]",
      );
      expect(decodeSorobanContractError(nested)).toBe(EXPECTED_CONTRACT_ERROR_MAP[10]);
    });

    it("matches case-insensitively and with arbitrary whitespace after the comma", () => {
      expect(decodeSorobanContractError("error(contract,#3)")).toBe(EXPECTED_CONTRACT_ERROR_MAP[3]);
      expect(decodeSorobanContractError("ERROR(CONTRACT,   #12)")).toBe(
        EXPECTED_CONTRACT_ERROR_MAP[12],
      );
    });
  });

  describe("non-contract errors and nullish inputs", () => {
    it("returns the original message for non-contract Error instances", () => {
      const err = new Error("Network request timed out");
      expect(decodeSorobanContractError(err)).toBe("Network request timed out");
    });

    it("returns stringified input for non-Error primitives and plain objects", () => {
      expect(decodeSorobanContractError("Insufficient XLM fee")).toBe("Insufficient XLM fee");
      expect(decodeSorobanContractError(503)).toBe("503");
      expect(decodeSorobanContractError({ detail: "opaque" })).toBe("[object Object]");
    });

    it("falls back safely to 'Transaction failed.' for null and undefined", () => {
      expect(decodeSorobanContractError(null)).toBe("Transaction failed.");
      expect(decodeSorobanContractError(undefined)).toBe("Transaction failed.");
    });
  });
});

