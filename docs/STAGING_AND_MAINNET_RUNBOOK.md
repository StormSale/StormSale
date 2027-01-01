# Staging and Mainnet Runbook

This guide is the live recovery path for StormSale after a Stellar Testnet reset, a Soroban contract upgrade, or a Mainnet launch. It is written so a new maintainer can deploy, initialize, and verify a fresh Testnet instance in under 15 minutes.

Cross-link: [Docs/PHASE5_LAUNCH_IMPLEMENTATION_GUIDE.md](../Docs/PHASE5_LAUNCH_IMPLEMENTATION_GUIDE.md)

## Prerequisites

- Stellar CLI (`stellar`) installed and on `PATH`
- A funded Testnet deployer secret (`STELLAR_DEPLOYER_SECRET`)
- Access to the Vercel project that hosts the frontend
- The current `stormsale.wasm` artifact from the contract repository

## Testnet reset recovery

Stellar Testnet resets quarterly. After a reset, Friendbot balances, deployed contracts, and Vercel contract IDs are gone.

1. Fund the deployer:
   ```bash
   stellar keys generate stormsale-deployer --network testnet --fund
   ```
2. Build the contract:
   ```bash
   stellar contract build
   ```
3. Deploy `stormsale.wasm`:
   ```bash
   stellar contract deploy \
     --wasm target/wasm32-unknown-unknown/release/stormsale.wasm \
     --source stormsale-deployer \
     --network testnet
   ```
   Record the returned `C...` contract ID.
4. Re-initialize the contract:
   ```bash
   stellar contract invoke \
     --id "$CONTRACT_ID" \
     --source stormsale-deployer \
     --network testnet \
     -- init --admin "$ADMIN_ADDRESS"
   ```
5. Seed roles for smoke tests: register one advertiser, one affiliate, and one auditor wallet through the app or the backend `/users` endpoint.
6. Update Vercel environment variables:
   - `VITE_STORMSALE_CONTRACT_ID`
   - `VITE_STELLAR_NETWORK=TESTNET`
   - `VITE_STELLAR_RPC_URL=https://soroban-testnet.stellar.org`
   - `VITE_API_URL`
7. Redeploy the frontend and run smoke tests:
   - Connect a wallet
   - Create a campaign
   - Claim a payout
   - Execute a split
   - Confirm `/api/health` if the backend is configured

## Contract upgrade checklist

1. Diff the new WASM against the currently deployed hash.
2. Simulate `upgrade` on Testnet and confirm storage compatibility.
3. Invoke the upgrade with the admin key.
4. Re-run `init` only if the new WASM requires it; otherwise keep existing state.
5. Verify `is_paused`, campaign creation, claim, and split on Testnet before promoting.
6. Repeat the same sequence on Mainnet during a scheduled window.

## Mainnet launch security checklist

- Admin keys live in hardware or a multisig; never in frontend bundles.
- `AUDITOR_PRIVATE_KEY` stays server-side.
- Confirm `VITE_STELLAR_NETWORK=PUBLIC` and Mainnet RPC URLs.
- Confirm sanctioned-address lists and auditor public keys.
- Run create campaign, claim payout, and execute split with a small amount.
- Keep the backend health indicator in the RPC status modal; on-chain flows must continue if the API is offline.
- Record contract ID, WASM hash, admin address, and deploy ledger in the release notes.
