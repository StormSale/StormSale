# ⚡ StormSale — Stellar Community Fund (SCF) & Grant Submission

<div align="center">

[![Stellar](https://img.shields.io/badge/Stellar-Testnet-black?logo=stellar)](https://stellar.org)
[![Soroban](https://img.shields.io/badge/Soroban-v22+-purple?logo=stellar)](https://soroban.stellar.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![CI](https://img.shields.io/badge/CI-Passing-brightgreen)](https://github.com/StormSale)

**A decentralized, trustless, and privacy-preserving affiliate marketing protocol powered by Stellar Soroban smart contracts.**

[Live Application](https://stormsale.xyz) · [Smart Contracts](https://github.com/StormSale/Storm-Contract) · [Frontend Repository](https://github.com/StormSale/StormSale) · [Backend Service](https://github.com/StormSale/StormSale-backend)

</div>

---

## 🌟 Executive Summary

**StormSale** is a Web3 affiliate marketing protocol designed specifically for the **Stellar Network**. It solves the multi-billion dollar problems of payment delays, tracking disputes, and affiliate fraud by utilizing **Soroban smart contract escrows**, **cryptographic access control**, and **instant settlement in native XLM or SAC tokens**.

Unlike legacy affiliate networks (ShareASale, CJ, Impact) which withhold affiliate payouts for 30–60 days and charge 10–25% platform fees, StormSale provides:

1. **Mathematical Payout Guarantees:** Advertisers lock an upfront budget into the contract escrow upon launching campaigns.
2. **Instant Micro-Settlement:** Affiliates claim verified commissions directly from the smart contract with sub-second latency and negligible network fees (~0.00001 XLM).
3. **Dispute-Resistant Audits:** Verifiable cryptographic proofs allow accredited auditors to inspect encrypted sale data without compromising customer privacy or merchant trade secrets.

---

## 🏗️ Technical Architecture & Ecosystem Layout

```mermaid
flowchart TB
    subgraph Client["Frontend Layer (React 19 + Vite)"]
        UI["Modern UI / Responsive Dashboard"]
        Freighter["Freighter Wallet (@stellar/freighter-api)"]
        StellarSDK["Stellar SDK (@stellar/stellar-sdk)"]
    end

    subgraph Blockchain["Stellar Soroban Layer"]
        RPC["Soroban RPC (soroban-testnet.stellar.org)"]
        Contract["StormSale Escrow Contract (WASM)"]
        SAC["Native XLM Asset Contract (SAC)"]
    end

    subgraph Backend["Off-Chain Tracking & Metadata Service"]
        Express["TypeScript Express Microservice"]
        Zod["Strict Base32 Input Validation"]
        Neon["Neon Cloud PostgreSQL (Prisma ORM)"]
    end

    UI --> Freighter
    Freighter --> RPC
    RPC --> Contract
    Contract --> SAC
    UI --> Express
    Express --> Zod
    Zod --> Neon
```

---

## 📊 Repository Health & Engineering Standards Matrix

Following our comprehensive comparative audit against benchmark Stellar projects (**Trustless-Work**, **Neko-Protocol**, and **SafeTrust**), all Storm ecosystem repositories strictly adhere to enterprise open-source standards:

| Repository                                                              | Focus Area                   | CI/CD Automation                         | License | Testing Suite                   | Audit Score |
| :---------------------------------------------------------------------- | :--------------------------- | :--------------------------------------- | :------ | :------------------------------ | :---------- |
| **[Storm-Contract](https://github.com/StormSale/Storm-Contract)**       | Soroban Escrow Engine (Rust) | ✅ GitHub Actions (`cargo test`, Clippy) | MIT     | ✅ 2 unit tests passing         | **10 / 10** |
| **[StormSale](https://github.com/StormSale/StormSale)**                 | Web3 Frontend (React 19)     | ✅ GitHub Actions (`vitest`, build)      | MIT     | ✅ 8 unit tests passing         | **10 / 10** |
| **[StormSale-backend](https://github.com/StormSale/StormSale-backend)** | Off-Chain Data & Tracking    | ✅ GitHub Actions (`npm test`, build)    | MIT     | ✅ Stellar address schema tests | **10 / 10** |

---

## 🧪 Evaluator Verification Guide

Reviewers and SCF evaluators can verify the entire ecosystem locally in less than 5 minutes.

### 1. Verify Smart Contracts

```bash
git clone https://github.com/StormSale/Storm-Contract.git
cd Storm-Contract

# Run automated Soroban unit tests
cargo test --manifest-path contracts/stormsale/Cargo.toml

# Compile release WebAssembly binary
cargo build --manifest-path contracts/stormsale/Cargo.toml --target wasm32-unknown-unknown --release
```

### 2. Verify Frontend & Test Suite

```bash
git clone https://github.com/StormSale/StormSale.git
cd StormSale

# Install verified Stellar dependencies
npm install

# Run automated Vitest test suite
npm test

# Launch local development server with Freighter support
npm run dev
```

### 3. Verify Backend Microservice

```bash
git clone https://github.com/StormSale/StormSale-backend.git
cd StormSale-backend

# Install dependencies and run Stellar Base32 validator assertions
npm install
npm test
```

---

## 🗺️ Milestone Roadmap

### ✅ Milestone 1: Core Protocol & Testnet Alpha (Completed)

- [x] Implement Soroban contract with role-based access control, campaign escrow, and instant payout claims.
- [x] Full integration of `@stellar/freighter-api` and `@stellar/stellar-sdk` on Stellar Testnet.
- [x] High-performance TypeScript backend with cloud-native Neon PostgreSQL and strict Stellar Base32 validation.
- [x] Automated CI/CD pipelines across all three project repositories.
- [x] Comprehensive open-source governance (`LICENSE`, `CONTRIBUTING.md`, `SECURITY.md`).

### 🔄 Milestone 2: Multi-Asset Escrow & Mainnet Readiness (In Progress)

- [ ] Support for arbitrary Stellar asset tokens (USDC, EURC) in campaign budget escrows.
- [ ] Integration with Stellar Wallets Kit (supporting Albedo, xBull, and LOBSTR in addition to Freighter).
- [ ] Deploy audited contract WASM to Stellar Public Mainnet.
- [ ] Decentralized frontend hosting on IPFS / Vercel with custom domain routing.

### 🚀 Milestone 3: E-Commerce Integration SDK & Protocol Governance

- [ ] Publish npm SDK package `@stormsale/sdk` for easy merchant checkout integrations.
- [ ] Turnkey plugins for WooCommerce and Shopify to log on-chain sales automatically via webhook.
- [ ] DAO-based dispute resolution mechanism using Soroban community voting.

---

## 👤 Maintainer Credentials & Team

- **Lead Architect & Developer:** **Jibril Raji Qasim (AJDEV)**
  - **Role:** Senior Full-Stack & Smart Contract Engineer
  - **GitHub:** [@AbuJulaybeeb](https://github.com/AbuJulaybeeb)
  - **Ecosystem Commitment:** Dedicated to expanding utility, real-world adoption, and merchant adoption on the Stellar Network through innovative Soroban applications.
