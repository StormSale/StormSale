// @vitest-environment node
// Node environment: ed25519 signing rejects jsdom-realm Uint8Arrays.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { Keypair } from "@stellar/stellar-sdk";

const member = Keypair.random();
const web3 = vi.hoisted(() => ({
  current: { userAddress: null as string | null, connectorType: null as string | null },
}));
const signer = vi.hoisted(() => ({ fn: vi.fn() }));
const notify = vi.hoisted(() => vi.fn());

vi.mock("../hooks/useWeb3", () => ({ useSafeWeb3: () => web3.current }));
vi.mock("../context/NotificationContext", () => ({
  useNotification: () => ({ showNotification: notify }),
}));
vi.mock("../lib/accountMessageSigner", async (orig) => ({
  ...(await orig<typeof import("../lib/accountMessageSigner")>()),
  accountMessageSigner: signer.fn,
}));

import { OrganizationProvider, useOrganization } from "../context/OrganizationContext";
import { loadOrganizationState, saveOrganizationState } from "../lib/teamPermissions";
import { sep53SignWithKeypair } from "../lib/accountMessageSigner";

function withContext() {
  let ctx!: ReturnType<typeof useOrganization>;
  const Probe = () => {
    ctx = useOrganization();
    return null;
  };
  renderToString(
    <OrganizationProvider>
      <Probe />
    </OrganizationProvider>,
  );
  return ctx;
}

const titles = () => notify.mock.calls.map(([n]) => n.title);

describe("Team seat verification", () => {
  beforeEach(() => {
    notify.mockReset();
    signer.fn.mockReset();
    signer.fn.mockImplementation((message: string) => sep53SignWithKeypair(member, message));
    web3.current = { userAddress: member.publicKey(), connectorType: "passkey" };
    const state = loadOrganizationState();
    saveOrganizationState({
      ...state,
      members: [
        ...state.members.filter((m) => m.walletAddress !== member.publicKey()),
        {
          id: "mem-me",
          walletAddress: member.publicKey(),
          name: "Me",
          role: "EDITOR",
          addedAt: new Date().toISOString(),
          addedBy: state.ownerAddress,
          authSignatureStatus: "pending",
        },
      ],
    });
  });

  it("signs a fresh challenge with the account key and marks the seat verified", async () => {
    const verified = await withContext().verifyCurrentMemberSignature();
    expect(verified).toBe(true);
    expect(signer.fn).toHaveBeenCalledWith(
      expect.stringContaining(`Member: ${member.publicKey()}`),
      member.publicKey(),
    );
    const seat = loadOrganizationState().members.find((m) => m.id === "mem-me");
    expect(seat?.authSignatureStatus).toBe("verified");
    expect(seat?.authSignature).not.toMatch(/^SIG_/);
    expect(titles()).toContain("Team Seat Verified");
  });

  it("refuses a signature from a different key", async () => {
    signer.fn.mockImplementation((message: string) =>
      sep53SignWithKeypair(Keypair.random(), message),
    );
    expect(await withContext().verifyCurrentMemberSignature()).toBe(false);
    expect(titles()).toContain("Verification Failed");
    const seat = loadOrganizationState().members.find((m) => m.id === "mem-me");
    expect(seat?.authSignatureStatus).toBe("pending");
  });

  it("does not sign for demo sessions, signed-out users or non-members", async () => {
    web3.current = { userAddress: member.publicKey(), connectorType: "demo" };
    expect(await withContext().verifyCurrentMemberSignature()).toBe(false);
    web3.current = { userAddress: null, connectorType: null };
    expect(await withContext().verifyCurrentMemberSignature()).toBe(false);
    web3.current = { userAddress: Keypair.random().publicKey(), connectorType: "passkey" };
    expect(await withContext().verifyCurrentMemberSignature()).toBe(false);
    expect(signer.fn).not.toHaveBeenCalled();
    expect(titles()).toEqual(["Passkey Required", "Sign In Required", "Not a Team Member"]);
  });
});
