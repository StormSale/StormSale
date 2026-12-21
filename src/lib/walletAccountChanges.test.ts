// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";

const freighter = vi.hoisted(() => ({
  WatchWalletChanges: vi.fn(),
  getAddress: vi.fn(),
  getNetwork: vi.fn(),
  isConnected: vi.fn(),
  isAllowed: vi.fn(),
  setAllowed: vi.fn(),
  requestAccess: vi.fn(),
  signTransaction: vi.fn(),
}));

vi.mock("@stellar/freighter-api", () => freighter);

import { subscribeToAlbedoAccountChanges, subscribeToFreighterAccountChanges } from "./stellar";

const ADDR_1 = Keypair.random().publicKey();
const ADDR_2 = Keypair.random().publicKey();
const ADDR_3 = Keypair.random().publicKey();

async function flushPromises() {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("wallet account change subscriptions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete (window as any).albedo;
    delete (window as any).albedoApi;
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    delete (window as any).albedo;
    delete (window as any).albedoApi;
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it("subscribes to Freighter WatchWalletChanges, dedupes and cleans up", async () => {
    let watchCallback: ((params: any) => void) | null = null;
    const stop = vi.fn();
    const watch = vi.fn((cb: (params: any) => void) => {
      watchCallback = cb;
      return {};
    });
    freighter.WatchWalletChanges.mockImplementation(function () {
      return { watch, stop };
    });

    const onChange = vi.fn();
    const unsubscribe = subscribeToFreighterAccountChanges(onChange);
    await vi.waitFor(() => expect(freighter.WatchWalletChanges).toHaveBeenCalledTimes(1));

    watchCallback!({ address: ADDR_1, network: "TESTNET" });
    watchCallback!({ address: ADDR_1, network: "TESTNET" });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(ADDR_1, "TESTNET");

    watchCallback!({ address: ADDR_2, network: "TESTNET" });
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenLastCalledWith(ADDR_2, "TESTNET");

    // Error payloads from Freighter must not switch the connected address.
    watchCallback!({ address: "", network: "", error: { message: "locked" } });
    expect(onChange).toHaveBeenCalledTimes(2);

    unsubscribe();
    expect(stop).toHaveBeenCalledTimes(1);
    watchCallback!({ address: ADDR_3, network: "TESTNET" });
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("re-checks Freighter on focus and visibility when the watcher is unavailable", async () => {
    freighter.WatchWalletChanges.mockImplementation(function () {
      throw new Error("watcher unavailable");
    });
    freighter.getAddress.mockResolvedValue({ address: ADDR_1 });
    freighter.getNetwork.mockResolvedValue({ network: "TESTNET" });

    const onChange = vi.fn();
    const unsubscribe = subscribeToFreighterAccountChanges(onChange);
    await flushPromises();

    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith(ADDR_1, "TESTNET"));

    // Same account on focus does not trigger a second refresh.
    window.dispatchEvent(new Event("focus"));
    await flushPromises();
    expect(onChange).toHaveBeenCalledTimes(1);

    freighter.getAddress.mockResolvedValue({ address: ADDR_2 });
    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(onChange).toHaveBeenLastCalledWith(ADDR_2, "TESTNET"));

    // Visibility returning to visible also polls.
    freighter.getAddress.mockResolvedValue({ address: ADDR_3 });
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() => expect(onChange).toHaveBeenLastCalledWith(ADDR_3, "TESTNET"));

    unsubscribe();
    freighter.getAddress.mockResolvedValue({ address: ADDR_1 });
    window.dispatchEvent(new Event("focus"));
    await flushPromises();
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  it("polls Albedo on focus, dedupes and removes listeners on cleanup", async () => {
    const getPublicKey = vi.fn().mockResolvedValue(ADDR_1);
    (window as any).albedo = { getPublicKey };

    const onChange = vi.fn();
    const unsubscribe = subscribeToAlbedoAccountChanges(onChange);

    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith(ADDR_1));

    window.dispatchEvent(new Event("focus"));
    await flushPromises();
    expect(onChange).toHaveBeenCalledTimes(1);

    getPublicKey.mockResolvedValue(ADDR_2);
    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(onChange).toHaveBeenLastCalledWith(ADDR_2));

    unsubscribe();
    getPublicKey.mockResolvedValue(ADDR_3);
    window.dispatchEvent(new Event("focus"));
    await flushPromises();
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("reads Albedo account changes from active intent sessions", async () => {
    const onChange = vi.fn();
    const unsubscribe = subscribeToAlbedoAccountChanges(onChange);

    window.sessionStorage.setItem(
      "albedo_session_abc",
      JSON.stringify({ pubkey: ADDR_2, valid_until: Date.now() + 60_000 }),
    );
    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith(ADDR_2));

    unsubscribe();
  });
});
