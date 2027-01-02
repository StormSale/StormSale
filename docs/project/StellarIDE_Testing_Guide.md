# Stellar IDE (Soroban Lab) Testing Guideline

Since the StormSale contract has been successfully compiled to WebAssembly (`stormsale.wasm`), the easiest and most visual way to test the logic is using the official Stellar Laboratory.

## Step 1: Preparation

1. **Locate your compiled contract:**
   Your compiled file is located in your project at:
   `target/wasm32-unknown-unknown/release/stormsale.wasm`
2. **Install Freighter Wallet:**
   Install the [Freighter browser extension](https://www.freighter.app/) and create an account.
3. **Switch to Testnet:**
   In Freighter, click the settings gear (⚙️) -> Preferences -> Network -> Select **Testnet**.
4. **Fund your Wallet:**
   Go to the [Stellar Testnet Faucet](https://laboratory.stellar.org/#account-creator?network=test) and fund your Freighter wallet address so you have XLM to pay for gas fees.

## Step 2: Uploading the Contract

1. Go to the [Stellar Laboratory](https://laboratory.stellar.org/).
2. In the top right corner, ensure the network is set to **Testnet**.
3. Navigate to the **"Deploy Contract"** or **"Soroban RPC"** section (depending on UI updates, look for Smart Contract deployment).
4. Upload your `stormsale.wasm` file.
5. Sign the transaction using your Freighter wallet.
6. **Save the Contract ID:** Once the transaction completes, the network will return a unique Contract ID (a long string starting with `C...`). Save this!

## Step 3: Setting up a Mock Token (for Escrow)

Because the contract requires a token (like USDC) to escrow budgets, you need a test token.

1. In Stellar Lab, use the **"Create Asset"** transaction to mint a mock token (e.g., `MOCK_USDC`).
2. Alternatively, use the built-in Soroban Native Asset (XLM) contract ID for testing.

## Step 4: Interacting with the Contract

Navigate to the **"Interact with Contract"** tab in Stellar Lab and enter your Contract ID. You will now manually simulate the lifecycle of the affiliate system:

### 1. Initialize the Contract

- **Function:** `init`
- **Arguments:**
  - `admin`: Your Freighter wallet address (public key).
  - `token_address`: The Contract ID of the token you are using for escrow.
- **Action:** Sign and execute.

### 2. Grant Roles

- **Function:** `grant_role`
- **Arguments:**
  - `admin`: Your admin wallet address.
  - `user`: A secondary wallet address (e.g., open a second Freighter account for testing).
  - `role_type`: Enum integer (0 for Advertiser, 1 for Affiliate, 2 for Auditor).
- **Action:** Sign with the Admin wallet. Do this twice (once to create an Advertiser, once to create an Affiliate).

### 3. Create a Campaign (Advertiser)

- **Function:** `create_campaign`
- **Arguments:**
  - `advertiser`: The Advertiser's wallet address.
  - `campaign_id`: `1`
  - `budget`: `1000000000` (100 tokens, assuming 7 decimals).
  - `commission_rate`: `50000000` (5 tokens per sale).
- **Action:** Sign with the Advertiser wallet. _Note: The advertiser wallet must have approved the contract to spend its tokens via the token contract first._

### 4. Log a Sale (Advertiser/System)

- **Function:** `log_sale`
- **Arguments:**
  - `caller`: The Advertiser's wallet.
  - `sale_id`: `1`
  - `campaign_id`: `1`
  - `affiliate`: The Affiliate's wallet address.
  - `encrypted_data`: Enter any placeholder string (e.g., `"encrypted_buyer_data"`).
- **Action:** Sign and execute.

### 5. Claim Commission (Affiliate)

- **Function:** `claim_commission`
- **Arguments:**
  - `affiliate`: The Affiliate's wallet address.
  - `sale_id`: `1`
- **Action:** Sign with the Affiliate wallet.
- **Verification:** Check the Affiliate's wallet balance in Freighter. It should have increased by the `commission_rate`, and the Campaign's remaining budget in the contract should have decreased!
