import { useCallback, useEffect, useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../ui/card";
import { Button } from "../ui/button";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Unplug,
} from "lucide-react";
import {
  AES_GCM_IV_BYTES,
  AES_GCM_TAG_BYTES,
  CRYPTO_PLAYGROUND_ALGORITHM,
  CRYPTO_PLAYGROUND_CURVE,
  CRYPTO_PLAYGROUND_KDF,
  decryptPayloadWithEcdh,
  encryptPayloadWithEcdh,
  generateEcdhKeyPair,
  runCryptoPlaygroundSelfTest,
  tamperCiphertext,
  verifyGcmAuthenticationTag,
  type CryptoPlaygroundSelfTestResult,
  type EcdhEncryptedPayload,
} from "../../lib/auditor/cryptoPlayground";

const SAMPLE_PAYLOAD =
  '{"saleId":"1042","campaign":"Tech Gadgets Pro","amountXlm":125.5,"auditor":"northwind"}';

type TagStatus = "idle" | "verified" | "invalid";

const shortValue = (value: string, head = 14, tail = 10) =>
  value.length <= head + tail + 1 ? value : `${value.slice(0, head)}…${value.slice(-tail)}`;

export const CryptoPlayground = () => {
  const [plaintext, setPlaintext] = useState(SAMPLE_PAYLOAD);
  const [recipientPublicKey, setRecipientPublicKey] = useState("");
  const [recipientPrivateKey, setRecipientPrivateKey] = useState("");
  const [ephemeralPublicKey, setEphemeralPublicKey] = useState("");
  const [ephemeralPrivateKey, setEphemeralPrivateKey] = useState("");

  const [encrypted, setEncrypted] = useState<EcdhEncryptedPayload | null>(null);
  const [decrypted, setDecrypted] = useState("");
  const [tagStatus, setTagStatus] = useState<TagStatus>("idle");
  const [selfTest, setSelfTest] = useState<CryptoPlaygroundSelfTestResult | null>(null);
  const [tamperRejected, setTamperRejected] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const errorMessage = (err: unknown) =>
    err instanceof Error ? err.message : "Cryptographic operation failed.";

  const generateFreshKeys = useCallback(
    async (options?: { autoEncrypt?: boolean; runSelfTest?: boolean }) => {
      setBusyAction("keygen");
      setError(null);
      setTagStatus("idle");
      setTamperRejected(null);
      try {
        const [recipient, ephemeral] = await Promise.all([
          generateEcdhKeyPair(),
          generateEcdhKeyPair(),
        ]);
        setRecipientPublicKey(recipient.publicKey);
        setRecipientPrivateKey(recipient.privateKey);
        setEphemeralPublicKey(ephemeral.publicKey);
        setEphemeralPrivateKey(ephemeral.privateKey);

        if (options?.runSelfTest) {
          const result = await runCryptoPlaygroundSelfTest(plaintext || undefined);
          setSelfTest(result);
        }

        if (options?.autoEncrypt !== false) {
          const payload = await encryptPayloadWithEcdh({
            plaintext: plaintext || SAMPLE_PAYLOAD,
            recipientPublicKey: recipient.publicKey,
            ephemeralPrivateKey: ephemeral.privateKey,
          });
          setEncrypted(payload);
          const plain = await decryptPayloadWithEcdh({
            payload,
            recipientPrivateKey: recipient.privateKey,
            ephemeralPublicKey: ephemeral.publicKey,
          });
          setDecrypted(plain);
          setTagStatus(plain === (plaintext || SAMPLE_PAYLOAD) ? "verified" : "invalid");
        }
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setBusyAction(null);
      }
    },
    [plaintext],
  );

  useEffect(() => {
    void generateFreshKeys({ autoEncrypt: true });
    // Only bootstrap once when the playground opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleEncrypt = async () => {
    setBusyAction("encrypt");
    setError(null);
    setTagStatus("idle");
    setTamperRejected(null);
    try {
      const payload = await encryptPayloadWithEcdh({
        plaintext,
        recipientPublicKey,
        ephemeralPrivateKey,
      });
      setEncrypted(payload);
      setDecrypted("");
      setTagStatus("idle");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleDecryptAndVerify = async () => {
    if (!encrypted) {
      setError("Encrypt a payload first so there is ciphertext and an authentication tag to verify.");
      return;
    }
    setBusyAction("decrypt");
    setError(null);
    try {
      const plain = await decryptPayloadWithEcdh({
        payload: encrypted,
        recipientPrivateKey,
        ephemeralPublicKey,
      });
      setDecrypted(plain);
      setTagStatus("verified");
    } catch (err) {
      setDecrypted("");
      setTagStatus("invalid");
      setError(errorMessage(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleTamperTest = async () => {
    if (!encrypted) {
      setError("Encrypt a payload before running the authentication tag tamper test.");
      return;
    }
    setBusyAction("tamper");
    setError(null);
    try {
      const verified = await verifyGcmAuthenticationTag({
        payload: {
          ...encrypted,
          ciphertext: tamperCiphertext(encrypted.ciphertext),
        },
        recipientPrivateKey,
        ephemeralPublicKey,
      });
      setTamperRejected(!verified);
      if (verified) {
        setError("Tampered ciphertext unexpectedly passed GCM verification.");
      }
    } catch (err) {
      // Verification failure is the expected behaviour for tampered ciphertext.
      setTamperRejected(true);
      setError(errorMessage(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSelfTest = async () => {
    setBusyAction("selftest");
    setError(null);
    try {
      const result = await runCryptoPlaygroundSelfTest(plaintext || undefined);
      setSelfTest(result);
      setTamperRejected(result.tamperedCiphertextRejected);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyAction(null);
    }
  };

  const copyValue = async (field: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField((current) => (current === field ? null : current)), 1800);
    } catch {
      setError("Clipboard access is unavailable. Select the value and copy it manually.");
    }
  };

  const renderOutputField = (
    id: string,
    label: string,
    value: string,
    helper: string,
  ) => (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={id}
          className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400"
        >
          {label}
        </label>
        <button
          type="button"
          onClick={() => copyValue(id, value)}
          className="inline-flex items-center gap-1 text-[10px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
          aria-label={`Copy ${label}`}
        >
          <Copy className="w-3 h-3" />
          {copiedField === id ? "Copied" : "Copy"}
        </button>
      </div>
      <textarea
        id={id}
        data-testid={id}
        readOnly
        value={value}
        rows={3}
        className="w-full resize-none rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 p-3 font-mono text-[11px] leading-relaxed text-zinc-700 dark:text-zinc-300 break-all"
      />
      <p className="text-[10px] text-zinc-400 dark:text-zinc-500">{helper}</p>
    </div>
  );

  const selfTestPassed = Boolean(selfTest?.passed);

  return (
    <div className="space-y-6" data-testid="crypto-playground">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div>
          <div className="flex items-center gap-2 mb-1.5">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50 dark:bg-indigo-500/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
              <KeyRound className="w-3 h-3" />
              {CRYPTO_PLAYGROUND_ALGORITHM}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
              <Unplug className="w-3 h-3" />
              Client-side only
            </span>
          </div>
          <h2 className="text-3xl font-extrabold tracking-tight text-zinc-900 dark:text-white">
            Cryptographic Key Pair Export & Encapsulation Verification Playground
          </h2>
          <p className="mt-2 max-w-3xl text-sm font-medium text-zinc-500 dark:text-zinc-400">
            Run ECDH ({CRYPTO_PLAYGROUND_CURVE}) key agreement, derive an AES-256-GCM key with{" "}
            {CRYPTO_PLAYGROUND_KDF}, encrypt sample payloads locally, and verify NIST SP 800-38D
            authentication tags. Plaintext and keys never leave this browser tab.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleSelfTest()}
            disabled={busyAction !== null}
            className="rounded-xl"
          >
            <Sparkles className="mr-1.5 h-3.5 w-3.5" />
            {busyAction === "selftest" ? "Running self-test…" : "Run self-test"}
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => void generateFreshKeys({ autoEncrypt: true })}
            disabled={busyAction !== null}
            className="rounded-xl"
          >
            <RefreshCw
              className={`mr-1.5 h-3.5 w-3.5 ${busyAction === "keygen" ? "animate-spin" : ""}`}
            />
            {busyAction === "keygen" ? "Generating…" : "Generate keypairs"}
          </Button>
        </div>
      </div>

      {/* Status strip */}
      <div className="grid gap-3 md:grid-cols-3">
        <div className="flex items-start gap-3 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 p-4">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
          <div>
            <p className="text-xs font-bold text-zinc-900 dark:text-white">
              Zero plaintext network transmission
            </p>
            <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
              All operations use WebCrypto locally — 0 bytes sent over the network.
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 p-4">
          <ShieldCheck
            className={`mt-0.5 h-4 w-4 shrink-0 ${
              selfTestPassed
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-zinc-400 dark:text-zinc-500"
            }`}
          />
          <div>
            <p className="text-xs font-bold text-zinc-900 dark:text-white">
              NIST SP 800-38D tag verification
            </p>
            <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
              {selfTestPassed
                ? `Self-test passed in ${selfTest?.durationMs ?? 0} ms — valid tag accepted, tampered tag rejected.`
                : "Run the self-test to verify a valid tag and reject a tampered tag."}
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 p-4">
          <CheckCircle2
            className={`mt-0.5 h-4 w-4 shrink-0 ${
              tagStatus === "verified"
                ? "text-emerald-600 dark:text-emerald-400"
                : tagStatus === "invalid"
                  ? "text-rose-600 dark:text-rose-400"
                  : "text-zinc-400 dark:text-zinc-500"
            }`}
          />
          <div>
            <p className="text-xs font-bold text-zinc-900 dark:text-white">
              Current payload authentication
            </p>
            <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
              {tagStatus === "verified"
                ? "GCM authentication tag verified for the current ciphertext."
                : tagStatus === "invalid"
                  ? "Authentication tag verification failed for the current ciphertext."
                  : "Encrypt or decrypt the payload to verify its authentication tag."}
            </p>
          </div>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 p-4 text-xs font-medium text-rose-700 dark:text-rose-300"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="rounded-2xl border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50">
          <CardHeader>
            <CardTitle className="text-lg">Payload &amp; Ephemeral Inputs</CardTitle>
            <CardDescription>
              Provide plaintext, the recipient P-256 public key, and an ephemeral P-256 private
              key.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="crypto-plaintext"
                className="text-xs font-semibold text-zinc-600 dark:text-zinc-300"
              >
                Plaintext payload
              </label>
              <textarea
                id="crypto-plaintext"
                value={plaintext}
                onChange={(event) => setPlaintext(event.target.value)}
                rows={4}
                placeholder="Enter a payload to encrypt client-side…"
                className="w-full resize-y rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 p-3 text-sm text-zinc-800 dark:text-zinc-200 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="crypto-recipient-public-key"
                className="text-xs font-semibold text-zinc-600 dark:text-zinc-300"
              >
                Recipient public key (base64 raw, hex, PEM or JWK)
              </label>
              <textarea
                id="crypto-recipient-public-key"
                data-testid="crypto-recipient-public-key"
                value={recipientPublicKey}
                onChange={(event) => setRecipientPublicKey(event.target.value)}
                rows={2}
                spellCheck={false}
                placeholder="Recipient P-256 public key"
                className="w-full resize-none rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 p-3 font-mono text-[11px] text-zinc-700 dark:text-zinc-300 break-all outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
              />
              <p className="text-[10px] text-zinc-400 dark:text-zinc-500">
                {recipientPublicKey ? shortValue(recipientPublicKey) : "No public key loaded yet."}
              </p>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="crypto-ephemeral-private-key"
                className="text-xs font-semibold text-zinc-600 dark:text-zinc-300"
              >
                Ephemeral private key (base64 PKCS#8 or JWK)
              </label>
              <textarea
                id="crypto-ephemeral-private-key"
                data-testid="crypto-ephemeral-private-key"
                value={ephemeralPrivateKey}
                onChange={(event) => setEphemeralPrivateKey(event.target.value)}
                rows={2}
                spellCheck={false}
                placeholder="Ephemeral P-256 private key"
                className="w-full resize-none rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 p-3 font-mono text-[11px] text-zinc-700 dark:text-zinc-300 break-all outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
              />
              <p className="text-[10px] text-zinc-400 dark:text-zinc-500">
                {ephemeralPrivateKey
                  ? shortValue(ephemeralPrivateKey)
                  : "No ephemeral private key loaded yet."}
              </p>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <Button
                type="button"
                onClick={() => void handleEncrypt()}
                disabled={busyAction !== null || !plaintext.trim()}
                className="rounded-xl"
              >
                {busyAction === "encrypt" ? "Encrypting…" : "Encrypt & Derive Shared Key"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleDecryptAndVerify()}
                disabled={busyAction !== null || !encrypted}
                className="rounded-xl"
              >
                {busyAction === "decrypt" ? "Verifying…" : "Decrypt & Verify Tag"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleTamperTest()}
                disabled={busyAction !== null || !encrypted}
                className="rounded-xl"
              >
                {busyAction === "tamper" ? "Testing tamper…" : "Tamper Test"}
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50">
          <CardHeader>
            <CardTitle className="text-lg">Decryption Key Material</CardTitle>
            <CardDescription>
              Counterpart keys used to re-derive the shared secret and verify the GCM tag locally.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="crypto-recipient-private-key"
                className="text-xs font-semibold text-zinc-600 dark:text-zinc-300"
              >
                Recipient private key
              </label>
              <textarea
                id="crypto-recipient-private-key"
                data-testid="crypto-recipient-private-key"
                value={recipientPrivateKey}
                onChange={(event) => setRecipientPrivateKey(event.target.value)}
                rows={3}
                spellCheck={false}
                placeholder="Recipient P-256 private key"
                className="w-full resize-none rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 p-3 font-mono text-[11px] text-zinc-700 dark:text-zinc-300 break-all outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="crypto-ephemeral-public-key"
                className="text-xs font-semibold text-zinc-600 dark:text-zinc-300"
              >
                Ephemeral public key
              </label>
              <textarea
                id="crypto-ephemeral-public-key"
                data-testid="crypto-ephemeral-public-key"
                value={ephemeralPublicKey}
                onChange={(event) => setEphemeralPublicKey(event.target.value)}
                rows={2}
                spellCheck={false}
                placeholder="Ephemeral P-256 public key"
                className="w-full resize-none rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 p-3 font-mono text-[11px] text-zinc-700 dark:text-zinc-300 break-all outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
              />
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 p-3 space-y-1 text-[11px] text-zinc-600 dark:text-zinc-400">
              <div className="flex justify-between gap-2">
                <span>Curve</span>
                <span className="font-mono font-semibold">ECDH {CRYPTO_PLAYGROUND_CURVE}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span>Key derivation</span>
                <span className="font-mono font-semibold">{CRYPTO_PLAYGROUND_KDF}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span>IV length</span>
                <span className="font-mono font-semibold">{AES_GCM_IV_BYTES * 8} bits</span>
              </div>
              <div className="flex justify-between gap-2">
                <span>Auth tag</span>
                <span className="font-mono font-semibold">{AES_GCM_TAG_BYTES * 8} bits</span>
              </div>
            </div>

            {decrypted && (
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 p-3">
                <div className="mb-1 flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Decrypted plaintext (verified locally)
                </div>
                <pre
                  data-testid="crypto-decrypted-output"
                  className="whitespace-pre-wrap break-all font-mono text-xs text-emerald-900 dark:text-emerald-200"
                >
                  {decrypted}
                </pre>
              </div>
            )}

            {tamperRejected !== null && (
              <div
                data-testid="crypto-tamper-result"
                className={`flex items-center gap-2 rounded-xl border p-3 text-xs font-semibold ${
                  tamperRejected
                    ? "border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : "border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300"
                }`}
              >
                {tamperRejected ? (
                  <ShieldCheck className="h-4 w-4 shrink-0" />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                )}
                {tamperRejected
                  ? "Tampered ciphertext rejected — NIST SP 800-38D authentication tag verified."
                  : "Tampered ciphertext was not rejected."}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="rounded-2xl border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50">
        <CardHeader>
          <CardTitle className="text-lg">Encapsulation Output</CardTitle>
          <CardDescription>
            Ciphertext, initialization vector (IV), and authentication tag produced by AES-256-GCM.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {encrypted ? (
            <div className="grid gap-4 lg:grid-cols-3">
              {renderOutputField(
                "crypto-ciphertext",
                "Ciphertext",
                encrypted.ciphertext,
                `${encrypted.ciphertext.length} base64 chars`,
              )}
              {renderOutputField(
                "crypto-iv",
                "Initialization Vector (IV)",
                encrypted.iv,
                `${AES_GCM_IV_BYTES * 8}-bit nonce (12 bytes)`,
              )}
              {renderOutputField(
                "crypto-auth-tag",
                "Authentication Tag",
                encrypted.authTag,
                `${AES_GCM_TAG_BYTES * 8}-bit GCM tag (16 bytes)`,
              )}
            </div>
          ) : (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              No output yet. Generate keypairs and encrypt a payload to inspect the ciphertext, IV,
              and authentication tag.
            </p>
          )}
          {selfTest && (
            <div
              data-testid="crypto-selftest-status"
              className={`mt-4 flex items-start gap-2 rounded-xl border p-3 text-xs font-medium ${
                selfTest.passed
                  ? "border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300"
              }`}
            >
              {selfTest.passed ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span>
                {selfTest.passed
                  ? `Round trip encrypted, decrypted (${selfTest.decrypted.length} chars), verified the GCM tag, and rejected a tampered ciphertext.`
                  : "Self-test did not complete all checks. Review the error above and retry."}
              </span>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default CryptoPlayground;
