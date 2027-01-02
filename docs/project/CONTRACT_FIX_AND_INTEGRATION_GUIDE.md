# StormSale: Smart Contract Fixes & Integration Guide

How to fix the Soroban contract, fix the frontend ↔ contract and frontend ↔ backend integration, and deploy all three for the Phase 5 testnet launch.

Verified against, on 2026-12-22:

| Repo                | Ref                                                                                     | State                                                          |
| ------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `Storm-Contract`    | `main` @ `1c01eae` (1 commit not pushed)                                                | 15/15 `cargo test` pass; builds for `wasm32v1-none`            |
| `StormSale`         | `feat/passkey-backend-admin-dashboard` @ `ec08001` (from `dev` @ `5f0e859`, not pushed) | `tsc` clean; 76 unit tests failing, same as `dev` (see §5)     |
| `StormSale-backend` | `refactor/backend-restructure` @ `820e90b` (not pushed)                                 | 54/54 tests pass on real Postgres; passkey sign-in + admin API |

Work in this order. Each part says what blocks the Phase 5 loop and what can wait.

1. [Contract fixes](#1-contract-fixes)
2. [Frontend ↔ contract fixes](#2-frontend--contract-fixes)
3. [Frontend ↔ backend integration](#3-frontend--backend-integration)
4. [Deployment runbook (testnet)](#4-deployment-runbook-testnet)
5. [Verification & smoke test](#5-verification--smoke-test)
6. [Admin dashboard: what the system admin can do](#6-admin-dashboard-what-the-system-admin-can-do)
7. [Corrections to PHASE5_LAUNCH_IMPLEMENTATION_GUIDE.md](#7-corrections-to-the-phase-5-guide)

---

## 1. Contract fixes

The core loop (`create_campaign → log_sale → audit_sale → claim_payout`) is correct and tested, and **no contract change is required to run Phase 5 on testnet**. The fixes below make it safe to operate and possible to upgrade. Fixes 1.1 and 1.2 are worth doing before testers arrive, because adding them later means redeploying, which gives the contract a new id and leaves old campaigns behind.

| #   | Fix                                                      | Why                                                                                                         | Priority           | ABI change            |
| --- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------ | --------------------- |
| 1.1 | `upgrade()` entrypoint                                   | No way to ship a fix without redeploying and abandoning campaigns                                           | **Before testers** | adds fn               |
| 1.2 | Constructor instead of `init`                            | Anyone can call `init` between deploy and init and become admin                                             | **Before testers** | `init` removed        |
| 1.3 | `reject_sale()`                                          | An unapproved commission is locked forever (already deducted from budget)                                   | High               | adds fn               |
| 1.4 | Keep approved commission claimable when new sales arrive | `log_sale` resets `approved_by_auditor` and `timestamp`, so an advertiser can postpone payouts indefinitely | High               | `Sale` struct changes |
| 1.5 | `campaign_count()` view                                  | Frontend can only scan campaign ids 1–10 to find claims                                                     | Medium             | adds fn               |
| 1.6 | Two-step admin transfer                                  | `transfer_admin` to a mistyped address bricks admin                                                         | Medium             | adds fns              |
| 1.7 | Document "one role per account"                          | `grant_role` overwrites: granting Auditor removes Advertiser                                                | Low                | none                  |
| 1.8 | Per-campaign token (later)                               | Contract escrows one token (set at init); the UI offers USDC/EURC                                           | Later              | `create_campaign`     |

### 1.0 Build target (do this first)

Rust here is 1.97. With Rust ≥ 1.82, `wasm32-unknown-unknown` turns on WebAssembly features (reference types) that the Soroban VM has historically rejected at upload. Build for **`wasm32v1-none`**, which I confirmed this contract builds for unchanged:

```bash
rustup target add wasm32v1-none            # already installed on this machine
cargo build --release --target wasm32v1-none -p stormsale
# artifact: target/wasm32v1-none/release/stormsale.wasm
# or, with Stellar CLI >= 22 (picks the right target itself):
stellar contract build
```

Update `scripts/deploy_testnet.sh` accordingly (both the `cargo build` line and `WASM_PATH`).

### 1.1 `upgrade()`: make the contract fixable in place

`contracts/stormsale/src/lib.rs`:

```rust
use soroban_sdk::BytesN;

/// Replace this contract's code, keeping its id and storage (Admin only).
pub fn upgrade(env: Env, admin: Address, new_wasm_hash: BytesN<32>) -> Result<(), Error> {
    admin.require_auth();
    admin::check_role(&env, &admin, RoleType::Admin)?;
    env.deployer().update_current_contract_wasm(new_wasm_hash);
    env.events().publish((symbol_short!("system"), symbol_short!("upgraded")), admin);
    Ok(())
}
```

Use:

```bash
HASH=$(stellar contract upload --wasm target/wasm32v1-none/release/stormsale.wasm --source admin --network testnet)
stellar contract invoke --id $CONTRACT_ID --source admin --network testnet -- upgrade --admin $ADMIN --new_wasm_hash $HASH
```

Rule after this lands: never reorder or rename `DataKey` variants or `#[contracttype]` struct fields in an upgrade. Only add new ones. Changing a stored struct (as fix 1.4 does) needs a migration step or a fresh deploy.

Test: `test_upgrade_requires_admin` (a non-admin gets `Unauthorized`).

### 1.2 Constructor instead of `init`

Today `deploy` and `init` are two transactions, and `init` takes any caller, so whoever calls it first becomes admin. soroban-sdk 22 supports constructors, which run atomically inside the deploy:

```rust
// lib.rs — replaces `init`
pub fn __constructor(env: Env, admin: Address, token: Address) {
    admin::init(env, admin, token).expect("constructor runs once");
}
```

Deploy with constructor arguments after `--`:

```bash
stellar contract deploy --wasm target/wasm32v1-none/release/stormsale.wasm \
  --source admin --network testnet -- --admin $ADMIN --token $XLM_SAC
```

Remove `init` from the public interface, and remove the `init` step from `deploy_testnet.sh`. In tests, register with `env.register(StormSaleContract, (admin.clone(), token.clone()))` instead of calling `init`. Error code `1 AlreadyInitialized` then becomes unreachable. Keep the variant so error numbering doesn't shift, because the frontend maps codes to messages.

### 1.3 `reject_sale()`: let auditors release a commission

`log_sale` deducts the commission from `campaign.budget` at once, so a sale the auditor never approves locks that commission forever. Add a rejection path that returns it.

`storage.rs`:

```rust
pub fn remove_sale(env: &Env, campaign_id: u32, affiliate: &Address) {
    env.storage().persistent().remove(&DataKey::Sale(campaign_id, affiliate.clone()));
}
```

`affiliate.rs`:

```rust
/// Auditor rejects an unclaimed sale; the reserved commission returns to the campaign
/// budget (or straight to the advertiser if the campaign was closed).
pub fn reject_sale(env: Env, auditor: Address, campaign_id: u32, affiliate: Address) -> Result<i128, Error> {
    require_not_paused(&env)?;
    auditor.require_auth();
    check_role(&env, &auditor, RoleType::Auditor)?;

    let sale = get_sale(&env, campaign_id, &affiliate).ok_or(Error::SaleNotFound)?;
    if sale.claimed {
        return Err(Error::SaleAlreadyClaimed);
    }
    let mut campaign = get_campaign(&env, campaign_id).ok_or(Error::CampaignNotFound)?;
    let released = sale.commission;

    // Effects before interactions
    crate::storage::remove_sale(&env, campaign_id, &affiliate);
    if campaign.active {
        campaign.budget = campaign.budget.checked_add(released).ok_or(Error::Overflow)?;
        set_campaign(&env, campaign_id, &campaign);
    } else {
        let token_addr = get_token_address(&env).ok_or(Error::NotInitialized)?;
        token::Client::new(&env, &token_addr)
            .transfer(&env.current_contract_address(), &campaign.advertiser, &released);
    }

    env.events().publish((symbol_short!("sale"), symbol_short!("rejected")), (campaign_id, affiliate, released));
    Ok(released)
}
```

Expose it in `lib.rs`. Tests: the budget is restored on an active campaign; the advertiser is paid when the campaign is closed; claimed sales can't be rejected; only an Auditor (or Admin) can reject.

### 1.4 Don't let new sales hold back approved commission

Today a sale is one aggregate per `(campaign, affiliate)`. Each `log_sale` on top of an unclaimed sale resets `approved_by_auditor = false` and `timestamp = now`. An advertiser can therefore keep an affiliate's approved commission locked by logging a tiny sale before each payout, and the auditor has to re-approve everything every time.

The smallest fix, with no new entrypoints, is to split the aggregate into an approved bucket and a pending bucket:

```rust
// storage.rs
pub struct Sale {
    pub amount: i128,               // lifetime sale volume (display)
    pub pending_commission: i128,   // logged, awaiting audit
    pub approved_commission: i128,  // audited, claimable after clearing
    pub approved_at: u64,           // when approved_commission last grew
    pub claimed: bool,              // keep for API compatibility: true when nothing is owed
    pub approved_by_auditor: bool,  // keep: true when pending_commission == 0
    pub timestamp: u64,             // last log time (display)
}
```

- `log_sale`: `pending_commission += commission`, `approved_by_auditor = false`. **Do not touch** `approved_commission` or `approved_at`.
- `audit_sale`: `approved_commission += pending_commission`, `pending_commission = 0`, `approved_at = now`, `approved_by_auditor = true`.
- `claim_payout`: requires `approved_commission > 0` and `now >= approved_at + clearing_period`. Pay `approved_commission`, set it to 0, and set `claimed = (pending_commission == 0)`. If nothing is approved, return `SaleNotAudited`.
- `reject_sale` (1.3) releases `pending_commission` only.

This changes the stored `Sale` layout, so it ships as a **fresh deploy** (fine on testnet), not as an upgrade. The frontend reads `get_sale` through a normalizer (`StormSale/src/lib/stellar.ts`, `approvedByAuditor` mapping); add `approved_commission` and `pending_commission` there.

If you'd rather move to per-sale records (`Sale(campaign_id, sale_id)`), note that the frontend's current broken `audit_sale` call already assumes that model (§2.1). Either works. Decide once and make both sides match.

### 1.5 `campaign_count()` view

```rust
pub fn campaign_count(env: Env) -> u32 {
    env.storage().instance().get(&DataKey::CampaignCount).unwrap_or(0)
}
```

The frontend's claim discovery (`StormSale/src/lib/batchClaim.ts`, `fetchAffiliateMaturedClaims`) then scans `1..=campaign_count()` instead of the hard-coded `[1..10]`. Better still, it can use the backend's campaign list (§3).

### 1.6 Two-step admin transfer

Replace `transfer_admin` with `propose_admin(current, new)` (stores `DataKey::PendingAdmin`) and `accept_admin(new)` (`new.require_auth()`, then swap). A mistyped address can then never take over admin.

### 1.7 One role per account

`grant_role` stores a single `RoleType` per address, and Admin passes every check. Testers need **separate accounts** for Advertiser, Auditor and Affiliate. Say so in the tester pack. If one wallet must hold several roles, store a bit set (`u32` flags) instead. That changes storage, so it needs a fresh deploy.

### 1.8 Later: per-campaign escrow token

`init` stores one token (XLM SAC). The frontend offers USDC/EURC escrow, which the contract can't honour. Either hide those options for Phase 5, or add `token: Address` to `Campaign` and to `create_campaign`, then use `campaign.token` in every transfer.

### Contract checklist

```bash
cd Storm-Contract
cargo fmt --all -- --check
cargo clippy --all-targets -- -D warnings
cargo test                                  # currently 15/15; add tests per fix above
cargo build --release --target wasm32v1-none -p stormsale
```

Also commit or discard the uncommitted `split.rs` change (it's only a trailing newline), and push `1c01eae`.

---

## 2. Frontend ↔ contract fixes

All in `StormSale` on `dev`. Items 2.1 and 2.2 block the Phase 5 loop in the UI; until they land, use the CLI fallbacks in §4.

### 2.1 `audit_sale`: wrong arguments, and no UI calls it (blocker)

> **Status:** argument fix done on `StormSale` branch `feat/passkey-backend-admin-dashboard`, and the Admin dashboard has a **Sale approvals** screen (Admin passes the contract's Auditor check). The auditor's own pending-sales queue (step list below) is still to build.

`src/lib/stellar.ts` `auditSaleContractCall` sends `(auditor, campaign_id: u32, sale_id: String, approved: bool)`. The contract is `audit_sale(auditor: Address, campaign_id: u32, affiliate: Address)`, so every call fails on-chain. No Auditor component calls it either.

Fix to match the current contract:

```ts
export async function auditSaleContractCall(
  auditorAddress: string,
  campaignId: number,
  affiliateAddress: string,
  walletType: WalletType = "freighter",
): Promise<{ success: boolean; txHash: string }> {
  const args: xdr.ScVal[] = [
    new Address(auditorAddress).toScVal(),
    nativeToScVal(campaignId, { type: "u32" }),
    new Address(affiliateAddress).toScVal(),
  ];
  const result = await invokeSorobanMethod(auditorAddress, "audit_sale", args, walletType);
  return { success: true, txHash: result.txHash };
}
```

Update `auditSaleOnChain` in `src/features/auth/web3/useSorobanOperations.ts` and its type in `src/features/auth/web3/types.ts` to `(campaignId, affiliateAddress)`.

Then add the Auditor's pending-sales queue (for example in `src/components/auditor/AuditorOverview.tsx`):

1. Collect `(campaign_id, affiliate)` pairs from `sale/logged` contract events. The event data is `(campaign_id, affiliate, amount, commission)`, and `src/lib/sorobanEvents.ts` already decodes these topics.
2. For each pair, call `getSaleContractQuery(campaignId, affiliate)` and keep the ones where `!approvedByAuditor && !claimed`.
3. Render rows with an **Approve** button that calls `auditSaleOnChain(campaignId, affiliate)`, then refetch. If 1.3 ships, add **Reject**.

### 2.2 `grant_role`: enum encoded as a bare symbol (blocker for UI role grants)

> **Status:** done on `feat/passkey-backend-admin-dashboard` (`encodeRoleTypeScVal` in `src/lib/stellar.ts`, covered by `src/tests/role-encoding.test.ts`).

`RoleType` is a unit enum without explicit values, so Soroban encodes `Advertiser` as `Vec[Symbol("Advertiser")]`. The Admin page sends `Symbol("Advertiser")`, which fails argument conversion.

```ts
// src/lib/stellar.ts — grantRoleContractCall
const ROLE_VARIANTS = ["Admin", "Advertiser", "Affiliate", "Auditor"] as const;
const variant = ROLE_VARIANTS.find((r) => r.toLowerCase() === role.toLowerCase());
if (!variant) throw new Error(`Unknown role: ${role}`);
const args: xdr.ScVal[] = [
  new Address(adminAddress.trim()).toScVal(),
  new Address(targetAddress.trim()).toScVal(),
  // Build the symbol with nativeToScVal: with this SDK version a raw
  // xdr.ScVal.scvSymbol("...") fails when the transaction is serialized.
  xdr.ScVal.scvVec([nativeToScVal(variant, { type: "symbol" })]),
];
```

Do the same wherever `get_role` results are parsed: they come back as `["Advertiser"]`, not as a string.

### 2.3 `execute_split`: wrong argument shape

The contract is `execute_split(payer: Address, token: Address, total_amount: i128, recipients: Vec<SplitRecipient>)`, where `SplitRecipient { recipient: Address, share_bps: u32 }`. Soroban encodes a struct as an `ScMap` with symbol keys in sorted order. `encodeExecuteSplitArgs` and the `(caller, campaignId, amount)` overload in `src/lib/stellar.ts` both send something else.

```ts
export function encodeExecuteSplitArgs(
  payer: string,
  token: string,
  totalStroops: bigint,
  recipients: { address: string; shareBps: number }[],
): xdr.ScVal[] {
  const recipientVals = recipients.map((r) =>
    xdr.ScVal.scvMap([
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol("recipient"),
        val: new Address(r.address).toScVal(),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol("share_bps"),
        val: nativeToScVal(r.shareBps, { type: "u32" }),
      }),
    ]),
  );
  return [
    new Address(payer).toScVal(),
    new Address(token).toScVal(), // e.g. native XLM SAC
    nativeToScVal(totalStroops, { type: "i128" }),
    xdr.ScVal.scvVec(recipientVals),
  ];
}
```

Shares must be greater than 0 and sum to exactly 10 000, with at most 25 recipients. Remove the campaign-based overload: the contract has no campaign-funded split.

### 2.4 Smaller mismatches

| Where                                              | Problem                                                                                                               | Fix                                                                                                                                                                                       |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/stellar.ts` `mint_milestone_badge` call   | Function doesn't exist in the contract                                                                                | Remove it, or keep badges off-chain                                                                                                                                                       |
| `src/lib/sorobanEvents.ts` `CONTRACT_EVENT_TOPICS` | `create_campaign` emits 3 topics `("camp","created","b2c"/"b2b")`, so the key is `camp:created:b2c` and never matches | Match on the first two symbols: `CONTRACT_EVENT_TOPICS[symbols.slice(0, 2).join(":")]`; add `sale:audited`, `camp:topup`, `camp:refund`, `split:executed` (and `sale:rejected` after 1.3) |
| `src/lib/stellar.ts` error map, code 16            | `dev` says "internal escrow condition"; the contract's 16 is `InvalidRoleTarget`                                      | "Invalid role target (admin cannot revoke or rotate to self)."                                                                                                                            |
| `src/lib/stellar.ts` `create_campaign` result      | Falls back to `Math.random()` as the campaign id if the result isn't a number                                         | Throw instead; a wrong id breaks every referral link                                                                                                                                      |
| `src/lib/batchClaim.ts`                            | Only scans campaign ids 1–10                                                                                          | Use `campaign_count()` (1.5) or `GET /api/campaigns`                                                                                                                                      |
| Escrow asset picker                                | USDC/EURC aren't supported by the contract                                                                            | Hide for Phase 5 (see 1.8)                                                                                                                                                                |

---

## 3. Frontend ↔ backend integration

The backend (`refactor/backend-restructure`) now matches the frontend's request shapes. Writes require a **passkey session**. The frontend side is implemented on `StormSale` branch `feat/passkey-backend-admin-dashboard`.

### 3.1 What the backend now provides for the frontend

| Frontend call (`dev`)                                                                     | Backend                                                                                                 |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `POST /api/users` (`utils/api.ts registerUser`)                                           | ✅ public; `role` is a UI preference only                                                               |
| `POST /api/campaigns` (`lib/api.ts postCampaignMetadata`)                                 | ✅ same body; **requires session**; checked on-chain via `get_campaign` (caller must be the advertiser) |
| `GET /api/campaigns/:campaignId` (on-chain id)                                            | ✅ (it used to accept only the internal UUID, so the frontend's on-chain id got a 404)                  |
| `GET /api/health` (`pingBackendHealth`)                                                   | ✅ (used to be `/health` only)                                                                          |
| `POST /api/webhooks`, `PATCH/DELETE /api/webhooks/:id`, `POST /:id/test`, `/:id/dispatch` | ✅ real signed delivery; **requires session**                                                           |
| `GET /api/conversions`, applications, disputes APIs                                       | ❌ not implemented; the UI falls back to empty lists                                                    |

### 3.2 Passkey sign-in to the backend (implemented)

The frontend signs users in with a device passkey, and their account is a Stellar keypair derived from a 12-word passphrase. The backend verifies **the same WebAuthn ceremony**, so signing in to the API adds no prompt. There are no wallet signatures or extensions.

| When                               | What happens                                                                                                                                                                         | Prompts                                  |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| New account                        | `register/options` → `navigator.credentials.create(serverOptions)` → the passphrase-derived key silently signs `ownershipMessage` (SEP-53) → `register/verify` returns a session     | 1 (the passkey the user already creates) |
| Returning user                     | `login/options` → the existing unlock prompt answers the server challenge → `login/verify` returns a session                                                                         | 1 (unchanged)                            |
| Passphrase recovery / new device   | Same as new account; the recovered key proves ownership                                                                                                                              | 1                                        |
| Passkey created before this change | `login/verify` returns `401` with `code: "PASSKEY_NOT_REGISTERED"`. The user links it once from the Admin screen (`ensureBackendSession`), using the passphrase stored on the device | 1, once                                  |
| Demo account                       | No backend session; backend features stay optional                                                                                                                                   | 0                                        |

Frontend pieces:

- `src/lib/backendSession.ts`: session storage (sessionStorage), `backendRequest`, `createAndLinkPasskey`, `startBackendPasskeyLogin` / `finishBackendPasskeyLogin`, `ensureBackendSession`.
- `src/lib/passkeySigner.ts`: `bindPasskeyToAddress(..., serverOptions)` runs a backend-issued creation ceremony and returns `registrationResponse`. `authenticateWithPasskey(challenge, { allowCredentialIds })` returns the full `assertion`.
- `src/context/Web3Context.tsx`: the passkey connect path does the above. It falls back to local-only when the backend is offline. Disconnect clears the session.
- `src/lib/api.ts`: campaign-metadata and webhook writes send `Authorization: Bearer …`.

Why the ownership signature matters: without it, anyone could link their own passkey to someone else's address and act as them on the backend.

**Passkeys are bound to a domain.** The backend's `WEBAUTHN_RP_ID` must be the frontend's domain (or a parent of it), and `WEBAUTHN_ORIGINS` must list the exact frontend origins. A passkey created on `localhost` will not work on the Vercel domain, and the reverse is also true.

### 3.3 Other frontend changes the backend needs

- ~~**Stop resetting the role on every connect.**~~ Done: `registerUser(address)` no longer sends a default `"AFFILIATE"` role.
- **`VITE_API_URL` must end in `/api`.** `utils/api.ts` builds `${API_URL}/users` directly, while `lib/api.ts` normalizes. Set `VITE_API_URL=https://<backend-host>/api`.
- **Webhook secrets.** The frontend registers with `secretHash = sha256(secret)`, and the backend signs with that hash string as the HMAC key. Receivers verify with `HMAC-SHA256(sha256hex(secret), "<t>.<rawBody>")` against `X-StormSale-Signature: t=…,v1=…`. Show this in the webhook UI.

### 3.4 Backend roadmap (not needed for Phase 5)

- **Event indexer:** poll Soroban `getEvents` for this contract (`sale/logged`, `sale/audited`, `payout/claimed`, `camp/*`), store a ledger cursor, and fill referral volume. Then `POST /api/referrals/record-sale` (admin-only today) can be retired, and webhooks can be emitted server-side.
- `GET /api/conversions`, applications and disputes endpoints, if those screens should show real data.

---

## 4. Deployment runbook (testnet)

The order matters: **contract → backend → frontend**. Each layer needs the previous one's address.

### 4.1 Contract

```bash
cd Storm-Contract
cargo install --locked stellar-cli          # not installed on this machine yet
stellar keys generate admin --network testnet --fund
stellar keys generate auditor --network testnet --fund     # CLI-held auditor (see 4.4)

cargo test
cargo build --release --target wasm32v1-none -p stormsale

XLM_SAC=$(stellar contract id asset --asset native --network testnet)   # = CDLZFC3S...CYSC
ADMIN=$(stellar keys address admin)

# Without fix 1.2 (current code): deploy, then init IMMEDIATELY
CONTRACT_ID=$(stellar contract deploy --wasm target/wasm32v1-none/release/stormsale.wasm --source admin --network testnet)
stellar contract invoke --id $CONTRACT_ID --source admin --network testnet -- init --admin $ADMIN --token $XLM_SAC
# With fix 1.2: deploy ... -- --admin $ADMIN --token $XLM_SAC   (no separate init)

stellar contract invoke --id $CONTRACT_ID --network testnet -- get_role --account $ADMIN   # expect Admin
```

Grant roles. Each tester account holds **one** role (§1.7):

```bash
stellar contract invoke --id $CONTRACT_ID --source admin --network testnet -- \
  grant_role --admin $ADMIN --target <ADVERTISER_G_ADDRESS> --role Advertiser
stellar contract invoke --id $CONTRACT_ID --source admin --network testnet -- \
  grant_role --admin $ADMIN --target $(stellar keys address auditor) --role Auditor
```

If the CLI rejects `--role Advertiser`, pass the JSON form `--role '"Advertiser"'`. Check the exact form with `stellar contract invoke --id $CONTRACT_ID --network testnet -- grant_role --help`.

Write the id into `.stellar/contract-ids/testnet.json` (it currently holds the placeholder `CAAAA…`). `deploy_testnet.sh` does this, but fix its build target first (§1.0).

### 4.2 Backend

Use any Node host plus Postgres (Neon works), or `docker compose up -d --build` on a VM behind a TLS proxy.

| Variable                              | Value                                                                                        |
| ------------------------------------- | -------------------------------------------------------------------------------------------- |
| `NODE_ENV`                            | `production`                                                                                 |
| `DATABASE_URL`                        | Postgres connection string                                                                   |
| `CORS_ORIGIN`                         | `https://<frontend-staging-domain>` (comma-separate several)                                 |
| `STORMSALE_CONTRACT_ID`               | `$CONTRACT_ID` (**not** `SOROBAN_CONTRACT_ID`)                                               |
| `STELLAR_NETWORK` / `SOROBAN_RPC_URL` | `TESTNET` / `https://soroban-testnet.stellar.org`                                            |
| `JWT_SECRET`                          | `openssl rand -hex 32`                                                                       |
| `IP_HASH_SALT`                        | `openssl rand -hex 16`                                                                       |
| `WEBAUTHN_RP_ID`                      | the frontend's domain, e.g. `stormsale.vercel.app` (**required**)                            |
| `WEBAUTHN_ORIGINS`                    | exact frontend origin(s), e.g. `https://stormsale.vercel.app` (defaults to `CORS_ORIGIN`)    |
| `ADMIN_ADDRESSES`                     | optional extra admin G-address(es). The contract's on-chain Admin is always a platform admin |
| `TRUST_PROXY`                         | `1` behind one proxy/load balancer                                                           |

The container applies migrations on start. Without Docker, run `npm ci && npm run build && npm run start:prod`. A missing required variable stops startup with a clear list. Check it with `curl https://<backend>/api/health`, which should return `{"status":"ok","database":"up","contractConfigured":true}`.

### 4.3 Frontend (Vercel)

| Variable                     | Value                                               |
| ---------------------------- | --------------------------------------------------- |
| `VITE_STELLAR_NETWORK`       | `TESTNET`                                           |
| `VITE_STORMSALE_CONTRACT_ID` | `$CONTRACT_ID` (**not** `VITE_SOROBAN_CONTRACT_ID`) |
| `VITE_API_URL`               | `https://<backend-host>/api`                        |

In `vercel.json`, add `https://<backend-host>` to `connect-src` (it isn't there today, so every backend call is CSP-blocked). There is no meta CSP in `index.html` to update.

### 4.4 Until 2.1 / 2.2 ship: CLI fallbacks

```bash
# Auditor approval (signed by the CLI-held auditor account that has the Auditor role)
stellar contract invoke --id $CONTRACT_ID --source auditor --network testnet -- \
  audit_sale --auditor $(stellar keys address auditor) --campaign_id 1 --affiliate <AFFILIATE_G>

# Inspect state
stellar contract invoke --id $CONTRACT_ID --network testnet -- get_campaign --campaign_id 1
stellar contract invoke --id $CONTRACT_ID --network testnet -- get_sale --campaign_id 1 --affiliate <AFFILIATE_G>
```

---

## 5. Verification & smoke test

Before deploying:

```bash
(cd Storm-Contract && cargo test)                         # 15/15 today
(cd StormSale-backend && npm run typecheck && npm test)   # 54/54 today
(cd StormSale && npx tsc -b && npx vitest run)            # 76 failing on dev today: fix or triage first
```

Smoke test (three browser profiles; each uses Continue with Passkey, which creates and funds a G-account):

1. **Advertiser**: grant the profile Advertiser (4.1). Create Campaign: 10 %, clearing **Instant (0s)**, 500 XLM. The contract receives 500 XLM; the backend stores metadata (`GET /api/campaigns/1` returns the name).
2. **Affiliate**: copy the link `?brand=…&c=1&ref=<affiliate G>`.
3. **Advertiser** logs the 100 XLM sale, either with Log Sale or by opening the affiliate's link **while signed in as the Advertiser**. `log_sale` must be signed by the campaign's advertiser; from the affiliate's profile it fails with error #3 (Unauthorized). Commission: 10 XLM, deducted from the budget.
4. **Auditor**: approve, in the UI once 2.1 ships, otherwise with the CLI (4.4).
5. **Affiliate**: Claim Payouts → **Claim Single**. Stellar Expert shows 10 XLM moving from contract to affiliate (**View Tx**). Claiming again shows "This sale's commission has already been claimed."

---

## 6. Admin dashboard: what the system admin can do

The dashboard (`StormSale/src/features/admin/`) offers only powers that are actually enforced. Checked against `Storm-Contract/contracts/stormsale/src/admin.rs`, `affiliate.rs` and `campaign.rs`.

**Who is an admin.** The account holding the contract's `Admin` role, or an address in the backend's `ADMIN_ADDRESSES`. The old "Assume Admin Role" button, which let anyone label themselves admin in the UI, is gone.

| Section         | Power                                                                      | Enforced by                  | Notes                                                                                                                                                                                                                   |
| --------------- | -------------------------------------------------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Emergency pause | `set_paused(true/false)`                                                   | Contract (Admin)             | One global switch. It blocks campaign creation, operators, top-ups, `log_sale`, `audit_sale`, claims and splits. `refund_escrow` stays open. The old per-subsystem "circuit breakers" were browser-only and are removed |
| Roles           | `grant_role`, `revoke_role`                                                | Contract (Admin)             | One role per account; granting replaces it. An admin can't change their own role. Granting Admin needs a typed confirmation                                                                                             |
| Sale approvals  | `audit_sale`                                                               | Contract (Auditor or Admin)  | There is no reject in the contract yet (fix 1.3)                                                                                                                                                                        |
| Ownership       | `transfer_admin`                                                           | Contract (stored admin only) | One-step and immediate. Strong warnings plus a typed confirmation. Prefer fix 1.6 (two-step)                                                                                                                            |
| Overview        | Counts, contract paused, backend RPC reachable, contract-ID mismatch check | Backend (admin)              |                                                                                                                                                                                                                         |
| Users           | Directory with workspace, campaigns, linked passkeys                       | Backend (admin)              | Workspace grants nothing                                                                                                                                                                                                |
| Fraud flags     | List; pause/unpause affiliate payouts                                      | Backend (admin)              | Advisory and off-chain. It does not block the contract                                                                                                                                                                  |
| Webhooks        | Platform-wide failed deliveries                                            | Backend (admin)              |                                                                                                                                                                                                                         |
| Audit log       | Every admin action                                                         | Backend                      | Contract actions are recorded with their transaction hash; server actions are recorded automatically. It replaces the old localStorage log                                                                              |

**Not possible for an admin**, by design of the current contract: moving or withdrawing escrow, editing or deactivating someone's campaign, rejecting a sale, or upgrading the contract (fix 1.1).

---

## 7. Corrections to the Phase 5 guide

| Guide says                                                                        | Should say                                                                                                                                       |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `cargo test` 10/10                                                                | 15/15                                                                                                                                            |
| `stellar contract build` → `target/wasm32-unknown-unknown/release/stormsale.wasm` | `target/wasm32v1-none/release/stormsale.wasm` (§1.0)                                                                                             |
| `<TESTNET_XLM_SAC_ADDRESS>`                                                       | `stellar contract id asset --asset native --network testnet`                                                                                     |
| deploy, then init as separate steps                                               | init immediately after deploy (front-run risk), or use the constructor (1.2)                                                                     |
| `VITE_SOROBAN_CONTRACT_ID`                                                        | `VITE_STORMSALE_CONTRACT_ID`                                                                                                                     |
| CSP: replace `http://localhost:3001`                                              | it isn't present; **add** the backend origin to `vercel.json` `connect-src`                                                                      |
| Backend `SOROBAN_CONTRACT_ID`, `CORS_ORIGIN`, `STELLAR_NETWORK`                   | `STORMSALE_CONTRACT_ID`, `CORS_ORIGIN`, `STELLAR_NETWORK`, plus `JWT_SECRET`, `IP_HASH_SALT`, `ADMIN_ADDRESSES` (all now enforced in production) |
| Backend is an "indexer"                                                           | Off-chain metadata API; on-chain checks via RPC reads; no indexing yet                                                                           |
| Step 3: `git rebase origin/main` onto dev and push                                | `dev` already contains `main`; promote `dev → main` by PR once tests are green                                                                   |
| Phase 3: affiliate triggers the sale                                              | The **Advertiser** logs it (Log Sale, or the referral link opened while signed in as the Advertiser)                                             |
| Phase 4: Auditor approves in the UI                                               | CLI until fix 2.1 ships                                                                                                                          |
| Role setup: share your G-address                                                  | Correct, but one role per account: use separate accounts per role                                                                                |
