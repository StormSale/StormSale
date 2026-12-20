import {
  Account,
  Asset,
  BASE_FEE,
  Keypair,
  Operation,
  Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { STELLAR_CONFIG } from "../config/stellar";

const TESTNET_USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

export const TEMP_RECEIVE_VAULT_KEY = "stormsale_temp_receive_vault_v1";
const DEVICE_KEY_STORAGE = "stormsale_temp_receive_device_key_v1";

export interface TempReceiveVaultRecord {
  publicKey: string;
  iv: number[];
  ciphertext: number[];
}

export interface SweepBalances {
  xlmBalance: number;
  usdcBalance: number;
  subentryCount: number;
  feeXlm?: number;
}

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("WebCrypto SubtleCrypto is unavailable.");
  return subtle;
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

async function loadOrCreateDeviceKey(): Promise<CryptoKey> {
  const existing = globalThis.localStorage?.getItem(DEVICE_KEY_STORAGE);
  const raw = existing
    ? Uint8Array.from(JSON.parse(existing) as number[])
    : randomBytes(32);
  if (!existing) {
    globalThis.localStorage?.setItem(DEVICE_KEY_STORAGE, JSON.stringify(Array.from(raw)));
  }
  return getSubtle().importKey("raw", raw, { name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
}

export async function encryptTempReceiveSeed(seed: string): Promise<TempReceiveVaultRecord> {
  const keypair = Keypair.fromSecret(seed);
  const key = await loadOrCreateDeviceKey();
  const iv = randomBytes(12);
  const ciphertext = await getSubtle().encrypt(
    { name: "AES-GCM", iv: iv.slice().buffer },
    key,
    new TextEncoder().encode(seed).slice().buffer,
  );
  return {
    publicKey: keypair.publicKey(),
    iv: Array.from(iv),
    ciphertext: Array.from(new Uint8Array(ciphertext)),
  };
}

export async function decryptTempReceiveSeed(record: TempReceiveVaultRecord): Promise<string> {
  const key = await loadOrCreateDeviceKey();
  const plaintext = await getSubtle().decrypt(
    { name: "AES-GCM", iv: new Uint8Array(record.iv).slice().buffer },
    key,
    new Uint8Array(record.ciphertext).slice().buffer,
  );
  return new TextDecoder().decode(plaintext);
}

export async function createTempReceiveAccount(): Promise<{ publicKey: string }> {
  const keypair = Keypair.random();
  const record = await encryptTempReceiveSeed(keypair.secret());
  globalThis.localStorage?.setItem(TEMP_RECEIVE_VAULT_KEY, JSON.stringify(record));
  return { publicKey: record.publicKey };
}

export async function loadTempReceiveAccount(): Promise<{
  publicKey: string;
  secret: string;
} | null> {
  const raw = globalThis.localStorage?.getItem(TEMP_RECEIVE_VAULT_KEY);
  if (!raw) return null;
  const record = JSON.parse(raw) as TempReceiveVaultRecord;
  const secret = await decryptTempReceiveSeed(record);
  return { publicKey: record.publicKey, secret };
}

export function vaultContainsPlaintextSeed(seed: string): boolean {
  const stored = globalThis.localStorage?.getItem(TEMP_RECEIVE_VAULT_KEY) ?? "";
  return stored.includes(seed);
}

export function minimumAccountBalanceXlm(
  subentryCount: number,
  baseReserveXlm: number = STELLAR_CONFIG.baseReserveXlm,
): number {
  return (2 + subentryCount) * baseReserveXlm;
}

export function computeSweepAmounts(balances: SweepBalances): {
  xlmPayment: number;
  usdcPayment: number;
  reserveReclaimed: number;
} {
  const fee = balances.feeXlm ?? Number(BASE_FEE) / 1e7;
  const reserve = minimumAccountBalanceXlm(balances.subentryCount);
  const xlmPayment = Math.max(0, Number((balances.xlmBalance - reserve - fee * 3).toFixed(7)));
  return {
    xlmPayment,
    usdcPayment: Math.max(0, balances.usdcBalance),
    reserveReclaimed: reserve,
  };
}

export function buildUsdcTrustlineTransaction(params: {
  sourceAddress: string;
  sequence: string;
  issuer?: string;
  networkPassphrase?: string;
}): Transaction {
  const issuer = params.issuer ?? TESTNET_USDC_ISSUER;
  const account = new Account(params.sourceAddress, params.sequence);
  return new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: params.networkPassphrase ?? STELLAR_CONFIG.networkPassphrase,
  })
    .addOperation(
      Operation.changeTrust({
        asset: new Asset("USDC", issuer),
      }),
    )
    .setTimeout(30)
    .build();
}

export function buildSweepTransaction(params: {
  sourceAddress: string;
  destination: string;
  sequence: string;
  balances: SweepBalances;
  issuer?: string;
  networkPassphrase?: string;
}): Transaction {
  const amounts = computeSweepAmounts(params.balances);
  const issuer = params.issuer ?? TESTNET_USDC_ISSUER;
  const account = new Account(params.sourceAddress, params.sequence);
  const builder = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: params.networkPassphrase ?? STELLAR_CONFIG.networkPassphrase,
  });

  if (amounts.xlmPayment > 0) {
    builder.addOperation(
      Operation.payment({
        destination: params.destination,
        asset: Asset.native(),
        amount: amounts.xlmPayment.toFixed(7),
      }),
    );
  }
  if (amounts.usdcPayment > 0) {
    builder.addOperation(
      Operation.payment({
        destination: params.destination,
        asset: new Asset("USDC", issuer),
        amount: amounts.usdcPayment.toFixed(7),
      }),
    );
  }
  builder.addOperation(
    Operation.accountMerge({
      destination: params.destination,
    }),
  );
  return builder.setTimeout(30).build();
}
