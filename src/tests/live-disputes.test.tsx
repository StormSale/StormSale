// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createDispute,
  listDisputes,
  parseDispute,
  resolveDispute,
  validateDisputeInput,
  type LiveDispute,
  type NewDisputeInput,
} from "../lib/disputesApi";
import { LiveDisputesPanel } from "../components/affiliate/LiveDisputesPanel";
import { LiveDisputeQueue } from "../components/advertiser/LiveDisputeQueue";

const AFFILIATE = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const ADVERTISER = "GCEZWKCA5VLDNRLN3RPRJMRZOX3Z6G5CHCGSNFHEYVXM3XOJMDS674JZ";
const TX = "a".repeat(64);

const input = (over: Partial<NewDisputeInput> = {}): NewDisputeInput => ({
  campaignId: "12",
  affiliate: AFFILIATE,
  txHash: TX,
  reason: "unpaid_commission",
  description: "Commission for this sale was never paid.",
  evidenceLinks: ["https://example.com/receipt"],
  ...over,
});

const dispute = (over: Partial<LiveDispute> = {}): LiveDispute => ({
  id: "d1",
  campaignId: 12,
  affiliate: AFFILIATE,
  advertiser: ADVERTISER,
  txHash: TX,
  reason: "unpaid_commission",
  description: "Commission for this sale was never paid.",
  evidenceLinks: [],
  status: "OPEN",
  createdAt: "2026-12-18T10:00:00Z",
  ...over,
});

const response = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

afterEach(cleanup);

describe("validateDisputeInput (#717)", () => {
  it("accepts a complete ticket", () => {
    expect(validateDisputeInput(input())).toBeNull();
  });

  it.each([
    [{ campaignId: "abc" }, "numeric on-chain campaign ID"],
    [{ campaignId: "-1" }, "numeric on-chain campaign ID"],
    [{ affiliate: "nope" }, "valid StormSale account"],
    [{ txHash: "123" }, "64-character transaction hash"],
    [{ reason: "bogus" as never }, "dispute reason"],
    [{ description: "short" }, "at least 10"],
    [{ evidenceLinks: ["ftp://x"] }, "not a valid http(s) link"],
    [{ evidenceLinks: Array(6).fill("https://a.b") }, "at most 5"],
  ])("rejects %o", (over, message) => {
    expect(validateDisputeInput(input(over))).toMatch(message);
  });
});

describe("parseDispute (#717)", () => {
  it("rejects malformed records and normalises unknown reasons", () => {
    expect(parseDispute(null)).toBeNull();
    expect(parseDispute({ ...dispute(), status: "WEIRD" })).toBeNull();
    expect(
      parseDispute({ ...dispute(), reason: "made_up", evidenceLinks: ["x", 3] }),
    ).toMatchObject({ reason: "other", evidenceLinks: ["x"] });
  });
});

describe("createDispute (#717)", () => {
  it("checks the campaign on-chain and routes the ticket to its advertiser", async () => {
    const getCampaign = vi.fn().mockResolvedValue({ id: 12, advertiser: ADVERTISER });
    const fetchFn = vi.fn().mockResolvedValue(response(201, dispute()));
    const created = await createDispute(input({ txHash: TX.toUpperCase() }), {
      fetchFn,
      getCampaign,
    });

    expect(getCampaign).toHaveBeenCalledWith(12);
    const [url, init] = fetchFn.mock.calls[0];
    expect(String(url)).toMatch(/\/disputes$/);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toMatchObject({
      campaignId: 12,
      advertiser: ADVERTISER,
      txHash: TX,
      evidenceLinks: ["https://example.com/receipt"],
    });
    expect(created.id).toBe("d1");
  });

  it("refuses campaigns that do not exist on-chain without calling the API", async () => {
    const fetchFn = vi.fn();
    for (const getCampaign of [
      vi.fn().mockResolvedValue(null),
      vi.fn().mockRejectedValue(new Error("x")),
    ]) {
      await expect(createDispute(input(), { fetchFn, getCampaign })).rejects.toThrow(
        "Campaign #12 does not exist on-chain",
      );
    }
    await expect(createDispute(input({ txHash: "bad" }), { fetchFn })).rejects.toThrow(
      "transaction hash",
    );
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("surfaces backend errors and bad responses", async () => {
    const getCampaign = vi.fn().mockResolvedValue({ advertiser: ADVERTISER });
    await expect(
      createDispute(input(), {
        getCampaign,
        fetchFn: vi.fn().mockResolvedValue(response(409, { error: "Duplicate dispute" })),
      }),
    ).rejects.toThrow("Duplicate dispute");
    await expect(
      createDispute(input(), {
        getCampaign,
        fetchFn: vi.fn().mockResolvedValue(response(500, "oops")),
      }),
    ).rejects.toThrow("HTTP 500");
    await expect(
      createDispute(input(), {
        getCampaign,
        fetchFn: vi.fn().mockResolvedValue(response(201, {})),
      }),
    ).rejects.toThrow("unexpected response");
  });
});

describe("listDisputes / resolveDispute (#717)", () => {
  it("lists by role, newest first", async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      response(200, {
        disputes: [
          dispute({ id: "old", createdAt: "2026-01-01" }),
          dispute({ id: "new" }),
          { bad: 1 },
        ],
      }),
    );
    const rows = await listDisputes({ advertiser: ADVERTISER }, { fetchFn });
    expect(String(fetchFn.mock.calls[0][0])).toMatch(`/disputes?advertiser=${ADVERTISER}`);
    expect(rows.map((d) => d.id)).toEqual(["new", "old"]);

    await listDisputes({ affiliate: AFFILIATE }, { fetchFn });
    expect(String(fetchFn.mock.calls[1][0])).toMatch(`/disputes?affiliate=${AFFILIATE}`);
  });

  it("throws on list failures", async () => {
    await expect(
      listDisputes(
        { affiliate: AFFILIATE },
        { fetchFn: vi.fn().mockResolvedValue(response(503, {})) },
      ),
    ).rejects.toThrow("HTTP 503");
    await expect(
      listDisputes(
        { affiliate: AFFILIATE },
        { fetchFn: vi.fn().mockResolvedValue(response(200, {})) },
      ),
    ).rejects.toThrow("unexpected response");
  });

  it("PATCHes the advertiser's decision", async () => {
    const fetchFn = vi.fn().mockResolvedValue(response(200, dispute({ status: "RESOLVED" })));
    const updated = await resolveDispute(
      "d 1",
      { advertiser: ADVERTISER, status: "RESOLVED" },
      { fetchFn },
    );
    const [url, init] = fetchFn.mock.calls[0];
    expect(String(url)).toMatch(/\/disputes\/d%201$/);
    expect(init.method).toBe("PATCH");
    expect(updated.status).toBe("RESOLVED");
    await expect(
      resolveDispute(
        "d1",
        { advertiser: ADVERTISER, status: "REJECTED" },
        {
          fetchFn: vi.fn().mockResolvedValue(response(403, { error: "Not your campaign" })),
        },
      ),
    ).rejects.toThrow("Not your campaign");
    await expect(
      resolveDispute(
        "d1",
        { advertiser: ADVERTISER, status: "REJECTED" },
        {
          fetchFn: vi.fn().mockResolvedValue(response(200, null)),
        },
      ),
    ).rejects.toThrow("unexpected response");
  });
});

describe("LiveDisputesPanel (#717)", () => {
  it("files a ticket and lists the affiliate's disputes", async () => {
    const list = vi
      .fn()
      .mockResolvedValue([dispute({ evidenceLinks: ["https://e.x/1"], resolutionNote: "Paid" })]);
    const create = vi.fn().mockResolvedValue(dispute({ id: "d2" }));
    render(<LiveDisputesPanel affiliate={AFFILIATE} list={list} create={create} />);

    expect(await screen.findByTestId("live-dispute-d1")).toBeTruthy();
    expect(screen.getByText("Advertiser: Paid")).toBeTruthy();
    expect(list).toHaveBeenCalledWith({ affiliate: AFFILIATE });

    fireEvent.change(screen.getByLabelText("On-chain campaign ID"), { target: { value: "12" } });
    fireEvent.change(screen.getByLabelText("Sale transaction hash"), { target: { value: TX } });
    fireEvent.change(screen.getByLabelText("Dispute reason"), {
      target: { value: "incorrect_amount" },
    });
    fireEvent.change(screen.getByLabelText("Description"), {
      target: { value: "The commission was short." },
    });
    fireEvent.change(screen.getByLabelText(/Evidence links/), {
      target: { value: "https://a.example\nhttps://b.example" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit dispute" }));

    expect(await screen.findByRole("status")).toBeTruthy();
    expect(screen.getByText(/Dispute d2 filed for campaign #12/)).toBeTruthy();
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        campaignId: "12",
        reason: "incorrect_amount",
        evidenceLinks: ["https://a.example", "https://b.example"],
      }),
    );
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  });

  it("shows the on-chain rejection and load errors", async () => {
    const list = vi.fn().mockRejectedValue(new Error("HTTP 503"));
    const create = vi.fn().mockRejectedValue(new Error("Campaign #99 does not exist on-chain"));
    render(<LiveDisputesPanel affiliate={AFFILIATE} list={list} create={create} />);
    expect(await screen.findByText(/Disputes could not be loaded: HTTP 503/)).toBeTruthy();

    fireEvent.submit(screen.getByRole("button", { name: "Submit dispute" }).closest("form")!);
    expect(await screen.findByText("Campaign #99 does not exist on-chain")).toBeTruthy();
  });

  it("shows an empty state", async () => {
    render(<LiveDisputesPanel affiliate={AFFILIATE} list={vi.fn().mockResolvedValue([])} />);
    expect(await screen.findByText("No disputes filed yet.")).toBeTruthy();
  });
});

describe("LiveDisputeQueue (#717)", () => {
  it("lets the advertiser accept or reject open tickets", async () => {
    const list = vi.fn().mockResolvedValue([dispute(), dispute({ id: "d9", status: "RESOLVED" })]);
    const resolve = vi.fn().mockResolvedValue(dispute({ status: "RESOLVED" }));
    render(<LiveDisputeQueue advertiser={ADVERTISER} list={list} resolve={resolve} />);

    expect(await screen.findByText("1 open")).toBeTruthy();
    expect(list).toHaveBeenCalledWith({ advertiser: ADVERTISER });
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() =>
      expect(resolve).toHaveBeenCalledWith("d1", { advertiser: ADVERTISER, status: "RESOLVED" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    await waitFor(() =>
      expect(resolve).toHaveBeenCalledWith("d1", { advertiser: ADVERTISER, status: "REJECTED" }),
    );
  });

  it("reports resolve and load failures, and an empty queue", async () => {
    const resolve = vi.fn().mockRejectedValue(new Error("Not your campaign"));
    render(
      <LiveDisputeQueue
        advertiser={ADVERTISER}
        list={vi.fn().mockResolvedValue([dispute()])}
        resolve={resolve}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Accept" }));
    expect(await screen.findByText("Not your campaign")).toBeTruthy();
    cleanup();

    render(
      <LiveDisputeQueue
        advertiser={ADVERTISER}
        list={vi.fn().mockRejectedValue(new Error("down"))}
      />,
    );
    expect(await screen.findByText(/Disputes could not be loaded: down/)).toBeTruthy();
    cleanup();

    render(<LiveDisputeQueue advertiser={ADVERTISER} list={vi.fn().mockResolvedValue([])} />);
    expect(await screen.findByText(/No disputes have been filed/)).toBeTruthy();
  });
});

const web3 = vi.hoisted(() => ({ value: null as Record<string, unknown> | null }));
vi.mock("../hooks/useWeb3", () => ({ useSafeWeb3: () => web3.value }));
vi.mock("../lib/stellar", () => ({ getCampaignContractQuery: vi.fn() }));

describe("DisputesManager routing (#717)", () => {
  it("uses the backend panel for live wallets and the local sandbox otherwise", async () => {
    const { DisputesManager } = await import("../components/affiliate/DisputesManager");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(response(200, []));

    web3.value = { isConnected: true, userAddress: AFFILIATE, connectorType: "passkey" };
    render(<DisputesManager />);
    expect(screen.getByTestId("live-disputes-panel")).toBeTruthy();
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    cleanup();

    web3.value = { isConnected: true, userAddress: AFFILIATE, connectorType: "mock" };
    render(<DisputesManager />);
    expect(screen.queryByTestId("live-disputes-panel")).toBeNull();
    fetchSpy.mockRestore();
  });
});
