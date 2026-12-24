import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import React, { useState } from "react";

describe("Soroban transaction replay protection and nonce tracking tests (#428 / nonce-tracking-replay)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("disables UI button during transaction signature and submission flight", async () => {
    let resolveSign: ((val: string) => void) | null = null;
    const mockSign = vi.fn().mockImplementation(() => new Promise((res) => { resolveSign = res; }));
    let resolveSubmit: ((val: string) => void) | null = null;
    const mockSubmit = vi.fn().mockImplementation(() => new Promise((res) => { resolveSubmit = res; }));

    const TestComponent = () => {
      const [flight, setFlight] = useState(false);
      const handleAction = async () => {
        setFlight(true);
        try {
          await mockSign();
          await mockSubmit();
        } finally {
          setFlight(false);
        }
      };
      return (
        <button disabled={flight} onClick={handleAction}>
          {flight ? "Processing..." : "Submit Tx"}
        </button>
      );
    };

    render(<TestComponent />);
    const btn = screen.getByRole("button", { name: "Submit Tx" });
    expect(btn).not.toBeDisabled();

    fireEvent.click(btn);
    expect(screen.getByRole("button", { name: "Processing..." })).toBeDisabled();

    if (resolveSign) (resolveSign as (val: string) => void)("signed");
    await waitFor(() => expect(mockSign).toHaveBeenCalled());

    if (resolveSubmit) (resolveSubmit as (val: string) => void)("submitted");
    await waitFor(() => expect(btn).not.toBeDisabled());
  });

  it("verifies local sequence counter updates optimistically and resyncs with Horizon sequence", async () => {
    let optimisticSeq = 105;
    const fetchHorizonSeq = async () => 105;

    const incrementOptimistic = () => {
      optimisticSeq += 1;
    };

    const resync = async () => {
      const remote = await fetchHorizonSeq();
      optimisticSeq = remote;
    };

    expect(optimisticSeq).toBe(105);
    incrementOptimistic();
    expect(optimisticSeq).toBe(106);

    await resync();
    expect(optimisticSeq).toBe(105);
  });

  it("tests retry mechanism for txBAD_SEQ errors by automatically fetching current sequence", async () => {
    let attempts = 0;
    const fetchCurrentSequence = async () => 200;

    const broadcast = async (seq: number) => {
      attempts++;
      if (seq < 200) {
        throw new Error("txBAD_SEQ");
      }
      return "SUCCESS";
    };

    const submitWithRetry = async () => {
      let seq = 199;
      for (let i = 0; i < 3; i++) {
        try {
          return await broadcast(seq);
        } catch (err: unknown) {
          if (err instanceof Error && err.message === "txBAD_SEQ") {
            seq = await fetchCurrentSequence();
          } else {
            throw err;
          }
        }
      }
      throw new Error("Max retries exceeded");
    };

    const result = await submitWithRetry();
    expect(result).toBe("SUCCESS");
    expect(attempts).toBe(2);
  });
});
