// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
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

import { useSaleLoggedToasts } from "../hooks/useSaleLoggedToasts";

const ME = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const OTHER = "GCEZWKCA5VLDNRLN3RPRJMRZOX3Z6G5CHCGSNFHEYVXM3XOJMDS674JZ";
const XLM = 10_000_000n;

/** A log_sale event as the stream delivers it once decoded (scValToNative). */
const saleEvent = (id: string, affiliate: string): SorobanStreamEvent => ({
  id,
  type: "contract",
  ledger: 100,
  ledgerClosedAt: "2026-12-18T12:00:00Z",
  contractId: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  topic: ["sale", "logged"],
  value: [7, affiliate, 1000n * XLM, 50n * XLM],
  topicName: "log_sale",
});

function Harness({ address, onViewSales }: { address: string | null; onViewSales: () => void }) {
  useSaleLoggedToasts(address, onViewSales);
  return null;
}

beforeEach(() => {
  stream.listeners.clear();
  notify.showNotification.mockReset();
});
afterEach(cleanup);

describe("useSaleLoggedToasts (#718)", () => {
  it("toasts the connected affiliate's sale with campaign, commission and a My Sales link", () => {
    const onViewSales = vi.fn();
    render(<Harness address={ME} onViewSales={onViewSales} />);
    stream.listeners.get("log_sale")!(saleEvent("e1", ME));

    expect(notify.showNotification).toHaveBeenCalledTimes(1);
    const toast = notify.showNotification.mock.calls[0][0];
    expect(toast).toMatchObject({
      type: "success",
      title: "New sale logged!",
      confetti: true,
      actionLabel: "View My Sales",
      campaignId: "7",
    });
    expect(toast.message).toContain("Campaign #7");
    expect(toast.message).toContain("50.00 XLM commission");
    toast.onAction();
    expect(onViewSales).toHaveBeenCalled();
  });

  it("ignores other affiliates' sales and duplicate deliveries", () => {
    render(<Harness address={ME} onViewSales={vi.fn()} />);
    const listener = stream.listeners.get("log_sale")!;
    listener(saleEvent("e2", OTHER));
    listener(saleEvent("e3", ME));
    listener(saleEvent("e3", ME));
    expect(notify.showNotification).toHaveBeenCalledTimes(1);
  });

  it("does not subscribe without a connected wallet", () => {
    render(<Harness address={null} onViewSales={vi.fn()} />);
    expect(stream.listeners.has("log_sale")).toBe(false);
  });
});
