export interface ClearingCountdownState {
  remainingSeconds: number;
  elapsedPct: number;
  formatted: string;
  readyToClaim: boolean;
  statusLabel: "Clearing" | "Ready to Claim";
}

export function formatCountdownDDHHMMSS(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(clamped / 86_400);
  const hours = Math.floor((clamped % 86_400) / 3_600);
  const minutes = Math.floor((clamped % 3_600) / 60);
  const seconds = clamped % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(days)}:${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

export function computeClearingCountdown(
  saleTimestampSec: number,
  clearingPeriodSec: number,
  ledgerTimestampSec: number,
): ClearingCountdownState {
  const safePeriod = Math.max(0, clearingPeriodSec);
  const unlockAt = saleTimestampSec + safePeriod;
  const remainingSeconds = Math.max(0, Math.floor(unlockAt - ledgerTimestampSec));
  const elapsed = Math.max(0, ledgerTimestampSec - saleTimestampSec);
  const elapsedPct =
    safePeriod === 0 ? 100 : Math.min(100, Number(((elapsed / safePeriod) * 100).toFixed(2)));
  const readyToClaim = remainingSeconds === 0;

  return {
    remainingSeconds,
    elapsedPct,
    formatted: formatCountdownDDHHMMSS(remainingSeconds),
    readyToClaim,
    statusLabel: readyToClaim ? "Ready to Claim" : "Clearing",
  };
}
