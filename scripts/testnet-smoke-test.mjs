import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  StrKey,
} from "@stellar/stellar-sdk";

export const PLACEHOLDER_CONTRACT_ID =
  "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
export const DEFAULT_TESTNET_RPC_URL = "https://soroban-testnet.stellar.org";
export const DEFAULT_FRIENDBOT_URL = "https://friendbot.stellar.org";
export const TESTNET_EXPLORER_BASE = "https://stellar.expert/explorer/testnet/tx";

export function isLiveTestnetEnabled(env = process.env) {
  return env.LIVE_TESTNET === "1";
}

export function formatExplorerTxUrl(txHash) {
  if (!txHash || !/^[0-9a-f]{64}$/i.test(txHash)) {
    throw new Error(`Invalid Stellar transaction hash: ${String(txHash)}`);
  }
  return `${TESTNET_EXPLORER_BASE}/${txHash}`;
}

export function loadDefaultContractId(repoRoot = process.cwd()) {
  const filePath = path.join(repoRoot, ".stellar", "contract-ids", "testnet.json");
  if (!fs.existsSync(filePath)) return "";
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return typeof parsed?.contracts?.stormsale_escrow === "string"
      ? parsed.contracts.stormsale_escrow.trim()
      : "";
  } catch {
    return "";
  }
}

export function resolveSmokeTestConfig(env = process.env, repoRoot = process.cwd()) {
  const rpcUrl = (env.VITE_STELLAR_RPC_URL || env.SOROBAN_RPC_URL || DEFAULT_TESTNET_RPC_URL).trim();
  const networkPassphrase = (env.VITE_STELLAR_NETWORK_PASSPHRASE || Networks.TESTNET).trim();
  if (networkPassphrase !== Networks.TESTNET) {
    throw new Error(
      `Refusing to run smoke test on non-Testnet passphrase: "${networkPassphrase}".`,
    );
  }
  const contractId = (
    env.SOROBAN_CONTRACT_ID ||
    env.VITE_SOROBAN_CONTRACT_ID ||
    env.VITE_STORMSALE_CONTRACT_ID ||
    loadDefaultContractId(repoRoot)
  ).trim();

  if (!contractId || contractId === PLACEHOLDER_CONTRACT_ID || !StrKey.isValidContract(contractId)) {
    throw new Error(
      "A deployed Testnet Soroban contract ID (SOROBAN_CONTRACT_ID / VITE_SOROBAN_CONTRACT_ID) is required. Refusing to run against the placeholder contract ID or mock fallback.",
    );
  }

  return {
    rpcUrl,
    networkPassphrase,
    contractId,
    friendbotUrl: (env.FRIENDBOT_URL || DEFAULT_FRIENDBOT_URL).trim(),
    saleAmountStroops: BigInt(env.SMOKE_SALE_STROOPS || "10000000"), // 1 XLM
    budgetStroops: BigInt(env.SMOKE_BUDGET_STROOPS || "20000000"), // 2 XLM
    commissionBps: Number(env.SMOKE_COMMISSION_BPS || "1000"), // 10%
    clearingPeriodSecs: Number(env.SMOKE_CLEARING_SECS || "0"),
  };
}

export function buildSmokeTestSteps({ advertiser, affiliate, auditor, budgetStroops, saleAmountStroops, commissionBps, clearingPeriodSecs }) {
  return [
    {
      name: "create_campaign",
      signer: advertiser,
      buildArgs: () => [
        new Address(advertiser.publicKey()).toScVal(),
        nativeToScVal(commissionBps, { type: "u32" }),
        nativeToScVal(clearingPeriodSecs, { type: "u64" }),
        nativeToScVal(budgetStroops, { type: "i128" }),
      ],
    },
    {
      name: "log_sale",
      signer: advertiser,
      buildArgs: ({ campaignId }) => [
        new Address(advertiser.publicKey()).toScVal(),
        nativeToScVal(campaignId, { type: "u32" }),
        new Address(affiliate.publicKey()).toScVal(),
        nativeToScVal(saleAmountStroops, { type: "i128" }),
      ],
    },
    {
      name: "audit_sale",
      signer: auditor,
      buildArgs: ({ campaignId, saleId }) => [
        new Address(auditor.publicKey()).toScVal(),
        nativeToScVal(campaignId, { type: "u32" }),
        nativeToScVal(saleId, { type: "string" }),
        nativeToScVal(true, { type: "bool" }),
      ],
    },
    {
      name: "claim_payout",
      signer: affiliate,
      buildArgs: ({ campaignId }) => [
        new Address(affiliate.publicKey()).toScVal(),
        nativeToScVal(campaignId, { type: "u32" }),
      ],
    },
  ];
}

async function fundWithFriendbot(publicKey, friendbotUrl) {
  const url = `${friendbotUrl}?addr=${encodeURIComponent(publicKey)}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Friendbot funding failed for ${publicKey}: HTTP ${res.status}`);
  }
}

function resolveKeypair(envSecret, fallbackLabel) {
  if (envSecret && envSecret.trim()) {
    return { keypair: Keypair.fromSecret(envSecret.trim()), generated: false, label: fallbackLabel };
  }
  return { keypair: Keypair.random(), generated: true, label: fallbackLabel };
}

async function waitForTx(server, hash, maxAttempts = 30) {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const result = await server.getTransaction(hash);
    if (result.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return result;
    }
    if (result.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Transaction ${hash} failed on-chain.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  throw new Error(`Timed out waiting for transaction ${hash}.`);
}

async function submitContractCall({ server, contractId, networkPassphrase, signer, method, args }) {
  const account = await server.getAccount(signer.publicKey());
  const contract = new Contract(contractId);
  const rawTx = new TransactionBuilder(new Account(account.accountId(), account.sequenceNumber()), {
    fee: BASE_FEE,
    networkPassphrase,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(60)
    .build();

  const simulated = await server.simulateTransaction(rawTx);
  if (rpc.Api.isSimulationError(simulated)) {
    throw new Error(`Simulation failed for ${method}: ${simulated.error}`);
  }

  const prepared = rpc.assembleTransaction(rawTx, simulated).build();
  prepared.sign(signer);

  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") {
    throw new Error(`sendTransaction rejected for ${method}: ${JSON.stringify(sent.errorResult)}`);
  }
  if (!sent.hash || !/^[0-9a-f]{64}$/i.test(sent.hash)) {
    throw new Error(`Unexpected transaction hash for ${method}: ${String(sent.hash)}`);
  }

  const confirmed = await waitForTx(server, sent.hash);
  const decoded = confirmed.returnValue ? scValToNative(confirmed.returnValue) : undefined;
  return { hash: sent.hash, returnValue: decoded };
}

export async function runSmokeTest(env = process.env) {
  if (!isLiveTestnetEnabled(env)) {
    console.log(
      "Skipping live Stellar Testnet smoke test. Set LIVE_TESTNET=1 and SOROBAN_CONTRACT_ID=<C...> to run.",
    );
    return { skipped: true, transactions: [] };
  }

  const config = resolveSmokeTestConfig(env);
  const advertiserEntry = resolveKeypair(env.TESTNET_ADVERTISER_SECRET, "advertiser");
  const affiliateEntry = resolveKeypair(env.TESTNET_AFFILIATE_SECRET, "affiliate");
  const auditorEntry = resolveKeypair(env.TESTNET_AUDITOR_SECRET, "auditor");

  for (const entry of [advertiserEntry, affiliateEntry, auditorEntry]) {
    if (entry.generated) {
      await fundWithFriendbot(entry.keypair.publicKey(), config.friendbotUrl);
    }
  }

  const server = new rpc.Server(config.rpcUrl);
  const steps = buildSmokeTestSteps({
    advertiser: advertiserEntry.keypair,
    affiliate: affiliateEntry.keypair,
    auditor: auditorEntry.keypair,
    budgetStroops: config.budgetStroops,
    saleAmountStroops: config.saleAmountStroops,
    commissionBps: config.commissionBps,
    clearingPeriodSecs: config.clearingPeriodSecs,
  });

  const context = {
    campaignId: Number(env.SMOKE_CAMPAIGN_ID || "1"),
    saleId: env.SMOKE_SALE_ID || `smoke-${Date.now()}`,
  };
  const transactions = [];

  for (const step of steps) {
    const { hash, returnValue } = await submitContractCall({
      server,
      contractId: config.contractId,
      networkPassphrase: config.networkPassphrase,
      signer: step.signer,
      method: step.name,
      args: step.buildArgs(context),
    });

    if (step.name === "create_campaign" && (typeof returnValue === "number" || typeof returnValue === "bigint")) {
      context.campaignId = Number(returnValue);
    }

    const url = formatExplorerTxUrl(hash);
    transactions.push({ step: step.name, hash, url });
    console.log(`[PASS] ${step.name}: ${url}`);
  }

  return { skipped: false, transactions };
}

const isDirectRun =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  runSmokeTest().catch((error) => {
    console.error("[FAIL] Testnet smoke test failed:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
