// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const { registerSWMock } = vi.hoisted(() => ({
  registerSWMock: vi.fn(),
}));

vi.mock("virtual:pwa-register", () => ({
  registerSW: registerSWMock,
}));

import {
  initPwaServiceWorker,
  resetPwaUpdateStateForTests,
} from "../lib/pwa";
import { PwaUpdateBanner } from "../components/shared/PwaUpdateBanner";

describe("PWA Service Worker Update Prompt (#744)", () => {
  const originalServiceWorkerDescriptor = Object.getOwnPropertyDescriptor(
    navigator,
    "serviceWorker",
  );

  beforeEach(() => {
    vi.clearAllMocks();
    resetPwaUpdateStateForTests();
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { register: vi.fn() },
    });
  });

  afterEach(() => {
    cleanup();
    resetPwaUpdateStateForTests();
    if (originalServiceWorkerDescriptor) {
      Object.defineProperty(navigator, "serviceWorker", originalServiceWorkerDescriptor);
    } else {
      delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    }
  });

  it("shows 'New version available' banner on needRefresh and calls updateSW(true) on Reload", async () => {
    const updateSW = vi.fn().mockResolvedValue(undefined);
    let capturedCallbacks: { onNeedRefresh?: () => void } = {};

    registerSWMock.mockImplementation((opts: { onNeedRefresh?: () => void }) => {
      capturedCallbacks = opts;
      return updateSW;
    });

    render(<PwaUpdateBanner />);
    expect(screen.queryByTestId("pwa-update-banner")).toBeNull();

    initPwaServiceWorker();
    expect(registerSWMock).toHaveBeenCalledTimes(1);

    act(() => {
      capturedCallbacks.onNeedRefresh?.();
    });

    expect(screen.getByTestId("pwa-update-banner")).toBeDefined();
    expect(screen.getByText(/New version available/i)).toBeDefined();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Reload/i }));
    });
    expect(updateSW).toHaveBeenCalledWith(true);
  });

  it("dismisses the update banner cleanly", () => {
    let capturedCallbacks: { onNeedRefresh?: () => void } = {};
    registerSWMock.mockImplementation((opts: { onNeedRefresh?: () => void }) => {
      capturedCallbacks = opts;
      return vi.fn();
    });

    render(<PwaUpdateBanner />);
    initPwaServiceWorker();

    act(() => {
      capturedCallbacks.onNeedRefresh?.();
    });
    expect(screen.getByTestId("pwa-update-banner")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /Dismiss update banner/i }));
    expect(screen.queryByTestId("pwa-update-banner")).toBeNull();
  });

  it("emits zero console warnings when service workers are disabled or blocked", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    // Simulate Playwright / private browsing where navigator.serviceWorker is undefined
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: undefined,
    });

    expect(initPwaServiceWorker()).toBeUndefined();
    expect(registerSWMock).not.toHaveBeenCalled();

    // Simulate blocked SW throwing SecurityError or triggering onRegisterError
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { register: vi.fn() },
    });
    registerSWMock.mockImplementationOnce((opts: { onRegisterError?: (err: unknown) => void }) => {
      opts.onRegisterError?.(new TypeError("Cannot read properties of undefined (reading 'waiting')"));
      return vi.fn();
    });

    expect(() => initPwaServiceWorker()).not.toThrow();
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();

    warnSpy.mockRestore();
    errorSpy.mockRestore();
  });
});
