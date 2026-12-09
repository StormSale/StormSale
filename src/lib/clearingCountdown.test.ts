import { describe, it, expect } from "vitest";
import { computeClearingCountdown, formatCountdownDDHHMMSS } from "./clearingCountdown";

describe("clearingCountdown", () => {
  it("formats remaining seconds as DD:HH:MM:SS", () => {
    expect(formatCountdownDDHHMMSS(90_061)).toBe("01:01:01:01");
    expect(formatCountdownDDHHMMSS(0)).toBe("00:00:00:00");
  });

  it("syncs countdown against Stellar ledger timestamp and calculates progress percentage", () => {
    const state = computeClearingCountdown(1_700_000_000, 86_400, 1_700_021_600);
    expect(state.remainingSeconds).toBe(64_800);
    expect(state.elapsedPct).toBe(25);
    expect(state.formatted).toBe("00:18:00:00");
    expect(state.readyToClaim).toBe(false);
    expect(state.statusLabel).toBe("Clearing");
  });

  it("transitions to Ready to Claim when ledger time reaches unlock timestamp", () => {
    const state = computeClearingCountdown(1_700_000_000, 3_600, 1_700_003_600);
    expect(state.readyToClaim).toBe(true);
    expect(state.elapsedPct).toBe(100);
    expect(state.statusLabel).toBe("Ready to Claim");
  });
});
