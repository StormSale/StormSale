// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";

const ADMIN = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const OTHER = "GCEZWKCA5VLDNRLN3RPRJMRZOX3Z6G5CHCGSNFHEYVXM3XOJMDS674JZ";

const chain = vi.hoisted(() => ({
  setPaused: vi.fn(),
  isPaused: vi.fn(),
}));
vi.mock("../lib/stellar", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/stellar")>()),
  setPausedContractCall: chain.setPaused,
  readIsPausedContract: chain.isPaused,
}));

const web3 = vi.hoisted(() => ({
  value: {} as Record<string, unknown>,
}));
vi.mock("../hooks/useWeb3", () => ({
  useWeb3: () => web3.value,
  useSafeWeb3: () => web3.value,
}));

import { RoleManagementPanel } from "../components/admin/RoleManagementPanel";
import { AdminTransferPanel, adminTransferError } from "../components/admin/AdminTransferPanel";
import { MaintenanceBanner } from "../components/shared/MaintenanceBanner";
import { Admin } from "../pages/Admin";
import {
  PROTOCOL_PAUSE_POLL_MS,
  useProtocolPauseState,
} from "../features/auth/web3/useProtocolPauseState";
import { setGlobalEmergencyPause } from "../lib/emergencyPause";
import { Web3Context, type Web3ContextType } from "../context/Web3Context";

const tx = { success: true, txHash: "deadbeef", resultValue: null };

beforeEach(() => {
  localStorage.clear();
  chain.setPaused.mockReset();
  chain.isPaused.mockReset();
  web3.value = {};
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("RoleManagementPanel (#723)", () => {
  const setup = () => {
    const calls = {
      grant: vi.fn(async () => tx),
      revoke: vi.fn(async () => tx),
      getRole: vi.fn(async () => "Auditor" as const),
    };
    render(<RoleManagementPanel admin={ADMIN} walletType="freighter" calls={calls} />);
    fireEvent.change(screen.getByLabelText("Account address"), { target: { value: ` ${OTHER} ` } });
    return calls;
  };

  it("grants the selected role and links the transaction", async () => {
    const calls = setup();
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "Auditor" } });
    fireEvent.click(screen.getByRole("button", { name: "Grant role" }));
    expect(await screen.findByRole("status")).toHaveProperty(
      "textContent",
      expect.stringMatching(/Granted Auditor to GCEZWK…74JZ/),
    );
    expect(calls.grant).toHaveBeenCalledWith(ADMIN, OTHER, "Auditor", "freighter");
    expect(screen.getByRole("link", { name: /Stellar Expert/ }).getAttribute("href")).toMatch(
      /deadbeef/,
    );
  });

  it("revokes, looks up, and shows decoded errors", async () => {
    const calls = setup();
    fireEvent.click(screen.getByRole("button", { name: "Look up role" }));
    expect((await screen.findByTestId("role-lookup-result")).textContent).toMatch(/Auditor/);
    calls.getRole.mockResolvedValueOnce(null as never);
    fireEvent.click(screen.getByRole("button", { name: "Look up role" }));
    await waitFor(() =>
      expect(screen.getByTestId("role-lookup-result").textContent).toMatch(/No role assigned/),
    );

    fireEvent.click(screen.getByRole("button", { name: "Revoke role" }));
    expect((await screen.findByRole("status")).textContent).toMatch(/Revoked the role/);
    expect(calls.revoke).toHaveBeenCalledWith(ADMIN, OTHER, "freighter");

    calls.revoke.mockRejectedValueOnce(new Error("An admin cannot revoke their own role (#16)."));
    fireEvent.click(screen.getByRole("button", { name: "Revoke role" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/#16/);
    calls.revoke.mockRejectedValueOnce("plain failure");
    fireEvent.click(screen.getByRole("button", { name: "Revoke role" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent?.trim()).toBe("plain failure"),
    );
  });

  it("rejects an invalid address without calling the contract", () => {
    const calls = setup();
    fireEvent.change(screen.getByLabelText("Account address"), { target: { value: "GBAD" } });
    fireEvent.click(screen.getByRole("button", { name: "Grant role" }));
    expect(screen.getByRole("alert").textContent).toMatch(/valid G… account/);
    expect(calls.grant).not.toHaveBeenCalled();
  });
});

describe("AdminTransferPanel (#725)", () => {
  const setup = (funded = true) => {
    const calls = {
      transfer: vi.fn(async () => tx),
      isFunded: vi.fn(async () => funded),
      getRole: vi.fn(async (a: string) => (a === OTHER ? ("Admin" as const) : null)),
    };
    render(<AdminTransferPanel admin={ADMIN} walletType="albedo" calls={calls} />);
    return calls;
  };
  const type = (a: string, b: string) => {
    fireEvent.change(screen.getByLabelText("New admin address"), { target: { value: a } });
    fireEvent.change(screen.getByLabelText("Confirm new admin address"), { target: { value: b } });
  };

  it("validates the double entry", () => {
    expect(adminTransferError(ADMIN, "x", "x")).toMatch(/G… address/);
    expect(adminTransferError(ADMIN, OTHER, ADMIN)).toMatch(/do not match/);
    expect(adminTransferError(ADMIN, ADMIN, ADMIN)).toMatch(/different account/);
    expect(adminTransferError(ADMIN, OTHER, ` ${OTHER}`)).toBeNull();
  });

  it("disables submit until the addresses match", () => {
    setup();
    type(OTHER, ADMIN);
    expect(
      (screen.getByRole("button", { name: "Transfer admin" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("refuses an unfunded account", async () => {
    const calls = setup(false);
    type(OTHER, OTHER);
    fireEvent.click(screen.getByRole("button", { name: "Transfer admin" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/does not exist on Horizon/);
    expect(calls.transfer).not.toHaveBeenCalled();
  });

  it("transfers and reads both roles back", async () => {
    const calls = setup();
    type(OTHER, OTHER);
    fireEvent.click(screen.getByRole("button", { name: "Transfer admin" }));
    expect((await screen.findByRole("status")).textContent).toMatch(
      /Previous admin: unknown · New admin: Admin/,
    );
    expect(calls.transfer).toHaveBeenCalledWith(ADMIN, OTHER, "albedo");
    expect((screen.getByLabelText("New admin address") as HTMLInputElement).value).toBe("");
  });

  it("shows transfer failures", async () => {
    const calls = setup();
    calls.transfer.mockRejectedValueOnce(new Error("Unauthorized (#3)."));
    type(OTHER, OTHER);
    fireEvent.click(screen.getByRole("button", { name: "Transfer admin" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/#3/);
    calls.transfer.mockRejectedValueOnce("raw");
    fireEvent.click(screen.getByRole("button", { name: "Transfer admin" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("raw"));
    calls.getRole.mockRejectedValue(new Error("rpc"));
    fireEvent.click(screen.getByRole("button", { name: "Transfer admin" }));
    expect((await screen.findByRole("status")).textContent).toMatch(/New admin: unknown/);
  });
});

describe("useProtocolPauseState (#724)", () => {
  it("reads is_paused for live wallets, polls, and exposes read errors", async () => {
    vi.useFakeTimers();
    const query = vi
      .fn()
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(new Error("no entrypoint"));
    const { result } = renderHook(() => useProtocolPauseState("freighter", query));
    await act(async () => {});
    expect(result.current.protocolPaused).toBe(true);
    await act(async () => {
      vi.advanceTimersByTime(PROTOCOL_PAUSE_POLL_MS);
    });
    expect(result.current.protocolPaused).toBe(false);
    expect(result.current.protocolPauseError).toBe("no entrypoint");
    query.mockRejectedValueOnce("bare");
    await act(async () => {
      await result.current.refreshProtocolPaused();
    });
    expect(result.current.protocolPauseError).toBe("bare");
  });

  it("follows the local kill-switch for the mock connector", async () => {
    const query = vi.fn();
    const { result } = renderHook(() => useProtocolPauseState("mock", query));
    expect(result.current.protocolPaused).toBe(false);
    act(() => {
      setGlobalEmergencyPause(true, ADMIN, "drill");
    });
    expect(result.current.protocolPaused).toBe(true);
    await act(async () => {
      await result.current.refreshProtocolPaused();
    });
    expect(query).not.toHaveBeenCalled();
    expect(result.current.protocolPauseError).toBeNull();
  });
});

describe("MaintenanceBanner (#724)", () => {
  it("renders only while paused, and not outside a provider", () => {
    const withPause = (paused: boolean) => (
      <Web3Context.Provider value={{ protocolPaused: paused } as unknown as Web3ContextType}>
        <MaintenanceBanner />
      </Web3Context.Provider>
    );
    const { rerender } = render(withPause(false));
    expect(screen.queryByTestId("maintenance-banner")).toBeNull();
    rerender(withPause(true));
    expect(screen.getByTestId("maintenance-banner").textContent).toMatch(
      /refunds remain available/,
    );
    rerender(<MaintenanceBanner />);
    expect(screen.queryByTestId("maintenance-banner")).toBeNull();
  });
});

describe("Admin page live controls (#723–#725)", () => {
  const liveAdmin = (over: Record<string, unknown> = {}) => {
    web3.value = {
      userAddress: ADMIN,
      userRole: "ADMIN",
      isConnected: true,
      updateUserRole: vi.fn(),
      connectorType: "freighter",
      protocolPaused: false,
      protocolPauseError: null,
      refreshProtocolPaused: vi.fn(async () => {}),
      ...over,
    };
    render(<Admin />);
  };
  const pauseGlobally = () => {
    fireEvent.click(screen.getByRole("button", { name: /Emergency Global Kill-Switch/ }));
    fireEvent.change(screen.getByPlaceholderText("Type PAUSE"), { target: { value: "pause" } });
    fireEvent.click(screen.getByRole("button", { name: /Execute Emergency Pause/ }));
  };

  it("pauses on-chain with set_paused and refreshes the shared flag", async () => {
    chain.setPaused.mockResolvedValue(tx);
    liveAdmin();
    expect(screen.getByTestId("role-management-panel")).toBeTruthy();
    expect(screen.getByTestId("admin-transfer-panel")).toBeTruthy();
    pauseGlobally();
    await waitFor(() => expect(chain.setPaused).toHaveBeenCalledWith(ADMIN, true, "freighter"));
    await waitFor(() =>
      expect(web3.value.refreshProtocolPaused as ReturnType<typeof vi.fn>).toHaveBeenCalled(),
    );
    await waitFor(() => expect(screen.queryByPlaceholderText("Type PAUSE")).toBeNull());
  });

  it("keeps the dialog open with the decoded error when set_paused fails", async () => {
    chain.setPaused.mockRejectedValueOnce(new Error("Unauthorized (#3)."));
    liveAdmin();
    pauseGlobally();
    expect((await screen.findByTestId("admin-action-error")).textContent).toMatch(/#3/);
    chain.setPaused.mockRejectedValueOnce("raw");
    fireEvent.click(screen.getByRole("button", { name: /Execute Emergency Pause/ }));
    await waitFor(() => expect(screen.getByTestId("admin-action-error").textContent).toBe("raw"));
  });

  it("shows the on-chain paused state and a read error", () => {
    liveAdmin({ protocolPaused: true, protocolPauseError: "no is_paused" });
    expect(screen.getByTestId("pause-read-error").textContent).toMatch(/no is_paused/);
    expect(screen.queryByRole("button", { name: /Emergency Global Kill-Switch/ })).toBeNull();
  });
});
