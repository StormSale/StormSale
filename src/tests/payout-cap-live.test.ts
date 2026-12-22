import { describe, it, expect, beforeEach } from 'vitest';
import { fetchAndReconcileLiveClaims, getRolling24HourClaimVolume, checkDailyPayoutCap } from '../lib/payoutCap';

describe('payoutCap live reconciliation (Issue #156)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('fetches and reconciles live claims with local records correctly', async () => {
    const mockFetch = async () => ({
      ok: true,
      json: async () => ({
        claims: [
          { campaignId: 101, amountXlm: 250, timestamp: Date.now() - 3600000 }
        ]
      })
    });
    
    // @ts-ignore
    global.fetch = mockFetch;

    const records = await fetchAndReconcileLiveClaims('GABC123');
    expect(records.length).toBe(1);
    expect(records[0].amountXlm).toBe(250);
    expect(records[0].campaignId).toBe(101);
  });

  it('computes rolling 24h claim volume with async live reconciliation', async () => {
    const mockFetch = async () => ({
      ok: true,
      json: async () => ({
        claims: [
          { campaignId: 202, amountXlm: 400, timestamp: Date.now() - 10000 }
        ]
      })
    });
    // @ts-ignore
    global.fetch = mockFetch;

    const vol = await getRolling24HourClaimVolume('GXYZ789');
    expect(vol).toBe(400);

    const check = await checkDailyPayoutCap('GXYZ789', 700, 1000);
    expect(check.allowed).toBe(false);
    expect(check.current24hVolume).toBe(400);
    expect(check.remainingQuota).toBe(600);
  });
});
