// @vitest-environment jsdom
import { Buffer } from "buffer";
globalThis.Buffer = Buffer;

import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { Keypair } from "@stellar/stellar-sdk";
import { Web3Provider, useWeb3 } from "../context/Web3Context";
import {
  loadPersistedWalletSession,
  savePersistedWalletSession,
} from "../features/auth/web3/sessionPersistence";

const mockFetchXlmBalance = vi.fn();
const mockFetchAssetBalances = vi.fn();
const mockFundTestnetAccount = vi.fn();
const mockGetTokenAllowanceQuery = vi.fn();
const mockInspectMultiSigAccount = vi.fn();
const mockRegisterUser = vi.fn();
const mockAssertNotSanctioned = vi.fn();
const mockAuthenticateWithPasskey = vi.fn();
const mockLoadEncryptedPasskeyVault = vi.fn();

vi.mock("../lib/stellar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/stellar")>();
  return {
    ...actual,
    fetchXlmBalance: (...args: unknown[]) => mockFetchXlmBalance(...args),
    fetchAssetBalances: (...args: unknown[]) => mockFetchAssetBalances(...args),
    fetchXlmBalanceWithState: (...args: unknown[]) =>
      Promise.resolve(mockFetchXlmBalance(...args)).then((balance: string) => ({
        state: balance.includes("Unfunded") ? "unfunded" : "active",
        balance,
      })),
    fetchAssetBalancesWithState: (...args: unknown[]) =>
      Promise.resolve(mockFetchAssetBalances(...args)).then((balances: Record<string, string>) => ({
        state: "active",
        balances,
      })),
    fundTestnetAccount: (...args: unknown[]) => mockFundTestnetAccount(...args),
    getTokenAllowanceQuery: (...args: unknown[]) => mockGetTokenAllowanceQuery(...args),
    isPausedContractQuery: vi.fn().mockResolvedValue(false),
  };
});

vi.mock("../lib/multisig", () => ({
  inspectMultiSigAccount: (...args: unknown[]) => mockInspectMultiSigAccount(...args),
}));

vi.mock("../utils/api", () => ({
  registerUser: (...args: unknown[]) => mockRegisterUser(...args),
}));

vi.mock("../lib/sanctions", () => ({
  assertNotSanctioned: (...args: unknown[]) => mockAssertNotSanctioned(...args),
}));

vi.mock("../lib/passkeySigner", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/passkeySigner")>();
  return {
    ...actual,
    authenticateWithPasskey: (...args: unknown[]) => mockAuthenticateWithPasskey(...args),
    loadEncryptedPasskeyVault: (...args: unknown[]) => mockLoadEncryptedPasskeyVault(...args),
  };
});

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("Web3Context Demo Sandbox -> Live Passkey upgrade isolation (#651)", () => {
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <Web3Provider>{children}</Web3Provider>
  );

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    mockFetchXlmBalance.mockReset();
    mockFetchAssetBalances.mockReset();
    mockFundTestnetAccount.mockReset();
    mockGetTokenAllowanceQuery.mockReset();
    mockInspectMultiSigAccount.mockReset();
    mockRegisterUser.mockReset();
    mockAssertNotSanctioned.mockReset();
    mockAuthenticateWithPasskey.mockReset();
    mockLoadEncryptedPasskeyVault.mockReset();

    mockFetchXlmBalance.mockResolvedValue("42.5000");
    mockFetchAssetBalances.mockResolvedValue({ XLM: "42.5000", USDC: "10.00", EURC: "0.00" });
    mockFundTestnetAccount.mockResolvedValue(true);
    mockGetTokenAllowanceQuery.mockResolvedValue(0);
    mockInspectMultiSigAccount.mockResolvedValue(null);
    mockRegisterUser.mockResolvedValue({ success: true, role: "AFFILIATE" });
    mockAssertNotSanctioned.mockResolvedValue(undefined);
    mockLoadEncryptedPasskeyVault.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("prevents a pending upgrade from reconnecting after disconnectWallet during sanctions/post-auth awaits", async () => {
    const liveAddr = Keypair.random().publicKey();
    const { result } = renderHook(() => useWeb3(), { wrapper });

    await act(async () => {
      await result.current.connectWallet("demo");
    });
    expect(result.current.isConnected).toBe(true);
    expect(result.current.connectorType).toBe("demo");

    // Defer sanctions screening for the live upgrade
    const sanctionsDeferred = createDeferred<void>();
    mockAssertNotSanctioned.mockReturnValueOnce(sanctionsDeferred.promise);

    let pendingUpgrade!: Promise<void>;
    act(() => {
      pendingUpgrade = result.current.connectWallet("passkey", liveAddr);
    });

    // Wait until sanctions screening is actually in flight for the live address
    await waitFor(() => {
      expect(mockAssertNotSanctioned).toHaveBeenCalledWith(liveAddr, "sign-in:passkey");
    });

    // User clicks Disconnect while upgrade is awaiting screening
    act(() => {
      result.current.disconnectWallet();
    });
    expect(result.current.isConnected).toBe(false);
    expect(result.current.userAddress).toBeNull();

    // Sanctions resolves late — MUST NOT reconnect the session
    await act(async () => {
      sanctionsDeferred.resolve(undefined);
      await pendingUpgrade;
    });

    expect(result.current.isConnected).toBe(false);
    expect(result.current.userAddress).toBeNull();
    expect(result.current.connectorType).toBeNull();
    expect(result.current.xlmBalance).toBe("0.00");
    expect(loadPersistedWalletSession()).toBeNull();
  });

  it("atomically invalidates demo balance and role when live identity commits, and updates once live data loads", async () => {
    const liveAddr = Keypair.random().publicKey();
    const { result } = renderHook(() => useWeb3(), { wrapper });

    // Start in Demo Sandbox with ADVERTISER role and 10000.00 XLM
    mockRegisterUser.mockResolvedValueOnce({ success: true, role: "ADVERTISER" });
    await act(async () => {
      await result.current.connectWallet("demo");
    });
    expect(result.current.xlmBalance).toBe("10000.00");
    expect(result.current.userRole).toBe("ADVERTISER");

    // Defer multisig, balance, allowance, and backend role for the live upgrade
    const multiSigDeferred = createDeferred<null>();
    const xlmDeferred = createDeferred<string>();
    const assetsDeferred = createDeferred<{ XLM: string; USDC: string; EURC: string }>();
    const allowanceDeferred = createDeferred<number>();
    const backendRoleDeferred = createDeferred<{ success: boolean; role: string }>();

    mockInspectMultiSigAccount.mockReturnValueOnce(multiSigDeferred.promise);
    mockFetchXlmBalance.mockReturnValueOnce(xlmDeferred.promise);
    mockFetchAssetBalances.mockReturnValueOnce(assetsDeferred.promise);
    mockGetTokenAllowanceQuery.mockReturnValueOnce(allowanceDeferred.promise);
    mockRegisterUser.mockReturnValueOnce(backendRoleDeferred.promise);

    let upgradePromise!: Promise<void>;
    act(() => {
      upgradePromise = result.current.connectWallet("passkey", liveAddr);
    });

    // Immediately after identity commit (while multisig & balance fetches are still pending):
    // demo balance (10000.00) and demo role (ADVERTISER) MUST already be invalidated
    await waitFor(() => {
      expect(result.current.userAddress).toBe(liveAddr);
      expect(result.current.connectorType).toBe("passkey");
    });
    expect(result.current.xlmBalance).toBe("—");
    expect(result.current.assetBalances.XLM).toBe("—");
    expect(result.current.userRole).toBeNull();
    expect(loadPersistedWalletSession()?.userRole).toBeNull();

    // Now resolve live multisig, balances, allowance, and backend role
    await act(async () => {
      multiSigDeferred.resolve(null);
      xlmDeferred.resolve("88.2500");
      assetsDeferred.resolve({ XLM: "88.2500", USDC: "15.00", EURC: "0.00" });
      allowanceDeferred.resolve(50);
      backendRoleDeferred.resolve({ success: true, role: "AFFILIATE" });
      await upgradePromise;
    });

    expect(result.current.xlmBalance).toBe("88.2500");
    expect(result.current.assetBalances.USDC).toBe("15.00");
    expect(result.current.tokenAllowance).toBe(50);
    expect(result.current.userRole).toBe("AFFILIATE");
    expect(loadPersistedWalletSession()?.userAddress).toBe(liveAddr);
    expect(loadPersistedWalletSession()?.userRole).toBe("AFFILIATE");
  });

  it("preserves demo balance and role when Passkey authentication fails before committing live identity", async () => {
    const existingAddr = Keypair.random().publicKey();
    mockLoadEncryptedPasskeyVault.mockResolvedValueOnce([
      {
        credentialId: "cred-1",
        publicKeySpki: btoa("pk-1"),
        stellarAddress: existingAddr,
        userName: "Existing",
        createdAt: 1,
      },
    ]);
    mockAuthenticateWithPasskey.mockRejectedValueOnce(new Error("Passkey prompt cancelled"));
    mockRegisterUser.mockResolvedValueOnce({ success: true, role: "ADVERTISER" });

    const { result } = renderHook(() => useWeb3(), { wrapper });

    await act(async () => {
      await result.current.connectWallet("demo");
    });
    expect(result.current.connectorType).toBe("demo");
    expect(result.current.xlmBalance).toBe("10000.00");
    expect(result.current.userRole).toBe("ADVERTISER");

    await expect(
      act(async () => {
        await result.current.connectWallet("passkey");
      }),
    ).rejects.toThrow(/Passkey prompt cancelled/);

    // Demo session state remains intact on failure before identity commit
    expect(result.current.connectorType).toBe("demo");
    expect(result.current.xlmBalance).toBe("10000.00");
    expect(result.current.userRole).toBe("ADVERTISER");
  });

  it("guards late hydration, updateUserRole, and disconnected refreshMultiSigInfo writes", async () => {
    const persistedAddr = Keypair.random().publicKey();
    savePersistedWalletSession({
      connectorType: "passkey",
      userAddress: persistedAddr,
      network: "TESTNET",
      userRole: "ADVERTISER",
      persistedAt: Date.now(),
    });

    const hydrationMultiSig = createDeferred<{
      accountId: string;
      isMultiSig: boolean;
      thresholds: { low: number; med: number; high: number };
      signers: never[];
    } | null>();
    const roleUpdateDeferred = createDeferred<{ success: boolean; role: string }>();

    mockInspectMultiSigAccount.mockReturnValueOnce(hydrationMultiSig.promise);
    mockRegisterUser.mockReturnValueOnce(roleUpdateDeferred.promise);

    const { result } = renderHook(() => useWeb3(), { wrapper });

    // Wait until hydration actually enters multisig inspection before disconnecting
    await waitFor(() => {
      expect(mockInspectMultiSigAccount).toHaveBeenCalledWith(persistedAddr);
    });

    let pendingRole!: Promise<void>;
    act(() => {
      pendingRole = result.current.updateUserRole("ADMIN");
    });

    // Disconnect while hydration multisig inspection and role update are in flight
    act(() => {
      result.current.disconnectWallet();
    });

    await act(async () => {
      hydrationMultiSig.resolve({
        accountId: persistedAddr,
        isMultiSig: true,
        thresholds: { low: 2, med: 2, high: 2 },
        signers: [],
      });
      roleUpdateDeferred.resolve({ success: true, role: "ADMIN" });
      await pendingRole;
      await Promise.resolve();
    });

    expect(result.current.isConnected).toBe(false);
    expect(result.current.userRole).toBeNull();
    expect(result.current.isMultiSigAccount).toBe(false);

    // Calling refreshMultiSigInfo while disconnected clears cleanly
    await act(async () => {
      const info = await result.current.refreshMultiSigInfo();
      expect(info).toBeNull();
    });
  });

  it("retains pending active-session role updates when a concurrent Passkey upgrade rejects", async () => {
    const existingAddr = Keypair.random().publicKey();
    mockLoadEncryptedPasskeyVault.mockResolvedValueOnce([
      {
        credentialId: "cred-retain",
        publicKeySpki: btoa("pk-retain"),
        stellarAddress: existingAddr,
        userName: "Existing",
        createdAt: 1,
      },
    ]);
    mockAuthenticateWithPasskey.mockRejectedValueOnce(new Error("Biometric prompt dismissed"));

    const { result } = renderHook(() => useWeb3(), { wrapper });

    await act(async () => {
      await result.current.connectWallet("demo");
    });
    expect(result.current.userRole).toBe("AFFILIATE");

    const roleDeferred = createDeferred<{ success: boolean; role: string }>();
    mockRegisterUser.mockReturnValueOnce(roleDeferred.promise);

    let pendingRole!: Promise<void>;
    act(() => {
      pendingRole = result.current.updateUserRole("ADVERTISER");
    });

    // Start a Passkey upgrade that fails before committing — must NOT invalidate pendingRole
    await expect(
      act(async () => {
        await result.current.connectWallet("passkey");
      }),
    ).rejects.toThrow(/Biometric prompt dismissed/);

    await act(async () => {
      roleDeferred.resolve({ success: true, role: "ADVERTISER" });
      await pendingRole;
    });

    expect(result.current.connectorType).toBe("demo");
    expect(result.current.userRole).toBe("ADVERTISER");
  });

  it("rejects delayed allowance reads bound to a previous account after switching accounts", async () => {
    const accountA = Keypair.random().publicKey();
    const accountB = Keypair.random().publicKey();

    mockFetchXlmBalance.mockResolvedValueOnce("10.0000").mockResolvedValueOnce("99.0000");
    mockFetchAssetBalances
      .mockResolvedValueOnce({ XLM: "10.0000", USDC: "1.00", EURC: "0.00" })
      .mockResolvedValueOnce({ XLM: "99.0000", USDC: "50.00", EURC: "0.00" });
    mockGetTokenAllowanceQuery.mockResolvedValueOnce(100).mockResolvedValueOnce(250);

    const { result } = renderHook(() => useWeb3(), { wrapper });

    await act(async () => {
      await result.current.connectWallet("passkey", accountA);
    });
    expect(result.current.userAddress).toBe(accountA);
    expect(result.current.tokenAllowance).toBe(100);

    // Switch to account B
    await act(async () => {
      await result.current.connectWallet("passkey", accountB);
    });
    expect(result.current.userAddress).toBe(accountB);
    expect(result.current.tokenAllowance).toBe(250);

    // A stale delayed allowance read for account A fires after account B is committed
    mockGetTokenAllowanceQuery.mockResolvedValueOnce(999);
    await act(async () => {
      const stale = await result.current.refreshTokenAllowance(undefined, "XLM", accountA);
      expect(stale).toBe(0);
    });

    // Account B's allowance must remain intact
    expect(result.current.tokenAllowance).toBe(250);

    // Mid-flight balance and allowance refreshes must not write after disconnectWallet()
    const staleXlm = createDeferred<string>();
    const staleAllowance = createDeferred<number>();
    mockFetchXlmBalance.mockReturnValueOnce(staleXlm.promise);
    mockGetTokenAllowanceQuery.mockReturnValueOnce(staleAllowance.promise);

    let pendingBal!: Promise<void>;
    let pendingAllow!: Promise<number>;
    act(() => {
      pendingBal = result.current.refreshBalances();
      pendingAllow = result.current.refreshTokenAllowance(undefined, "XLM", accountB);
    });

    act(() => {
      result.current.disconnectWallet();
    });

    await act(async () => {
      staleXlm.resolve("777.0000");
      staleAllowance.resolve(777);
      await pendingBal;
      expect(await pendingAllow).toBe(0);
    });

    expect(result.current.xlmBalance).toBe("0.00");
    expect(result.current.tokenAllowance).toBe(0);
    // Calling refreshTokenAllowance while disconnected clears cleanly and returns 0
    await act(async () => {
      expect(await result.current.refreshTokenAllowance()).toBe(0);
    });
  });
});
