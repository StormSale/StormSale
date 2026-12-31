export declare const PLACEHOLDER_CONTRACT_ID: string;
export declare const DEFAULT_TESTNET_RPC_URL: string;
export declare const DEFAULT_FRIENDBOT_URL: string;
export declare const TESTNET_EXPLORER_BASE: string;

export declare function isLiveTestnetEnabled(env?: Record<string, string | undefined>): boolean;
export declare function formatExplorerTxUrl(txHash: string): string;
export declare function loadDefaultContractId(repoRoot?: string): string;
export declare function resolveSmokeTestConfig(
  env?: Record<string, string | undefined>,
  repoRoot?: string,
): {
  rpcUrl: string;
  networkPassphrase: string;
  contractId: string;
  friendbotUrl: string;
  saleAmountStroops: bigint;
  budgetStroops: bigint;
  commissionBps: number;
  clearingPeriodSecs: number;
};
export declare function buildSmokeTestSteps(params: {
  advertiser: { publicKey(): string };
  affiliate: { publicKey(): string };
  auditor: { publicKey(): string };
  budgetStroops: bigint;
  saleAmountStroops: bigint;
  commissionBps: number;
  clearingPeriodSecs: number;
}): Array<{
  name: string;
  signer: { publicKey(): string };
  buildArgs: (ctx: { campaignId?: number; saleId?: string }) => unknown[];
}>;
export declare function runSmokeTest(
  env?: Record<string, string | undefined>,
): Promise<{
  skipped: boolean;
  transactions: Array<{ step: string; hash: string; url: string }>;
}>;
