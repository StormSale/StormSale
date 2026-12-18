// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";

const server = vi.hoisted(() => ({ simulateTransaction: vi.fn() }));
vi.mock("../lib/rpcFallback", () => ({
  rpcFallbackManager: {
    executeWithFallback: (fn: (s: typeof server) => Promise<unknown>) => fn(server),
    getActiveRpcServer: () => server,
  },
}));

vi.mock("../config/stellar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../config/stellar")>();
  return {
    ...actual,
    STELLAR_CONFIG: {
      ...actual.STELLAR_CONFIG,
      contractId: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
      horizonUrl: "https://horizon-testnet.stellar.org/",
    },
  };
});

import {
  decodeAdminContractError,
  getRoleContractQuery,
  grantRoleContractCall,
  isAccountFundedOnHorizon,
  readIsPausedContract,
  parseContractRole,
  revokeRoleContractCall,
  roleToScVal,
  setPausedContractCall,
  transferAdminContractCall,
} from "../lib/stellar";

const ADMIN = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const OTHER = "GCEZWKCA5VLDNRLN3RPRJMRZOX3Z6G5CHCGSNFHEYVXM3XOJMDS674JZ";

const okInvoke = () => vi.fn(async () => ({ success: true, txHash: "abc", resultValue: null }));
const native = (args: xdr.ScVal[]) => args.map((a) => scValToNative(a));

describe("admin contract calls (#723, #724, #725)", () => {
  it("encodes RoleType as a unit enum and reads it back", () => {
    expect(scValToNative(roleToScVal("Auditor"))).toEqual(["Auditor"]);
    expect(parseContractRole(["Advertiser"])).toBe("Advertiser");
    expect(parseContractRole("Admin")).toBe("Admin");
    expect(parseContractRole(null)).toBeNull();
    expect(parseContractRole(["Owner"])).toBeNull();
  });

  it("decodes contract errors and missing entrypoints", () => {
    expect(decodeAdminContractError(new Error("HostError: Error(Contract, #3)"))).toMatch(
      /Unauthorized/,
    );
    expect(decodeAdminContractError("Error(Contract, #16)")).toMatch(/own role/);
    expect(decodeAdminContractError("Error(Contract, #12)")).toMatch(/paused/);
    expect(decodeAdminContractError("Error(Contract, #42)")).toBe("Error(Contract, #42)");
    expect(
      decodeAdminContractError("trying to invoke non-existent contract function", "set_paused"),
    ).toMatch(/does not expose `set_paused`/);
    expect(decodeAdminContractError("MissingValue")).toMatch(/this entrypoint/);
    expect(decodeAdminContractError("network down")).toBe("network down");
  });

  it("builds each admin call with the contract's argument order", async () => {
    const invoke = okInvoke();
    await grantRoleContractCall(ADMIN, OTHER, "Affiliate", "freighter", { invoke });
    await revokeRoleContractCall(ADMIN, OTHER, "albedo", { invoke });
    await setPausedContractCall(ADMIN, true, "xbull", { invoke });
    await transferAdminContractCall(ADMIN, OTHER, "freighter", { invoke });
    const calls = invoke.mock.calls as unknown as [string, string, xdr.ScVal[], string][];
    expect(
      calls.map(([caller, method, args, wallet]) => [caller, method, native(args), wallet]),
    ).toEqual([
      [ADMIN, "grant_role", [ADMIN, OTHER, ["Affiliate"]], "freighter"],
      [ADMIN, "revoke_role", [ADMIN, OTHER], "albedo"],
      [ADMIN, "set_paused", [ADMIN, true], "xbull"],
      [ADMIN, "transfer_admin", [ADMIN, OTHER], "freighter"],
    ]);
  });

  it("surfaces decoded errors from failed calls", async () => {
    const invoke = vi.fn(async () => {
      throw new Error("Soroban simulation failed: Error(Contract, #16)");
    });
    await expect(revokeRoleContractCall(ADMIN, ADMIN, "freighter", { invoke })).rejects.toThrow(
      /cannot revoke their own role/,
    );
  });

  it("uses the shared invoke engine by default (mock wallet)", async () => {
    const result = await grantRoleContractCall(ADMIN, OTHER, "Advertiser", "mock");
    expect(result.success).toBe(true);
    expect(result.txHash).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("reads get_role and is_paused through simulation", async () => {
    const simulate = vi.fn(async (method: string) => (method === "is_paused" ? true : ["Auditor"]));
    await expect(getRoleContractQuery(OTHER, { simulate })).resolves.toBe("Auditor");
    await expect(readIsPausedContract({ simulate })).resolves.toBe(true);
    expect(simulate.mock.calls.map((c) => c[0])).toEqual(["get_role", "is_paused"]);

    const failing = vi.fn(async () => Promise.reject(new Error("Error(Contract, #2)")));
    await expect(getRoleContractQuery(OTHER, { simulate: failing })).rejects.toThrow(
      /not initialized/,
    );
    await expect(readIsPausedContract({ simulate: failing })).rejects.toThrow(
      /not initialized yet/,
    );
  });

  it("simulates read-only calls against Soroban RPC by default", async () => {
    server.simulateTransaction.mockResolvedValueOnce({
      transactionData: {},
      events: [],
      minResourceFee: "0",
      latestLedger: 1,
      result: { auth: [], retval: nativeToScVal(false) },
    });
    await expect(readIsPausedContract()).resolves.toBe(false);

    server.simulateTransaction.mockResolvedValueOnce({
      error: "HostError: Error(WasmVm, MissingValue) non-existent contract function",
      events: [],
      latestLedger: 1,
    });
    await expect(readIsPausedContract()).rejects.toThrow(/does not expose `is_paused`/);

    server.simulateTransaction.mockResolvedValueOnce({
      transactionData: {},
      events: [],
      minResourceFee: "0",
      latestLedger: 1,
    });
    await expect(getRoleContractQuery(OTHER)).rejects.toThrow(/returned no result/);
  });

  it("does not call RPC without a configured contract", async () => {
    const { STELLAR_CONFIG } = await import("../config/stellar");
    const saved = STELLAR_CONFIG.contractId;
    (STELLAR_CONFIG as { contractId: string }).contractId = "CINVALID";
    server.simulateTransaction.mockClear();
    await expect(readIsPausedContract()).rejects.toThrow(/No escrow contract is configured/);
    expect(server.simulateTransaction).not.toHaveBeenCalled();
    (STELLAR_CONFIG as { contractId: string }).contractId = saved;
  });

  it("checks that an account is funded on Horizon", async () => {
    const res = (status: number) => ({ status, ok: status >= 200 && status < 300 }) as Response;
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(res(200))
      .mockResolvedValueOnce(res(404))
      .mockResolvedValueOnce(res(500));
    await expect(isAccountFundedOnHorizon(OTHER, fetchFn)).resolves.toBe(true);
    expect(String(fetchFn.mock.calls[0][0])).toMatch(new RegExp(`/accounts/${OTHER}$`));
    await expect(isAccountFundedOnHorizon(OTHER, fetchFn)).resolves.toBe(false);
    await expect(isAccountFundedOnHorizon(OTHER, fetchFn)).rejects.toThrow("HTTP 500");

    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(res(404));
    await expect(isAccountFundedOnHorizon(OTHER)).resolves.toBe(false);
    spy.mockRestore();
  });
});
