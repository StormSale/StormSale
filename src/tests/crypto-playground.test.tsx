// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  AES_GCM_IV_BYTES,
  AES_GCM_TAG_BYTES,
  base64ToBytes,
  decryptPayloadWithEcdh,
  encryptPayloadWithEcdh,
  generateEcdhKeyPair,
  runCryptoPlaygroundSelfTest,
  tamperCiphertext,
  verifyGcmAuthenticationTag,
} from "../lib/auditor/cryptoPlayground";
import { CryptoPlayground } from "../components/auditor/CryptoPlayground";

const PAYLOAD = '{"saleId":"1042","amountXlm":125.5}';

describe("Crypto playground primitives (#187)", () => {
  it("encrypts with ECDH + AES-256-GCM and decrypts with the recipient keys", async () => {
    const recipient = await generateEcdhKeyPair();
    const ephemeral = await generateEcdhKeyPair();

    const encrypted = await encryptPayloadWithEcdh({
      plaintext: PAYLOAD,
      recipientPublicKey: recipient.publicKey,
      ephemeralPrivateKey: ephemeral.privateKey,
    });

    expect(encrypted.algorithm).toBe("AES-256-GCM");
    expect(encrypted.keyExchange).toBe("ECDH-P-256");
    expect(encrypted.kdf).toBe("HKDF-SHA-256");
    expect(base64ToBytes(encrypted.iv)).toHaveLength(AES_GCM_IV_BYTES);
    expect(base64ToBytes(encrypted.authTag)).toHaveLength(AES_GCM_TAG_BYTES);
    expect(encrypted.ciphertext).not.toContain("1042");

    const decrypted = await decryptPayloadWithEcdh({
      payload: encrypted,
      recipientPrivateKey: recipient.privateKey,
      ephemeralPublicKey: ephemeral.publicKey,
    });
    expect(decrypted).toBe(PAYLOAD);
  });

  it("verifies valid GCM tags and rejects tampered ciphertext", async () => {
    const recipient = await generateEcdhKeyPair();
    const ephemeral = await generateEcdhKeyPair();
    const encrypted = await encryptPayloadWithEcdh({
      plaintext: PAYLOAD,
      recipientPublicKey: recipient.publicKey,
      ephemeralPrivateKey: ephemeral.privateKey,
    });

    await expect(
      verifyGcmAuthenticationTag({
        payload: encrypted,
        recipientPrivateKey: recipient.privateKey,
        ephemeralPublicKey: ephemeral.publicKey,
      }),
    ).resolves.toBe(true);

    const tamperedPayload = {
      ...encrypted,
      ciphertext: tamperCiphertext(encrypted.ciphertext),
    };
    await expect(
      verifyGcmAuthenticationTag({
        payload: tamperedPayload,
        recipientPrivateKey: recipient.privateKey,
        ephemeralPublicKey: ephemeral.publicKey,
      }),
    ).resolves.toBe(false);

    await expect(
      decryptPayloadWithEcdh({
        payload: tamperedPayload,
        recipientPrivateKey: recipient.privateKey,
        ephemeralPublicKey: ephemeral.publicKey,
      }),
    ).rejects.toThrow(/NIST SP 800-38D/);
  });

  it("completes a full self-test round trip", async () => {
    const result = await runCryptoPlaygroundSelfTest("nist test payload");
    expect(result.passed).toBe(true);
    expect(result.decrypted).toBe("nist test payload");
    expect(result.tagVerified).toBe(true);
    expect(result.tamperedCiphertextRejected).toBe(true);
    expect(result.iv).toBeTruthy();
    expect(result.authTag).toBeTruthy();
  });

  it("rejects malformed keys and plaintext", async () => {
    await expect(
      encryptPayloadWithEcdh({
        plaintext: "",
        recipientPublicKey: "abc",
        ephemeralPrivateKey: "def",
      }),
    ).rejects.toThrow(/Plaintext/);

    await expect(
      encryptPayloadWithEcdh({
        plaintext: PAYLOAD,
        recipientPublicKey: "not-a-valid-key",
        ephemeralPrivateKey: "also-invalid",
      }),
    ).rejects.toThrow(/Private key must be|Recipient public key/);
  });
});

describe("CryptoPlayground component (#187)", () => {
  afterEach(cleanup);

  it("bootstraps key material and displays ciphertext, IV, and auth tag", async () => {
    render(<CryptoPlayground />);
    expect(screen.getByTestId("crypto-playground")).toBeTruthy();
    expect(screen.getByText(/Zero plaintext network transmission/i)).toBeTruthy();

    await waitFor(
      () => {
        const ciphertext = screen.getByTestId("crypto-ciphertext") as HTMLTextAreaElement;
        expect(ciphertext.value.length).toBeGreaterThan(0);
      },
      { timeout: 5000 },
    );

    const iv = screen.getByTestId("crypto-iv") as HTMLTextAreaElement;
    const tag = screen.getByTestId("crypto-auth-tag") as HTMLTextAreaElement;
    expect(base64ToBytes(iv.value)).toHaveLength(AES_GCM_IV_BYTES);
    expect(base64ToBytes(tag.value)).toHaveLength(AES_GCM_TAG_BYTES);
    expect((screen.getByTestId("crypto-recipient-public-key") as HTMLTextAreaElement).value).toBeTruthy();
    expect((screen.getByTestId("crypto-ephemeral-private-key") as HTMLTextAreaElement).value).toBeTruthy();

    await waitFor(
      () => {
        expect(screen.getByTestId("crypto-decrypted-output").textContent).toContain(
          "Tech Gadgets Pro",
        );
      },
      { timeout: 5000 },
    );
  });

  it("runs the self-test and tamper verification from the UI", async () => {
    render(<CryptoPlayground />);
    await waitFor(
      () => {
        expect((screen.getByTestId("crypto-ciphertext") as HTMLTextAreaElement).value).toBeTruthy();
        expect(
          (screen.getByRole("button", { name: /Run self-test/i }) as HTMLButtonElement).disabled,
        ).toBe(false);
      },
      { timeout: 5000 },
    );

    fireEvent.click(screen.getByRole("button", { name: /Run self-test/i }));
    await waitFor(
      () => {
        expect(screen.getByTestId("crypto-selftest-status").textContent).toMatch(
          /Round trip encrypted, decrypted/,
        );
      },
      { timeout: 5000 },
    );

    await waitFor(
      () => {
        expect(
          (screen.getByRole("button", { name: /Tamper Test/i }) as HTMLButtonElement).disabled,
        ).toBe(false);
      },
      { timeout: 5000 },
    );
    fireEvent.click(screen.getByRole("button", { name: /Tamper Test/i }));
    await waitFor(
      () => {
        expect(screen.getByTestId("crypto-tamper-result").textContent).toMatch(
          /Tampered ciphertext rejected/,
        );
      },
      { timeout: 5000 },
    );
  });

  it("encrypts updated plaintext and reports decryption locally", async () => {
    render(<CryptoPlayground />);
    await waitFor(
      () => {
        expect(
          (screen.getByTestId("crypto-recipient-public-key") as HTMLTextAreaElement).value,
        ).toBeTruthy();
        expect(
          (screen.getByRole("button", { name: /Run self-test/i }) as HTMLButtonElement).disabled,
        ).toBe(false);
      },
      { timeout: 5000 },
    );

    const initialCiphertext = (screen.getByTestId("crypto-ciphertext") as HTMLTextAreaElement).value;
    const plaintextInput = document.getElementById("crypto-plaintext") as HTMLTextAreaElement;
    fireEvent.change(plaintextInput, { target: { value: "custom local secret" } });
    fireEvent.click(screen.getByRole("button", { name: /Encrypt & Derive Shared Key/i }));

    await waitFor(
      () => {
        const value = (screen.getByTestId("crypto-ciphertext") as HTMLTextAreaElement).value;
        expect(value).toBeTruthy();
        expect(value).not.toBe(initialCiphertext);
      },
      { timeout: 5000 },
    );
    fireEvent.click(screen.getByRole("button", { name: /Decrypt & Verify Tag/i }));
    await waitFor(
      () => {
        expect(screen.getByTestId("crypto-decrypted-output").textContent).toContain(
          "custom local secret",
        );
      },
      { timeout: 5000 },
    );
  });
});
