# StormSale: Comprehensive Project Blueprint

## 1. Project Goal, Target, and Aim

**The Problem:** The $18.5 billion+ affiliate industry is a "Black Box" plagued by opacity, massive ad fraud ($71B estimated in 2025), and constant disputes between merchants and promoters.

**Our Goal:** To become the "Stripe for Trust" in the affiliate marketing industry. We are building a verifiable data integrity ledger and smart contract system that eliminates fraud, enforces automatic payouts, and removes the need for centralized intermediaries.

**Our Target Audience:**

1. **Advertisers (Merchants):** E-commerce brands, SaaS companies, and digital merchants who want zero payment disputes and guaranteed ROI.
2. **Affiliates (Promoters):** Marketers who want cryptographic proof of their performance and instant, zero-risk liquidity.
3. **The Industry (Enterprise/Networks):** Existing affiliate networks (ShareASale, CJ Affiliate, etc.) that can use our system as a SaaS API (Data Integrity Provider).

**Our Aim:** To completely transition the affiliate marketing ecosystem from relying on human trust and opaque databases to a "Crystal Box" model enforced by cryptographic mathematics and zero-trust architecture.

---

## 2. The Technology Shift: Stellar & Soroban

_Note: Earlier blueprints referenced BlockDAG and Solidity. To achieve the sub-second finality, enterprise-grade scalability, and ultra-low transaction fees required for high-volume click/conversion tracking, the platform has officially adopted the **Stellar Network** and its **Soroban** smart contract environment (written in Rust)._

### 2.1. Why Stellar / Soroban?

- **Parallel Processing & Speed:** Stellar processes thousands of transactions concurrently with near-instant finality, easily handling millions of high-volume clicks and sales.
- **Low Cost:** Transaction fees on Stellar are fractions of a cent, making micro-commissions economically viable (unlike Ethereum/Solidity).
- **NIST/ISO Alignment:** Built on strict, mathematically proven consensus (Federated Byzantine Agreement) that satisfies enterprise security frameworks.

---

## 3. Smart Contract Mechanics & How It Works

The entire financial engine of StormSale is powered by our custom Soroban Smart Contract (`stormsale.wasm`). The contract utilizes a **Campaign Budget Escrow** model.

### 3.1. The Actor Roles

1. **Admin:** The StormSale platform owner who deploys the contract and manages global state/fees.
2. **Advertiser:** Creates campaigns and deposits funds into the escrow.
3. **Affiliate:** Drives traffic, records sales, and claims commissions from the escrow.

### 3.2. How the Contract Works (Step-by-Step)

1. **Initialization (`init`):** The Admin deploys the contract, setting the token used for payouts (e.g., USDC) and assigning the Admin role.
2. **Role Assignment (`grant_role`):** The Admin explicitly grants Advertiser or Affiliate roles to specific wallet addresses.
3. **Campaign Creation & Escrow (`create_campaign`):**
   - An Advertiser defines a campaign with a specific budget and a commission rate per sale.
   - **CRUCIAL STEP:** The Advertiser deposits the _entire campaign budget upfront_ into the Smart Contract's escrow. This guarantees to the affiliates that the funds actually exist and cannot be rugged.
4. **Logging Sales (`log_sale`):** When a conversion happens, the encrypted sale data is logged to the ledger.
5. **Commission Claiming (`claim_commission`):**
   - The Affiliate triggers the claim.
   - The contract automatically verifies the sale, deducts the commission from the Advertiser's escrowed budget, and transfers the funds instantly to the Affiliate's wallet.
   - _No manual approvals, no Net-30 payment delays, no disputes._

---

## 4. The Revenue Model (The Profit Engine)

The platform generates revenue automatically via smart contract execution, ensuring zero collection overhead.

1. **Primary Revenue (Platform Take Rate):**
   - StormSale charges a transparent fee (e.g., 2% to 5%) on the total commission value of every successful payout.
   - This is hardcoded into the payout logic. When an affiliate claims $100, the contract automatically routes $95 to the Affiliate and $5 to the StormSale Treasury Wallet.
2. **Secondary Revenue (Enterprise Services):**
   - Custom Smart Contract deployment fees for bespoke incentive logic (e.g., dynamic tiers, token vesting).
   - Premium API subscriptions for existing affiliate networks to plug into the StormSale verification ledger.
