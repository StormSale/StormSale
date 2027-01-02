// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const ADMIN = "GDQP2KPQGKIHYJGXNUIYOMHARUARCA7DJT5FO2FFOOKY3B2WSQHG4W37";
const TARGET = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";

const mockWeb3 = {
  userAddress: ADMIN as string | null,
  connectorType: "passkey" as string | null,
  isConnected: true,
  isContractPaused: false,
  refreshContractPaused: vi.fn(async () => {}),
};

vi.mock("../hooks/useWeb3", () => ({ useWeb3: () => mockWeb3, useSafeWeb3: () => mockWeb3 }));
vi.mock("../config/stellar", async (orig) => {
  const actual = await orig<typeof import("../config/stellar")>();
  return {
    ...actual,
    STELLAR_CONFIG: {
      ...actual.STELLAR_CONFIG,
      network: "TESTNET",
      contractId: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    },
  };
});

const stellarMocks = vi.hoisted(() => ({
  getRoleContractQuery: vi.fn(),
  setPausedContractCall: vi.fn(),
  grantRoleContractCall: vi.fn(),
  revokeRoleContractCall: vi.fn(),
}));
vi.mock("../lib/stellar", async (orig) => {
  const actual = await orig<typeof import("../lib/stellar")>();
  return { ...actual, ...stellarMocks };
});

const sessionMocks = vi.hoisted(() => ({
  session: null as null | { token: string; isAdmin: boolean; address: string },
}));
vi.mock("../hooks/useBackendSession", () => ({
  useBackendSession: () => ({
    session: sessionMocks.session,
    signIn: vi.fn(),
    isSigningIn: false,
    error: null,
    configured: true,
  }),
}));

import { Admin } from "../pages/Admin";

const TX = "a".repeat(64);

describe("Admin dashboard access", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWeb3.userAddress = ADMIN;
    mockWeb3.connectorType = "passkey";
    mockWeb3.isContractPaused = false;
    sessionMocks.session = null;
  });

  it("denies accounts without the on-chain Admin role and offers no self-escalation", async () => {
    stellarMocks.getRoleContractQuery.mockResolvedValue("Affiliate");
    render(<Admin />);
    expect(await screen.findByText("Admin access required")).toBeDefined();
    expect(screen.getByText(/can't be self-assigned/i)).toBeDefined();
    expect(screen.queryByText(/Assume Admin Role/i)).toBeNull();
  });

  it("asks a signed-out visitor to sign in", () => {
    mockWeb3.userAddress = null;
    render(<Admin />);
    expect(screen.getByText("Sign in to continue")).toBeDefined();
  });

  it("admits the on-chain Admin and shows the overview", async () => {
    stellarMocks.getRoleContractQuery.mockResolvedValue("Admin");
    render(<Admin />);
    expect(await screen.findByText("Platform Admin")).toBeDefined();
    expect(screen.getByText("Protocol status")).toBeDefined();
    expect(screen.getByText("Contract live")).toBeDefined();
  });

  it("admits a backend admin, but disables contract controls without the on-chain role", async () => {
    stellarMocks.getRoleContractQuery.mockResolvedValue("Affiliate");
    sessionMocks.session = { token: "t", isAdmin: true, address: ADMIN };
    render(<Admin />);
    fireEvent.click(await screen.findByRole("button", { name: /Emergency pause/i }));
    expect(screen.getByText(/Requires the on-chain Admin role/i)).toBeDefined();
    expect(screen.queryByRole("button", { name: /Pause contract/i })).toBeNull();
  });
});

describe("Admin dashboard contract controls", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWeb3.userAddress = ADMIN;
    mockWeb3.isContractPaused = false;
    sessionMocks.session = null;
    stellarMocks.getRoleContractQuery.mockResolvedValue("Admin");
  });

  it("pauses the contract only after typing PAUSE, then shows the transaction", async () => {
    stellarMocks.setPausedContractCall.mockResolvedValue({ txHash: TX });
    render(<Admin />);
    fireEvent.click(await screen.findByRole("button", { name: /Emergency pause/i }));
    fireEvent.click(screen.getByRole("button", { name: /Pause contract/i }));

    const confirm = screen.getAllByRole("button", { name: /Pause contract/i }).at(-1)!;
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Type PAUSE to confirm/i), {
      target: { value: "PAUSE" },
    });
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(confirm);

    await waitFor(() =>
      expect(stellarMocks.setPausedContractCall).toHaveBeenCalledWith(ADMIN, true, "passkey"),
    );
    expect(await screen.findByText("Confirmed on-chain")).toBeDefined();
    expect(mockWeb3.refreshContractPaused).toHaveBeenCalled();
  });

  it("looks up and grants a role; granting Admin needs a typed confirmation", async () => {
    stellarMocks.grantRoleContractCall.mockResolvedValue({ txHash: TX });
    render(<Admin />);
    fireEvent.click(await screen.findByRole("button", { name: /^Roles$/i }));

    stellarMocks.getRoleContractQuery.mockResolvedValueOnce("Affiliate");
    fireEvent.change(screen.getByLabelText("Account address"), { target: { value: TARGET } });
    fireEvent.click(screen.getByRole("button", { name: /Look up/i }));
    expect(await screen.findByText("Affiliate", { selector: "strong" })).toBeDefined();

    fireEvent.click(screen.getByRole("radio", { name: /^Admin/ }));
    fireEvent.click(screen.getByRole("button", { name: /Grant Admin/i }));
    expect(screen.getByLabelText(/Type GRANT ADMIN to confirm/i)).toBeDefined();
  });

  it("does not let an admin change their own role", async () => {
    render(<Admin />);
    fireEvent.click(await screen.findByRole("button", { name: /^Roles$/i }));
    fireEvent.change(screen.getByLabelText("Account address"), { target: { value: ADMIN } });
    fireEvent.click(screen.getByRole("button", { name: /Look up/i }));
    await screen.findByText(/this is you/i);
    expect(
      (screen.getByRole("button", { name: /Revoke to Affiliate/i }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("shows backend sections behind a passkey verification prompt", async () => {
    render(<Admin />);
    fireEvent.click(await screen.findByRole("button", { name: /Audit log/i }));
    expect(screen.getAllByRole("button", { name: /Verify with passkey/i }).length).toBeGreaterThan(
      0,
    );
  });
});
