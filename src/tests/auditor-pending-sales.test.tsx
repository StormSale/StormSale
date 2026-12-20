// @vitest-environment jsdom
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SorobanStreamEvent } from "../lib/sorobanEvents";

const stream = vi.hoisted(() => ({
  listeners: new Map<string, (event: SorobanStreamEvent) => void>(),
}));
const notify = vi.hoisted(() => ({ showNotification: vi.fn() }));

vi.mock("../context/SorobanEventsContext", () => ({
  useOptionalSorobanEventsActions: () => ({
    reconnect: () => {},
    registerRevalidateListener: () => () => {},
    subscribeToTopic: (topic: string, cb: (event: SorobanStreamEvent) => void) => {
      stream.listeners.set(topic, cb);
      return () => stream.listeners.delete(topic);
    },
  }),
}));

vi.mock("../context/NotificationContext", () => ({
  useNotification: () => ({ showNotification: notify.showNotification }),
}));

import { PendingSalesQueueWidget } from "../components/auditor/AuditorOverview";

const AFFILIATE_ADDR = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const XLM = 10_000_000n;

const saleEvent = (id: string): SorobanStreamEvent => ({
  id,
  type: "contract",
  ledger: 100,
  ledgerClosedAt: "2026-12-18T12:00:00Z",
  contractId: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  topic: ["sale", "logged"],
  value: [3, AFFILIATE_ADDR, 2000n * XLM, 100n * XLM],
  topicName: "log_sale",
});

beforeEach(() => {
  stream.listeners.clear();
  notify.showNotification.mockReset();
});
afterEach(cleanup);

describe("Auditor Pending Sales Queue (#live)", () => {
  it("renders live log_sale events and allows 1-click Approve Sale", () => {
    const onViewHistory = vi.fn();
    render(<PendingSalesQueueWidget onViewHistory={onViewHistory} />);

    const listener = stream.listeners.get("log_sale");
    expect(listener).toBeDefined();

    listener!(saleEvent("ev-101"));

    expect(screen.getByText("#3")).toBeTruthy();
    expect(screen.getByText("2000.00 XLM")).toBeTruthy();
    expect(screen.getByText("100.00 XLM")).toBeTruthy();

    const approveBtn = screen.getByRole("button", { name: /approve sale/i });
    expect(approveBtn).toBeTruthy();

    fireEvent.click(approveBtn);

    expect(notify.showNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "success",
        title: "Sale Approved",
      }),
    );
    expect(onViewHistory).toHaveBeenCalled();
  });
});
