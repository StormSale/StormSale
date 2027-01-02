// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  Account,
  Address,
  Asset,
  BASE_FEE,
  Contract,
  Keypair,
  Memo,
  Networks,
  Operation,
  SorobanDataBuilder,
  Transaction,
  TransactionBuilder,
  nativeToScVal,
  xdr,
} from "@stellar/stellar-sdk";
import { STELLAR_CONFIG } from "../config/stellar";
import {
  PasskeyAuthCancelledError,
  PasskeyAuthExpiredError,
  PasskeyVerificationError,
  bufferToBase64Url,
  deriveStellarKeypairFromPasskey,
  registerPasskey,
  saveEncryptedPasskeyVault,
  signXdrWithPasskey,
  verifyTransactionSignature,
} from "../lib/passkeySigner";
import { invokeSorobanMethod } from "../lib/stellar";
import { rpcFallbackManager } from "../lib/rpcFallback";

function installMockWebAuthn(options?: {
  onGet?: (req: CredentialRequestOptions) => Promise<PublicKeyCredential | null>;
}) {
  const credentialId = new Uint8Array([10, 20, 30, 40]).buffer;

  const createMock = vi.fn(async () => ({
    rawId: credentialId,
    response: {
      attestationObject: new Uint8Array([1, 2, 3, 4]).buffer,
      getPublicKey: () => new Uint8Array([5, 6, 7, 8]).buffer,
    },
  }));

  const getMock = vi.fn(
    options?.onGet ??
      (async (req: CredentialRequestOptions) => {
        const challenge = bufferToBase64Url(req.publicKey!.challenge as ArrayBuffer);
        const clientDataJSON = new TextEncoder().encode(
          JSON.stringify({
            type: "webauthn.get",
            challenge,
            origin: "http://localhost",
          }),
        ).buffer;
        return {
          rawId: credentialId,
          response: {
            clientDataJSON,
            authenticatorData: new Uint8Array([9, 10, 11, 12]).buffer,
            signature: new Uint8Array([13, 14, 15, 16]).buffer,
          },
        } as unknown as PublicKeyCredential;
      }),
  );

  Object.defineProperty(window, "PublicKeyCredential", {
    value: function MockPublicKeyCredential() {},
    configurable: true,
  });
  Object.defineProperty(navigator, "credentials", {
    value: { create: createMock, get: getMock },
    configurable: true,
  });

  return { createMock, getMock };
}

function buildClassicPaymentTx(
  sourceAddress: string,
  passphrase = STELLAR_CONFIG.networkPassphrase,
) {
  const sourceAccount = new Account(sourceAddress, "42");
  return new TransactionBuilder(sourceAccount, {
    fee: BASE_FEE,
    networkPassphrase: passphrase,
  })
    .addOperation(
      Operation.payment({
        destination: Keypair.random().publicKey(),
        asset: Asset.native(),
        amount: "10",
      }),
    )
    .setTimeout(60)
    .build();
}

function buildSorobanAssembledTx(
  sourceAddress: string,
  passphrase = STELLAR_CONFIG.networkPassphrase,
): Transaction {
  const sourceAccount = new Account(sourceAddress, "99");
  const contract = new Contract("CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM");
  const sorobanData = new SorobanDataBuilder()
    .setResources(100_000, 1_024, 1_024)
    .setResourceFee(50_000)
    .build();

  return new TransactionBuilder(sourceAccount, {
    fee: String(Number(BASE_FEE) + 50_000),
    networkPassphrase: passphrase,
  })
    .addOperation(
      contract.call(
        "record_sale",
        Address.fromString(sourceAddress).toScVal(),
        nativeToScVal(1000n, { type: "i128" }),
      ),
    )
    .setSorobanData(sorobanData)
    .setTimeout(60)
    .build();
}

describe("Live WebAuthn Passkey XDR Signature Verification (#646)", () => {
  const originalPublicKeyCredential = (window as unknown as { PublicKeyCredential?: unknown })
    .PublicKeyCredential;
  const originalCredentials = navigator.credentials;

  beforeEach(() => {
    localStorage.clear();
    delete (window as unknown as { __MOCK_PASSKEY__?: boolean }).__MOCK_PASSKEY__;
  });

  afterEach(() => {
    if (originalPublicKeyCredential === undefined) {
      delete (window as unknown as { PublicKeyCredential?: unknown }).PublicKeyCredential;
    } else {
      Object.defineProperty(window, "PublicKeyCredential", {
        value: originalPublicKeyCredential,
        configurable: true,
      });
    }
    Object.defineProperty(navigator, "credentials", {
      value: originalCredentials,
      configurable: true,
    });
    delete (window as unknown as { __MOCK_PASSKEY__?: boolean }).__MOCK_PASSKEY__;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("A. signs and cryptographically verifies a Classic Stellar transaction envelope", async () => {
    installMockWebAuthn();
    const record = await registerPasskey("Classic Signer");
    const tx = buildClassicPaymentTx(record.stellarAddress, STELLAR_CONFIG.networkPassphrase);
    const expectedPayload = Buffer.from(tx.hash());

    const signedXdr = await signXdrWithPasskey(tx.toXDR(), STELLAR_CONFIG.networkPassphrase);
    const signedTx = TransactionBuilder.fromXDR(signedXdr, STELLAR_CONFIG.networkPassphrase);

    expect(signedTx.signatures.length).toBe(1);
    const sigObj = signedTx.signatures[0].signature as unknown as
      Uint8Array | { value: Uint8Array };
    const sigBytes = sigObj instanceof Uint8Array ? sigObj : sigObj.value;
    const pubKey = Keypair.fromPublicKey(record.stellarAddress);

    expect(pubKey.publicKey()).toBe(record.stellarAddress);
    expect(pubKey.verify(expectedPayload, Buffer.from(sigBytes))).toBe(true);
    expect(() =>
      verifyTransactionSignature(
        signedXdr,
        STELLAR_CONFIG.networkPassphrase,
        record.stellarAddress,
      ),
    ).not.toThrow();
  });

  it("B. signs and cryptographically verifies a Soroban assembled transaction envelope", async () => {
    installMockWebAuthn();
    const record = await registerPasskey("Soroban Signer");
    const sorobanTx = buildSorobanAssembledTx(
      record.stellarAddress,
      STELLAR_CONFIG.networkPassphrase,
    );
    const expectedPayload = Buffer.from(sorobanTx.hash());

    const signedXdr = await signXdrWithPasskey(sorobanTx.toXDR(), STELLAR_CONFIG.networkPassphrase);
    const signedTx = TransactionBuilder.fromXDR(signedXdr, STELLAR_CONFIG.networkPassphrase);

    expect(signedTx.signatures.length).toBe(1);
    const sigObj = signedTx.signatures[0].signature as unknown as
      Uint8Array | { value: Uint8Array };
    const sigBytes = sigObj instanceof Uint8Array ? sigObj : sigObj.value;
    const pubKey = Keypair.fromPublicKey(record.stellarAddress);

    expect(pubKey.verify(expectedPayload, Buffer.from(sigBytes))).toBe(true);
    expect(() =>
      verifyTransactionSignature(
        signedXdr,
        STELLAR_CONFIG.networkPassphrase,
        record.stellarAddress,
      ),
    ).not.toThrow();
  });

  it("C. rejects invalid signatures: wrong key, wrong payload, wrong network, missing, corrupted, wrong address, modified tx", async () => {
    installMockWebAuthn();
    const record = await registerPasskey("Strict Verifier");
    const tx = buildClassicPaymentTx(record.stellarAddress, STELLAR_CONFIG.networkPassphrase);
    const signedXdr = await signXdrWithPasskey(tx.toXDR(), STELLAR_CONFIG.networkPassphrase);

    // 1. Unsigned XDR (missing signature)
    expect(() =>
      verifyTransactionSignature(
        tx.toXDR(),
        STELLAR_CONFIG.networkPassphrase,
        record.stellarAddress,
      ),
    ).toThrow(PasskeyVerificationError);

    // 2. Wrong expected signer address
    const otherKeypair = Keypair.random();
    expect(() =>
      verifyTransactionSignature(
        signedXdr,
        STELLAR_CONFIG.networkPassphrase,
        otherKeypair.publicKey(),
      ),
    ).toThrow(PasskeyVerificationError);

    // 3. Signed with wrong key
    const wrongKeyTx = buildClassicPaymentTx(
      record.stellarAddress,
      STELLAR_CONFIG.networkPassphrase,
    );
    wrongKeyTx.sign(otherKeypair);
    expect(() =>
      verifyTransactionSignature(
        wrongKeyTx.toXDR(),
        STELLAR_CONFIG.networkPassphrase,
        record.stellarAddress,
      ),
    ).toThrow(PasskeyVerificationError);

    // 4. Wrong network passphrase
    expect(() =>
      verifyTransactionSignature(signedXdr, Networks.PUBLIC, record.stellarAddress),
    ).toThrow(PasskeyVerificationError);

    // 5. Corrupted / invalid signature bytes
    const corruptedTx = TransactionBuilder.fromXDR(signedXdr, STELLAR_CONFIG.networkPassphrase);
    const badSig = new Uint8Array(64).fill(0xab);
    corruptedTx.signatures[0] = new xdr.DecoratedSignature({
      hint: corruptedTx.signatures[0].hint,
      signature: Buffer.from(badSig),
    });
    expect(() =>
      verifyTransactionSignature(
        corruptedTx.toXDR(),
        STELLAR_CONFIG.networkPassphrase,
        record.stellarAddress,
      ),
    ).toThrow(PasskeyVerificationError);

    // 6. Signature generated for a different payload / modified transaction
    const originalTx = TransactionBuilder.fromXDR(signedXdr, STELLAR_CONFIG.networkPassphrase);
    const alteredTx = new TransactionBuilder(new Account(record.stellarAddress, "42"), {
      fee: BASE_FEE,
      networkPassphrase: STELLAR_CONFIG.networkPassphrase,
      memo: Memo.text("tampered"),
    })
      .addOperation(
        Operation.payment({
          destination: Keypair.random().publicKey(),
          asset: Asset.native(),
          amount: "10",
        }),
      )
      .setTimeout(60)
      .build();
    alteredTx.signatures.push(originalTx.signatures[0]);
    expect(() =>
      verifyTransactionSignature(
        alteredTx.toXDR(),
        STELLAR_CONFIG.networkPassphrase,
        record.stellarAddress,
      ),
    ).toThrow(PasskeyVerificationError);
  });

  it("D. aborts cleanly on WebAuthn cancellation, expiration, and challenge mismatch", async () => {
    installMockWebAuthn();
    const record = await registerPasskey("Failure Cases");
    const tx = buildClassicPaymentTx(record.stellarAddress, STELLAR_CONFIG.networkPassphrase);

    // 1. User cancels biometric prompt (NotAllowedError)
    installMockWebAuthn({
      onGet: async () => {
        const err = new Error("The operation either timed out or was not allowed.");
        err.name = "NotAllowedError";
        throw err;
      },
    });
    await expect(
      signXdrWithPasskey(tx.toXDR(), STELLAR_CONFIG.networkPassphrase),
    ).rejects.toBeInstanceOf(PasskeyAuthCancelledError);

    // 2. WebAuthn assertion expires (TimeoutError)
    installMockWebAuthn({
      onGet: async () => {
        const err = new Error("Credential request timeout.");
        err.name = "TimeoutError";
        throw err;
      },
    });
    await expect(
      signXdrWithPasskey(tx.toXDR(), STELLAR_CONFIG.networkPassphrase),
    ).rejects.toBeInstanceOf(PasskeyAuthExpiredError);

    // 3. Assertion challenge mismatch
    installMockWebAuthn({
      onGet: async () =>
        ({
          rawId: new Uint8Array([10, 20, 30, 40]).buffer,
          response: {
            clientDataJSON: new TextEncoder().encode(
              JSON.stringify({
                type: "webauthn.get",
                challenge: "wrong_challenge_value",
              }),
            ).buffer,
            authenticatorData: new Uint8Array([9, 10, 11, 12]).buffer,
            signature: new Uint8Array([13, 14, 15, 16]).buffer,
          },
        }) as unknown as PublicKeyCredential,
    });
    await expect(
      signXdrWithPasskey(tx.toXDR(), STELLAR_CONFIG.networkPassphrase),
    ).rejects.toBeInstanceOf(PasskeyVerificationError);
  });

  it("E. guards sendTransaction so unsigned or failed-signing XDRs are never submitted", async () => {
    installMockWebAuthn();
    const record = await registerPasskey("Submission Guard");

    const sendTransactionMock = vi.fn(async (signedTx: Transaction) => {
      // Verify the submitted transaction carries a valid Testnet signature for callerAddress.
      const sigObj = signedTx.signatures[0].signature as unknown as
        Uint8Array | { value: Uint8Array };
      const sigBytes = sigObj instanceof Uint8Array ? sigObj : sigObj.value;
      expect(
        Keypair.fromPublicKey(record.stellarAddress).verify(
          Buffer.from(signedTx.hash()),
          Buffer.from(sigBytes),
        ),
      ).toBe(true);
      return { status: "PENDING", hash: "f".repeat(64) };
    });

    const getTransactionMock = vi.fn(async () => ({
      status: "SUCCESS",
      returnValue: nativeToScVal(1, { type: "u32" }),
    }));

    const sorobanData = new SorobanDataBuilder()
      .setResources(100_000, 1_024, 1_024)
      .setResourceFee(50_000);

    vi.spyOn(rpcFallbackManager, "executeWithFallback").mockImplementation(async (fn) => {
      const fakeServer = {
        getAccount: async (address: string) => new Account(address, "99"),
        simulateTransaction: async () => ({
          id: "sim-1",
          latestLedger: 100,
          transactionData: sorobanData,
          minResourceFee: "50000",
          result: { auth: [], retval: nativeToScVal(1, { type: "u32" }) },
          events: [],
          _parsed: true,
        }),
        sendTransaction: sendTransactionMock,
        getTransaction: getTransactionMock,
      };
      return (fn as (server: unknown) => Promise<never>)(fakeServer);
    });

    // 1. When WebAuthn fails, sendTransaction must NOT be called.
    installMockWebAuthn({
      onGet: async () => null,
    });
    await expect(
      invokeSorobanMethod(
        record.stellarAddress,
        "record_sale",
        [nativeToScVal(1000n, { type: "i128" })],
        "passkey",
        "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
      ),
    ).rejects.toBeInstanceOf(PasskeyAuthCancelledError);
    expect(sendTransactionMock).not.toHaveBeenCalled();

    // 2. When WebAuthn signing succeeds for signer B while caller is account A,
    // invokeSorobanMethod's submission guard must reject and never call sendTransaction.
    const callerA = Keypair.random().publicKey();
    installMockWebAuthn();
    await expect(
      invokeSorobanMethod(
        callerA,
        "record_sale",
        [nativeToScVal(1000n, { type: "i128" })],
        "passkey",
        "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
      ),
    ).rejects.toBeInstanceOf(PasskeyVerificationError);
    expect(sendTransactionMock).not.toHaveBeenCalled();

    // 3. Control: when WebAuthn succeeds for the caller account and signature verifies, sendTransaction IS called.
    installMockWebAuthn();
    const res = await invokeSorobanMethod(
      record.stellarAddress,
      "record_sale",
      [nativeToScVal(1000n, { type: "i128" })],
      "passkey",
      "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
    );
    expect(res.success).toBe(true);
    expect(res.txHash).toBe("f".repeat(64));
    expect(sendTransactionMock).toHaveBeenCalledOnce();
  });

  it("F. rejects legacy mock-derived passkey signing outside test mode even with __MOCK_PASSKEY__", async () => {
    const publicKeySpki = bufferToBase64Url(new Uint8Array(32).fill(9).buffer);
    const derived = deriveStellarKeypairFromPasskey(publicKeySpki);
    await saveEncryptedPasskeyVault([
      {
        credentialId: "legacy-cred-no-seed",
        publicKeySpki,
        stellarAddress: derived.publicKey(),
        userName: "Legacy Mock User",
        createdAt: Date.now(),
      },
    ]);
    (window as unknown as { __MOCK_PASSKEY__?: boolean }).__MOCK_PASSKEY__ = true;
    vi.stubEnv("MODE", "development");

    const tx = buildClassicPaymentTx(derived.publicKey(), STELLAR_CONFIG.networkPassphrase);
    await expect(signXdrWithPasskey(tx.toXDR(), STELLAR_CONFIG.networkPassphrase)).rejects.toThrow(
      /no encrypted signing seed/i,
    );
  });
});
