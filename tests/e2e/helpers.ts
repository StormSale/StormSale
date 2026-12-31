import { expect, type Locator, type Page } from "@playwright/test";

// A checksum-valid ed25519 public key (the all-zero key). The read-only flow now
// validates keys with StrKey, so a "G" + 55 x "A" string is correctly rejected.
export const VALID_WATCH_KEY = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
export const VALID_WATCH_KEY_SHORT = "GAAAAA...AWHF";
export const DEMO_ADDRESS_SHORT = "GASTOR...7777";
export const VALID_RECOVERY_PASSPHRASE =
  "able acid aged also anchor angel angle ankle apple april apron arch";

/**
 * Installs a deterministic virtual WebAuthn authenticator in the browser context so
 * Passkey registration and assertion flows work reliably in headless Chromium, Firefox,
 * and WebKit without requiring OS biometric hardware.
 */
export async function installVirtualWebAuthn(page: Page) {
  await page.addInitScript(() => {
    const toBase64Url = (bytes: Uint8Array): string => {
      let binary = "";
      for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    };

    const toUint8 = (buf: BufferSource): Uint8Array => {
      if (buf instanceof ArrayBuffer) return new Uint8Array(buf);
      if (ArrayBuffer.isView(buf)) {
        return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      }
      return new Uint8Array(0);
    };

    const storedIds: Uint8Array[] = [];
    let counter = 0;

    const virtualCredentials = {
      create: async (options?: CredentialCreationOptions) => {
        const rawId = new Uint8Array(16);
        rawId[0] = 0x53;
        rawId[1] = ++counter;
        for (let i = 2; i < 16; i++) {
          rawId[i] = (i * 17 + counter) & 0xff;
        }
        storedIds.push(rawId);

        const challengeBuf = options?.publicKey?.challenge
          ? toUint8(options.publicKey.challenge)
          : new Uint8Array(32);
        const clientData = new TextEncoder().encode(
          JSON.stringify({
            type: "webauthn.create",
            challenge: toBase64Url(challengeBuf),
            origin: window.location.origin,
          }),
        );
        const publicKeyBytes = new Uint8Array(65).fill(0x04);
        const attestationObject = new Uint8Array(64).fill(0x01);

        return {
          id: toBase64Url(rawId),
          rawId: rawId.slice().buffer,
          type: "public-key",
          authenticatorAttachment: "platform",
          response: {
            clientDataJSON: clientData.buffer,
            attestationObject: attestationObject.buffer,
            getPublicKey: () => publicKeyBytes.slice().buffer,
            getTransports: () => ["internal"],
          },
          getClientExtensionResults: () => ({}),
        } as unknown as PublicKeyCredential;
      },
      get: async (options?: CredentialRequestOptions) => {
        const allow = options?.publicKey?.allowCredentials;
        let rawId: Uint8Array;
        if (allow && allow.length > 0 && allow[0]?.id) {
          rawId = toUint8(allow[0].id).slice();
        } else if (storedIds.length > 0) {
          rawId = storedIds[storedIds.length - 1].slice();
        } else {
          rawId = new Uint8Array(16).fill(0x53);
        }

        const challengeBuf = options?.publicKey?.challenge
          ? toUint8(options.publicKey.challenge)
          : new Uint8Array(32);
        const clientData = new TextEncoder().encode(
          JSON.stringify({
            type: "webauthn.get",
            challenge: toBase64Url(challengeBuf),
            origin: window.location.origin,
          }),
        );
        const authData = new Uint8Array(37).fill(0x05);
        const signature = new Uint8Array(64).fill(0x09);

        return {
          id: toBase64Url(rawId),
          rawId: rawId.slice().buffer,
          type: "public-key",
          authenticatorAttachment: "platform",
          response: {
            clientDataJSON: clientData.buffer,
            authenticatorData: authData.buffer,
            signature: signature.buffer,
            userHandle: null,
          },
          getClientExtensionResults: () => ({}),
        } as unknown as PublicKeyCredential;
      },
    };

    if (typeof (window as unknown as { PublicKeyCredential?: unknown }).PublicKeyCredential === "undefined") {
      Object.defineProperty(window, "PublicKeyCredential", {
        configurable: true,
        writable: true,
        value: class PublicKeyCredential {},
      });
    }

    try {
      Object.defineProperty(navigator, "credentials", {
        configurable: true,
        value: virtualCredentials,
      });
    } catch {
      if (navigator.credentials) {
        Object.defineProperty(navigator.credentials, "create", {
          configurable: true,
          value: virtualCredentials.create,
        });
        Object.defineProperty(navigator.credentials, "get", {
          configurable: true,
          value: virtualCredentials.get,
        });
      }
    }
  });
}

/** Stub the backend so journeys never depend on a running API or the Stellar network. */
export async function mockBackend(page: Page) {
  page.on("pageerror", (err) => console.error("[BROWSER ERROR]:", err));
  page.on("console", (msg) => console.log("[BROWSER CONSOLE]:", msg.type(), msg.text()));

  const corsHeaders = {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
    "access-control-allow-headers": "Content-Type, Authorization",
  };

  await page.route(
    (url) => url.pathname === "/" || url.pathname.endsWith("/index.html"),
    async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      // In E2E tests, telegram.org is mocked by Playwright; strip integrity from the external script so SRI passes on mock response
      const modified = body.replace(
        /(<script\b[^>]*src=["']https:\/\/telegram\.org\/js\/telegram-web-app\.js["'][^>]*)integrity=["'][^"']*["']([^>]*>)/i,
        "$1$2",
      );
      await route.fulfill({
        response,
        body: modified,
      });
    },
  );

  await page.route("**/api/users", async (route) => {
    if (route.request().method() === "OPTIONS") {
      return route.fulfill({ status: 204, headers: corsHeaders });
    }
    let role = "AFFILIATE";
    let walletAddress = "GASTORMSALE7TESTNET7AFFILIATE7MERCHANT7ESCROW7XLM77777";
    try {
      const data = route.request().postDataJSON();
      if (data?.role) role = data.role;
      if (data?.walletAddress) walletAddress = data.walletAddress;
    } catch {
      // fallback
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: corsHeaders,
      body: JSON.stringify({ walletAddress, role }),
    });
  });

  await page.route("**/api/campaigns**", (route) => {
    if (route.request().method() === "OPTIONS") {
      return route.fulfill({ status: 204, headers: corsHeaders });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: corsHeaders,
      body: "[]",
    });
  });

  await page.route("**/api/conversions**", (route) => {
    if (route.request().method() === "OPTIONS") {
      return route.fulfill({ status: 204, headers: corsHeaders });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: corsHeaders,
      body: "[]",
    });
  });

  const healthyRpc = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { status: "healthy" } });

  await page.route("**/soroban*/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: corsHeaders,
      body: healthyRpc,
    }),
  );
  await page.route("**/*stellar*.org/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: corsHeaders,
      body: healthyRpc,
    }),
  );
  await page.route("**/*blockdaemon.com/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: corsHeaders,
      body: healthyRpc,
    }),
  );
  await page.route("**/*publicnode.com/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: corsHeaders,
      body: healthyRpc,
    }),
  );
  await page.route("**/telegram.org/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/javascript",
      headers: corsHeaders,
      body: "window.Telegram = { WebApp: { ready: () => {}, close: () => {}, expand: () => {}, themeParams: {} } };",
    }),
  );
  await page.route("**/*pravatar.cc/**", (route) =>
    route.fulfill({ status: 200, contentType: "image/jpeg", headers: corsHeaders, body: "" }),
  );
  await page.route("**/*coingecko.com/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: corsHeaders,
      body: JSON.stringify({
        stellar: {
          usd: 0.12,
          eur: 0.11,
          usdc: 0.12,
          last_updated_at: Math.floor(Date.now() / 1000),
        },
      }),
    }),
  );
  await page.route("**/*pyth.network/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: corsHeaders,
      body: JSON.stringify({ parsed: [{ price: { price: "12000000", expo: -8 } }] }),
    }),
  );
}

/** The sidebar renders a desktop and a mobile copy; return the one that is actually visible. */
export function visible(locator: Locator) {
  return locator.filter({ visible: true }).first();
}

export async function openExternalWalletModal(page: Page) {
  await visible(page.getByRole("button", { name: /Sign Up \/ Log In|Sign In/i })).click();
  await expect(page.getByRole("heading", { name: "Sign Up or Log In" })).toBeVisible();
  await page.getByRole("button", { name: /Use external wallet/i }).click();
  await expect(page.getByRole("heading", { name: "Connect Stellar Wallet" })).toBeVisible();
}

export async function connectWithDemoAccount(page: Page) {
  await page.goto("/");
  await page
    .getByRole("button", { name: /Try Instant Demo/i })
    .first()
    .click();
  await expect(page.getByRole("heading", { name: "Select Your Role" })).toBeVisible();
}

export async function assumeRole(page: Page, title: "Advertiser" | "Affiliate" | "Auditor") {
  if (title === "Auditor") {
    await page.getByRole("heading", { name: title, exact: true }).click();
  }
  await page.getByRole("button", { name: new RegExp(`Enter ${title}`) }).click();
}
