# StormSale — Phase 5 Staging Launch & Implementation Guide

This guide documents every step required to deploy, configure, verify, and hand off the core **Campaign Escrow → Referral Sale → Audited Commission Payout** loop on **Stellar Testnet**.

---

## Prerequisites

- **Stellar CLI** installed and configured for `testnet` (`stellar network ls`)
- **Admin Stellar Testnet Account** funded with XLM (`stellar keys fund <ADMIN> --network testnet`)
- **Frontend repo:** `StormSale` (`main` branch, including commits `f5b500a`, `7009e80`, `1b7bd88`, `503f75a`, `5418e7f`, `c80b07f`)
- **Contract repo:** `Storm-Contract` (`contracts/stormsale`, 10/10 `cargo test` passing)
- **Backend repo:** `StormSale-backend` (Express/Postgres indexer & user registry)

---

## Step 1 — Build, Deploy, and Initialize the Soroban Testnet Contract

1. **Build the WASM artifact:**

   ```bash
   cd /home/abujulaybeeb/Documents/Storm/Storm-Contract
   cargo test
   stellar contract build
   ```

2. **Deploy to Stellar Testnet:**

   ```bash
   stellar contract deploy \
     --wasm target/wasm32-unknown-unknown/release/stormsale.wasm \
     --source <ADMIN_IDENTITY> \
     --network testnet
   ```

   Save the returned Contract ID (`C...`) as `SOROBAN_CONTRACT_ID`.

3. **Initialize the contract** with the Admin public key and the Stellar Testnet native XLM SAC token contract address:

   ```bash
   stellar contract invoke \
     --id <SOROBAN_CONTRACT_ID> \
     --source <ADMIN_IDENTITY> \
     --network testnet \
     -- init \
     --admin <ADMIN_PUBLIC_KEY> \
     --token <TESTNET_XLM_SAC_ADDRESS>
   ```

4. **Seed required on-chain roles** (the contract enforces `RoleType::Advertiser` on `create_campaign` and `RoleType::Auditor` on `audit_sale`):
   ```bash
   # Grant Advertiser role to your test Advertiser account
   stellar contract invoke \
     --id <SOROBAN_CONTRACT_ID> \
     --source <ADMIN_IDENTITY> \
     --network testnet \
     -- grant_role \
     --admin <ADMIN_PUBLIC_KEY> \
     --target <ADVERTISER_PUBLIC_KEY> \
     --role Advertiser

   # Grant Auditor role to your test Auditor account
   stellar contract invoke \
     --id <SOROBAN_CONTRACT_ID> \
     --source <ADMIN_IDENTITY> \
     --network testnet \
     -- grant_role \
     --admin <ADMIN_PUBLIC_KEY> \
     --target <AUDITOR_PUBLIC_KEY> \
     --role Auditor
   ```

> **ABI Reference (verified against `contracts/stormsale/src/lib.rs`):**
>
> - `create_campaign(advertiser: Address, commission_rate: u32, clearing_period: u32, budget: i128) -> Result<u32, Error>`
> - `log_sale(advertiser: Address, campaign_id: u32, affiliate: Address, amount: i128) -> Result<(), Error>`
> - `audit_sale(auditor: Address, campaign_id: u32, affiliate: Address) -> Result<(), Error>`
> - `claim_payout(affiliate: Address, campaign_id: u32) -> Result<(), Error>`

---

## Step 2 — Configure Staging Environment Variables & CSP

### Frontend (`StormSale` — Vercel / Staging)

Set the following environment variables in Vercel Project Settings:

| Variable                   | Value                                   |
| :------------------------- | :-------------------------------------- |
| `VITE_STELLAR_NETWORK`     | `TESTNET`                               |
| `VITE_SOROBAN_CONTRACT_ID` | `<SOROBAN_CONTRACT_ID>`                 |
| `VITE_API_URL`             | `https://<your-staging-backend-domain>` |

### Content Security Policy (`StormSale/vercel.json` & `index.html`)

Verify `connect-src` allows:

- `https://<your-staging-backend-domain>` (replaces `http://localhost:3001`, which triggers CSP blocks in production builds)
- `https://soroban-testnet.stellar.org`
- `https://horizon-testnet.stellar.org`
- `https://friendbot.stellar.org`

### Backend (`StormSale-backend`)

Configure and deploy with:

- `CORS_ORIGIN=https://<your-staging-frontend-domain>`
- `SOROBAN_CONTRACT_ID=<SOROBAN_CONTRACT_ID>`
- `STELLAR_NETWORK=TESTNET`
- Database connection string (`DATABASE_URL`)

---

## Step 3 — Push & Sync `main` and `dev`, Verify Deployment

```bash
cd /home/abujulaybeeb/Documents/Storm/StormSale
git push origin main
git checkout dev && git rebase origin/main && git push origin dev && git checkout main
```

After pushing:

1. Confirm the Vercel build succeeds with zero TypeScript or bundler errors.
2. Open the staging URL in Chrome DevTools → **Console** and confirm there are **0 CSP violations** and **0 uncaught errors**.

---

## Step 4 — Internal End-to-End Smoke Test (Pre-Handoff Dry Run)

Use 3 separate browser profiles (or Passkey accounts) representing **Advertiser**, **Auditor**, and **Affiliate**:

1. **Phase 1 — Passkey Sign-In & Friendbot Auto-Funding**
   - Click **Sign Up / Log In → Continue with Passkey**.
   - Verify you land on the clean Role Selection page (Storm crest visible, Light/Dark mode toggles cleanly).
   - Confirm the new Testnet account receives XLM automatically via Friendbot.

2. **Phase 2 — Advertiser Creates & Funds Campaign**
   - Enter the **Advertiser** workspace → **Create Campaign**.
   - Set **Commission Rate = `10%`**, **Clearing Period = `0` seconds** (for instant test payouts), **Budget = `500 XLM`**.
   - Confirm `create_campaign` settles on Stellar Testnet and locks escrow.

3. **Phase 3 — Affiliate Grabs Link & Records Test Sale**
   - Enter the **Affiliate** workspace, copy the campaign referral link (`?brand=...&c=<id>&ref=<affiliate>`), and open it.
   - Trigger a **100 XLM** test sale (`log_sale` authorized by Advertiser).
   - Confirm the sale transaction hash is displayed.

4. **Phase 4 — Auditor Approves & Affiliate Claims Payout**
   - As **Auditor**, approve the sale (`audit_sale`).
   - As **Affiliate → Claim Payouts**, click **Claim Single**.
   - Confirm:
     - `claim_payout` succeeds on Stellar Testnet.
     - Clicking **View Tx** opens Stellar Expert (`https://stellar.expert/explorer/testnet/tx/<txHash>`) showing the token transfer from escrow to the affiliate.
     - Affiliate's XLM balance updates automatically without reloading the page.
     - Attempting a second claim displays the decoded contract error (`This sale's commission has already been claimed.`).

---

## Step 5 — Tester Handoff Pack

Share the following with early testers:

1. **Staging URL** + clear banner/note that this is **Stellar Testnet (no real funds)**.
2. **Role Setup Note:** Testers share their Passkey `G...` address (visible in the User Menu) if they want to test as an **Advertiser** or **Auditor**; **Affiliate** claims work immediately once a sale is logged and audited.
3. **4-Step Test Script:** Sign in with Passkey → Pick Role → Run the Campaign/Sale/Claim flow → Click **View Tx**.
4. **Feedback Prompt:** Collect (a) where they hesitated or hit an error, (b) any unclear UI wording, and (c) their Stellar Expert tx hash.
