# Project documents

Planning, integration and deployment documents for the StormSale ecosystem
(frontend, [backend](https://github.com/StormSale/StormSale-backend) and
[Soroban contract](https://github.com/StormSale/Storm-Contract)).

| Document                                                                       | What it covers                                                                                                      |
| :----------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------ |
| [CONTRACT_FIX_AND_INTEGRATION_GUIDE.md](CONTRACT_FIX_AND_INTEGRATION_GUIDE.md) | Contract fixes, frontend/backend integration and deployment (§4)                                                    |
| [PHASE5_LAUNCH_IMPLEMENTATION_GUIDE.md](PHASE5_LAUNCH_IMPLEMENTATION_GUIDE.md) | Testnet staging launch and end-to-end smoke test                                                                    |
| [StellarIDE_Testing_Guide.md](StellarIDE_Testing_Guide.md)                     | Testing the contract in Stellar Laboratory                                                                          |
| [Storm_Docker_and_Neon_Guide.md](Storm_Docker_and_Neon_Guide.md)               | Docker and Neon Postgres setup                                                                                      |
| [docker-compose.yml](docker-compose.yml)                                       | Compose file for the three-repo workspace (run from the folder that contains `StormSale/` and `StormSale-backend/`) |
| [Updated_StormSale_Blueprint.md](Updated_StormSale_Blueprint.md)               | Product blueprint on Stellar/Soroban                                                                                |
| [STELLAR_COMMUNITY_FUND.md](STELLAR_COMMUNITY_FUND.md)                         | Stellar Community Fund submission                                                                                   |
| [StormSale.pdf](StormSale.pdf), [Storm-Sale.pdf](Storm-Sale.pdf)               | Original blueprint and pitch deck (written for BlockDAG, before the move to Stellar)                                |

StormSale signs users in with passkeys and a recovery passphrase only. Older
documents that mention browser wallets such as Freighter predate that change.
