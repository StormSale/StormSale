<div align="center">
  <img src="src/assets/logo2.png" alt="StormSale Logo" width="220" />
  <h1>StormSale ⚡</h1>
  <p><strong>The Next-Generation Trustless Affiliate Protocol on Stellar & Soroban</strong></p>

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![React](https://img.shields.io/badge/React-19.1.1-blue?logo=react)](https://react.dev/)
[![Stellar](https://img.shields.io/badge/Network-Stellar%20Testnet-black?logo=stellar)](https://stellar.org/)
[![Soroban](https://img.shields.io/badge/Smart%20Contracts-Soroban%20RPC-purple)](https://soroban.stellar.org/)
[![Vitest](https://img.shields.io/badge/Tests-Vitest%20Passed-emerald?logo=vitest)](https://vitest.dev/)
[![X / Twitter](<https://img.shields.io/badge/X%20(Twitter)-@StormSalep-000000?logo=x&logoColor=white>)](https://x.com/StormSalep)
[![Telegram](https://img.shields.io/badge/Telegram-StormSale%20Community-2CA5E0?logo=telegram&logoColor=white)](https://t.me/+BcK-BIQO0OhiZjk8)
</div>

<br />

## 📖 Executive Summary

**StormSale** is a decentralized Web3 affiliate marketing protocol built on the **Stellar Network** utilizing **Soroban Smart Contracts**. It revolutionizes collaboration between Merchants (Advertisers), Marketers (Affiliates), and Compliance Teams (Auditors) by eliminating chargeback fraud, opaque tracking links, and 30-day payment holdbacks through automated on-chain budget escrows.

By leveraging Stellar's 5-second ledger finality and negligible transaction costs, StormSale guarantees instant commission disbursements the moment a verifiable conversion occurs.

---

## 🏗️ System Architecture

```mermaid
graph TD
    A[Advertiser / Merchant] -->|1. Deploy Campaign & Deposit XLM Escrow| B(Soroban Escrow Contract)
    C[Affiliate / Marketer] -->|2. Share Verifiable Tracking Link| D(Customer Conversion)
    D -->|3. Log AES-GCM Encrypted Sale| B
    B -->|4. Automated Real-Time Commission Release| C
    B -.->|5. Grant Authorized Cryptographic Access| E[Auditor Portal]
    F[PostgreSQL NeonDB API] -.->|Metadata Indexing & Profiles| G[StormSale Web3 Frontend]
```

### Core Technology Stack

- **Frontend Framework:** React 19, TypeScript, Vite, Tailwind CSS, Framer Motion, Radix UI Primitives.
- **Web3 Engine:**
  - **Stellar SDK:** `@stellar/stellar-sdk` (v13+) for Soroban RPC simulation, fee estimation, and transaction submission.
  - **Passkeys (WebAuthn):** device biometrics unlock the account's Stellar key; no browser extension or app to install.
  - **12-word passphrase:** deterministic recovery of the same account on any device.
- **Smart Contracts:** Soroban Rust (`#![no_std]`), persistent storage escrows with TTL auto-bump strategy.
- **Backend & Database:** Node.js / Express, Prisma ORM, Serverless PostgreSQL (Neon).
- **Security & Standards:** NIST SP 800-53 (AC-3), AES-256-GCM client-side encryption, ECDH key encapsulation.

---

## 🔐 Sign-In Model

StormSale has no external-wallet step. Every account is a Stellar keypair created and held on the user's device:

| Method           | How it works                                                          | Use it for                                  |
| :--------------- | :-------------------------------------------------------------------- | :------------------------------------------ |
| **Passkey**      | Face ID / Touch ID / Windows Hello unlocks the on-device account key. | Everyday sign-in and signing.               |
| **Passphrase**   | 12-word recovery phrase that derives the same account key.            | Recovering the account on a new device.     |
| **Demo Account** | 1-tap sandbox pre-funded with **10,000 testnet XLM**.                 | Instant evaluation, no sign-up.             |
| **Watch Mode**   | Enter any Stellar public key (`G...`) read-only.                      | Viewing metrics and campaigns without keys. |

Browser wallets (Freighter, Albedo, xBull), Ledger and WalletConnect are not supported. The backend signs users in with the same passkey (WebAuthn), bound to the account by a SEP-53 ownership proof.

## 💳 Funds: Card Top-Ups, Bank Ramps and Swaps

The **Funds** page (user menu → _Funds_, or `/?view=funds`) moves money in and out of the on-device account:

| Tab          | How it works                                                                                                                                                                                                                                           |
| :----------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Add**      | **Card:** a Polar checkout; after Polar's `order.paid` webhook the backend treasury sends USDC or XLM to the account (memo = order id, never sent twice). **Bank:** SEP-24 deposit with a Stellar anchor (SEP-10 sign-in, optional SEP-38 firm quote). |
| **Cash out** | SEP-24 withdrawal: the anchor's own page collects bank details, then the account pays the anchor with the memo it asks for.                                                                                                                            |
| **Swap**     | Live path payment on the Stellar DEX (strict-send to yourself) with a slippage limit, re-quoted every 30 s.                                                                                                                                            |
| **History**  | Card top-ups and ramps recorded by the backend. Anchors report status changes to a per-ramp callback URL.                                                                                                                                              |

- Anchors are an allowlist: `VITE_ANCHOR_DOMAINS` (testnet default `testanchor.stellar.org`). Every anchor host must also be added to `connect-src` in `src/config/csp.ts`, `vercel.json` and `nginx.conf`.
- Card top-ups need the backend's `POLAR_*` and `TREASURY_SECRET` settings (see the backend README). Admins see payments, retries and ramps under **Admin → Payments**.
- Demo and watch-mode sessions can't sign, so they only see the explanations.

### Prerequisites

- **Node.js:** v18.0.0 or higher (v20+ recommended)
- **npm:** v10.0.0 or higher
- **Browser with passkey support** (any current Chrome, Safari, Edge or Firefox). No wallet extension is needed.

### 1. Clone & Install

```bash
git clone https://github.com/StormSale/StormSale.git
cd StormSale
npm install
```

### 2. Configure Environment

Create a `.env` file in the project root:

```env
VITE_STELLAR_NETWORK=TESTNET
VITE_HORIZON_URL=https://horizon-testnet.stellar.org
VITE_SOROBAN_RPC_URL=https://soroban-testnet.stellar.org
VITE_NETWORK_PASSPHRASE="Test SDF Network ; September 2015"
VITE_CONTRACT_ADDRESS=CA7QW5KXGPTR4N2K9J2L77XLMESCROW9999STORMTESTNET1
```

### 3. Start Local Development

```bash
npm run dev
```

Visit `http://localhost:5173` to launch the application.

### Website Tracking Tag

Add the asynchronous script to any page. The SDK stores a `?ref={wallet}` value in a 30-day,
first-party cookie shared by the site's subdomains. When an order completes, call the global API:

```html
<script>
  // Create the readiness promise before the async SDK script can load, so the
  // SDK's inline onload/onerror handlers always have a promise to settle.
  window.stormSaleReady = new Promise((resolve, reject) => {
    window.stormSaleResolve = resolve;
    window.stormSaleReject = reject;
  });
</script>
<script
  async
  id="stormsale-sdk"
  src="https://stormsale.io/stormsale.js"
  data-endpoint="https://your-site.example/api/conversions"
  onload="window.stormSaleResolve(window.stormsale)"
  onerror="window.stormSaleReject(new Error('StormSale SDK failed to load'))"
></script>
<script>
  async function onOrderComplete(order) {
    const stormsale = await window.stormSaleReady;
    await stormsale.trackConversion({ orderId: order.id, amount: order.total });
  }
</script>
```

The endpoint is optional. Without it, the SDK emits a `stormsale:conversion` event on `document`
with `{ orderId, amount, referral }` in `event.detail`, so the host site can forward the conversion
to its own backend. Configured endpoints receive that same JSON via `POST` and must allow cross-origin
requests when hosted on another domain.

### 4. Running with Docker

```bash
# Build the production container
docker build -t stormsale-frontend .

# Run the container
docker run -p 5173:5173 stormsale-frontend
```

---

## 🧪 Testing & Validation

StormSale maintains high software reliability with automated unit testing and type verification:

```bash
# Run Vitest test suite
npm test -- --run

# Run TypeScript typecheck & production bundle
npm run build

# Run code formatting & linting
npm run lint
npm run format
```

## 🔌 No-Code Webhook Integrations

The Webhook Manager supports browser-based event delivery to Zapier and
Make.com custom webhook triggers. See the
[Zapier and Make.com setup guide](docs/integrations/zapier-make.md) for
configuration steps, sample payloads, retry behavior, and current limitations.

---

## 📁 Repository Directory Structure

```
StormSale/
├── .github/                 # GitHub templates, workflows, & community standards
│   ├── ISSUE_TEMPLATE/      # Bug reports, feature proposals, and config requests
│   └── PULL_REQUEST_TEMPLATE.md
├── public/                  # Static assets (favicons, logos)
├── src/
│   ├── assets/              # Branding graphics and vector illustrations
│   ├── components/          # Modular component library
│   │   ├── advertiser/      # Campaign creation, sale logging, grant access forms
│   │   ├── affiliate/       # Campaigns list, link generators, commission claims
│   │   ├── auditor/         # Verify access console, audit history, compliance
│   │   ├── shared/          # Header, Sidebar, ConnectWalletModal, ThemeToggle
│   │   └── ui/              # Radix UI & Tailwind component primitives
│   ├── config/              # Stellar network and Soroban RPC configurations
│   ├── context/             # Web3Context (Soroban invocations & wallet state)
│   ├── lib/                 # Stellar SDK engine, passkey/passphrase signers, crypto utilities
│   ├── pages/               # Landing, Dashboard, Advertiser, Affiliate, Auditor
│   └── utils/               # API clients, network health checks, helper functions
├── CONTRIBUTING.md          # Contribution guidelines
├── CODE_OF_CONDUCT.md       # Contributor Covenant code of conduct
├── SECURITY.md              # Vulnerability reporting protocol
└── LICENSE                  # MIT License
```

---

## 🌐 Official Channels & Community

Stay connected with our official channels and join our community:

- **CEO Profile:** [https://x.com/AJDEV01](https://x.com/AJDEV01) (`@AJDEV01`)
- **Official X / Twitter:** [https://x.com/StormSalep](https://x.com/StormSalep) (`@StormSalep`)
- **Telegram Community:** [https://t.me/+BcK-BIQO0OhiZjk8](https://t.me/+BcK-BIQO0OhiZjk8)

---

## 👥 Leadership & Core Maintainers

|                                         Avatar                                         |                                     Name / Role                                     |                      GitHub                      |                              Contact / Social                              |
| :------------------------------------------------------------------------------------: | :---------------------------------------------------------------------------------: | :----------------------------------------------: | :------------------------------------------------------------------------: |
| <img src="https://github.com/AbuJulaybeeb.png" width="80" style="border-radius:50%" /> | **Jibril Raji Qasim (AJDEV)**<br/>_CEO, Lead Full-Stack & Smart Contract Developer_ | [@AbuJulaybeeb](https://github.com/AbuJulaybeeb) | [X (CEO)](https://x.com/AJDEV01) • [Telegram](https://t.me/AJDEV_Official) |

---

## 🤝 Contributing

We welcome community contributions! Please review [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md) before submitting pull requests.

> 🚨 **IMPORTANT**: All Pull Requests **must target the `dev` branch** (`origin/dev`). The `main` branch is strictly reserved for stable production releases. PRs targeting `main` will be closed with a request to re-target `dev`.

---

## 📄 License

This project is open-source software licensed under the **[MIT License](LICENSE)**.
