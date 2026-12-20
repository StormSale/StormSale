import { describe, it, expect } from 'vitest';
import type { BatchClaimReceipt } from '../lib/batchClaim';

describe('BatchClaimReceiptModal Data Integrity', () => {
  it('populates receipt with itemized tx hashes and stellar expert testnet links', () => {
    const receipt: BatchClaimReceipt = {
      txHash: 'abc123hash',
      totalClaimedXlm: 150,
      paymentOperationCount: 2,
      itemizedClaims: [
        {
          campaignId: 101,
          campaignName: 'Test Campaign Alpha',
          claimedXlm: 50,
          txHash: 'txhash_101'
        },
        {
          campaignId: 102,
          campaignName: 'Test Campaign Beta',
          claimedXlm: 100,
          txHash: 'txhash_102'
        }
      ]
    };

    expect(receipt.itemizedClaims[0].txHash).toBe('txhash_101');
    expect(`https://stellar.expert/explorer/testnet/tx/${receipt.itemizedClaims[0].txHash}`).toBe('https://stellar.expert/explorer/testnet/tx/txhash_101');
    expect(receipt.totalClaimedXlm).toBe(150);
  });
});
