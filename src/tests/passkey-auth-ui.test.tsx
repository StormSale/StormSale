// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Keypair } from "@stellar/stellar-sdk";

const web3 = vi.hoisted(() => ({
  current: {
    userAddress: null as string | null,
    userRole: "AFFILIATE",
    xlmBalance: "100.00",
    connectorType: "passkey" as string | null,
    connectWallet: vi.fn().mockResolvedValue(undefined),
    disconnectWallet: vi.fn(),
    updateUserRole: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("../hooks/useWeb3", () => ({
  useWeb3: () => web3.current,
}));

import { PassphraseBackupModal } from "../components/auth/PassphraseBackupModal";
import { SecuritySettingsModal } from "../components/auth/SecuritySettingsModal";
import { CryptoAuthModal } from "../components/shared/CryptoAuthModal";
import { UserMenu } from "../components/shared/UserMenu";
import {
  deriveKeypairFromPassphrase,
  generatePassphrase,
  isBackupVerified,
  savePassphraseToVault,
} from "../lib/passphraseVault";
import { bindPasskeyToAddress } from "../lib/passkeySigner";

describe("Passkey-Only Auth, Backup Onboarding, Recovery & Security Settings UI (#770, #771, #774, #775)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    web3.current.userAddress = null;
    web3.current.connectorType = "passkey";
  });

  it("renders 12-word passphrase grid with blur-to-reveal, copy notice, and 3-word verification", async () => {
    const phrase = generatePassphrase();
    const words = phrase.split(" ");
    const kp = await deriveKeypairFromPassphrase(phrase);
    const addr = kp.publicKey();
    await savePassphraseToVault(phrase, addr, false);

    const onVerified = vi.fn();
    render(
      <PassphraseBackupModal
        isOpen={true}
        onClose={vi.fn()}
        passphrase={phrase}
        stellarAddress={addr}
        onVerified={onVerified}
      />,
    );

    const grid = screen.getByTestId("passphrase-word-grid");
    expect(grid.className).toContain("blur-sm");

    fireEvent.click(screen.getByRole("button", { name: /Click to reveal passphrase/i }));
    expect(grid.className).not.toContain("blur-sm");

    fireEvent.click(screen.getByRole("button", { name: /I've Saved It — Verify 3 Words/i }));

    const inputs = document.querySelectorAll<HTMLInputElement>('input[id^="verify-word-"]');
    expect(inputs.length).toBe(3);

    // Wrong word rejected
    fireEvent.change(inputs[0], { target: { value: "wrongword" } });
    fireEvent.click(screen.getByRole("button", { name: /Confirm Backup/i }));
    expect(screen.getByRole("alert").textContent).toMatch(/does not match/i);

    // Fill all 3 correct words
    inputs.forEach((input) => {
      const idx = Number(input.id.replace("verify-word-", ""));
      fireEvent.change(input, { target: { value: words[idx] } });
    });

    fireEvent.click(screen.getByRole("button", { name: /Confirm Backup/i }));

    await waitFor(
      () => {
        expect(onVerified).toHaveBeenCalledTimes(1);
      },
      { timeout: 5000 },
    );
    expect(isBackupVerified(addr)).toBe(true);
  });

  it("routes to recovery tab when passkey authentication is unsupported", async () => {
    web3.current.connectWallet.mockRejectedValueOnce(
      Object.assign(new Error("No passkey available"), { name: "PasskeyUnsupportedError" }),
    );

    render(<CryptoAuthModal isOpen={true} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Continue with Passkey/i }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Recover with Passphrase/i })).toBeDefined();
      expect(screen.getByText("No passkey available")).toBeDefined();
    });
  });

  it("CryptoAuthModal has zero external wallet prompts and supports 12-word paste-all recovery", async () => {
    const phrase = generatePassphrase();
    const expectedKp = await deriveKeypairFromPassphrase(phrase);

    render(<CryptoAuthModal isOpen={true} onClose={vi.fn()} />);

    expect(screen.queryByText(/Freighter/i)).toBeNull();
    expect(screen.queryByText(/Albedo/i)).toBeNull();
    expect(screen.queryByText(/xBull/i)).toBeNull();
    expect(screen.queryByText(/Ledger/i)).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: /Recover with Passphrase/i }));
    fireEvent.change(screen.getByLabelText("Word 1"), { target: { value: phrase } });
    fireEvent.click(screen.getByRole("button", { name: /Restore Identity & Bind Passkey/i }));

    await waitFor(
      () => {
        expect(web3.current.connectWallet).toHaveBeenCalledWith(
          "passkey",
          expectedKp.publicKey(),
        );
      },
      { timeout: 12000 },
    );
  }, 15000);

  it("UserMenu shows persistent backup reminder pill when unverified and opens Security & Recovery", () => {
    const addr = Keypair.random().publicKey();
    web3.current.userAddress = addr;
    web3.current.connectorType = "passkey";

    render(<UserMenu />);

    expect(screen.getByTestId("backup-reminder-pill").textContent).toMatch(
      /Back up your passphrase/i,
    );

    fireEvent.click(screen.getByRole("button", { name: /Account menu for/i }));
    fireEvent.click(screen.getByRole("button", { name: /Security & Recovery/i }));

    expect(screen.getByRole("heading", { name: /Passkeys & Backup Passphrase/i })).toBeDefined();
  });

  it("SecuritySettingsModal reveals passphrase after biometric check and auto-masks after 30s", async () => {
    const phrase = generatePassphrase();
    const kp = await deriveKeypairFromPassphrase(phrase);
    const addr = kp.publicKey();
    await savePassphraseToVault(phrase, addr, true);
    await bindPasskeyToAddress(addr, "Alice", "Primary MacBook");

    render(
      <SecuritySettingsModal isOpen={true} onClose={vi.fn()} stellarAddress={addr} />,
    );

    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(
      screen.getByRole("button", { name: /Reveal Passphrase \(Biometric Check\)/i }),
    );

    await waitFor(
      () => {
        expect(screen.getByTestId("revealed-passphrase-box").textContent).toContain(phrase);
      },
      { timeout: 5000 },
    );

    // Advance 30 seconds -> auto-masks
    for (let s = 0; s < 31; s++) {
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
    }
    expect(screen.queryByTestId("revealed-passphrase-box")).toBeNull();
    vi.useRealTimers();
  });
});
