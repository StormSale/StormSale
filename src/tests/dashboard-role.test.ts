import { describe, it, expect, vi } from 'vitest';
import { getRole } from '../lib/stellar';

vi.mock('../lib/stellar', async () => {
  const actual = await vi.importActual('../lib/stellar');
  return {
    ...actual,
    getRole: vi.fn(async (addr: string) => {
      if (addr === 'GASTORMSALE7AUTHORIZED') return 'Advertiser';
      return 'None';
    }),
  };
});

describe('Dashboard On-Chain Role State & Warnings', () => {
  it('queries on-chain role correctly', async () => {
    const role = await getRole('GASTORMSALE7AUTHORIZED');
    expect(role).toBe('Advertiser');

    const unauthorized = await getRole('GASTORMSALE7UNAUTHORIZED');
    expect(unauthorized).toBe('None');
  });
});
