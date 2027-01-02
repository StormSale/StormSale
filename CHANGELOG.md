# Changelog

# [1.16.0](https://github.com/StormSale/StormSale/compare/v1.15.0...v1.16.0) (2027-01-02)


### Bug Fixes

* **funds:** address review on the balance card and Send dialog ([075555c](https://github.com/StormSale/StormSale/commit/075555cccd1bef167f3c3b3b767dd4d715a27391))
* **funds:** scale the card plate to its container ([571e141](https://github.com/StormSale/StormSale/commit/571e1416d5be297f310340030368009adf59c411))


### Features

* **funds:** role-coloured balance card plate with Add money and Send ([8d717ed](https://github.com/StormSale/StormSale/commit/8d717eda9fae426d1314ac72544af374b60e3680))

# [1.15.0](https://github.com/StormSale/StormSale/compare/v1.14.0...v1.15.0) (2027-01-02)


### Bug Fixes

* **affiliate:** route SalesList web3 hook through mockable useWeb3 module ([#719](https://github.com/StormSale/StormSale/issues/719)) ([41ab10b](https://github.com/StormSale/StormSale/commit/41ab10b2a228872bfed0313e17a1ecb39b9937e4))
* **auth:** address PR [#829](https://github.com/StormSale/StormSale/issues/829) CodeRabbit review findings and harden multi-account switching ([16f7f74](https://github.com/StormSale/StormSale/commit/16f7f74e37c2a0e591a31ba8591f56c904ae5576))
* **auth:** address PR [#838](https://github.com/StormSale/StormSale/issues/838) review findings on Horizon states, Friendbot timeout, and focus ([af0c13f](https://github.com/StormSale/StormSale/commit/af0c13fbb1d0a2507a282fed81c30af842ea0290))
* **auth:** decouple Ledger signing prompt from bridge bundle and fix CI/review issues ([c73cbd8](https://github.com/StormSale/StormSale/commit/c73cbd862a052c8562465c944ecc02790271a6dc))
* **auth:** guard refresh races and reconcile Friendbot timeouts ([b64aca6](https://github.com/StormSale/StormSale/commit/b64aca647d984f51734851df04554ae922e45bf6))
* **auth:** import Buffer and address PR [#827](https://github.com/StormSale/StormSale/issues/827) review findings ([#646](https://github.com/StormSale/StormSale/issues/646)) ([abdea2e](https://github.com/StormSale/StormSale/commit/abdea2e4258f4b8d530b2a6a4c670944c45dc492))
* **auth:** merge upstream/dev, resolve UserMenu conflicts, and address PR [#824](https://github.com/StormSale/StormSale/issues/824) CodeRabbit reviews ([c8fd29b](https://github.com/StormSale/StormSale/commit/c8fd29ba9eb75c7927cf98a363f01cab1edf7ac1))
* **auth:** scope persisted hydration and reconcile all Friendbot failures ([0f15d1d](https://github.com/StormSale/StormSale/commit/0f15d1d2647d5fa2da9d51cef400a2c50d0e3484))
* **auth:** treat ok Horizon responses without status as active ([e48acdd](https://github.com/StormSale/StormSale/commit/e48acddf777f2cbf12c01222b4af6bd750d904ad))
* **ci:** make dev green: preview workflow, inherited unit failures, E2E specs ([1fc28e0](https://github.com/StormSale/StormSale/commit/1fc28e05a7ab9a1f6cfa55da6162da9aff27b438)), closes [#838](https://github.com/StormSale/StormSale/issues/838)
* **ci:** merge dev, resolve all CI failures, and implement CodeRabbit reviews on PR [#829](https://github.com/StormSale/StormSale/issues/829) ([15f22f0](https://github.com/StormSale/StormSale/commit/15f22f0c185a3a6e293e6ec27ab8e6072b560c9f))
* **ci:** resolve all unit, E2E, and CodeRabbit review issues on PR [#824](https://github.com/StormSale/StormSale/issues/824) ([0ecb393](https://github.com/StormSale/StormSale/commit/0ecb393d9a48b87f94fa76ac3cd078a3335bff41))
* **e2e:** repair wallet journey tests ([06ed390](https://github.com/StormSale/StormSale/commit/06ed3905bb398019fb0e33bfff6543719e780784))
* **infra:** address PR [#807](https://github.com/StormSale/StormSale/issues/807) review findings (StrKey checksums, error boundaries, env defaults) ([c69a42e](https://github.com/StormSale/StormSale/commit/c69a42e276e22490bc662770294b8b2353cfe7d0))
* keep multi-sig/allowance errors separate from balance refresh errors ([f80d464](https://github.com/StormSale/StormSale/commit/f80d4649f092348a61999be318b68338cafb566f))
* reconcile merged dev features and test expectations ([54d4763](https://github.com/StormSale/StormSale/commit/54d4763641fb515de18c00ae4f7e82bef61531ed))
* repair stale E2E specs and demo split pay flows ([f0e7a51](https://github.com/StormSale/StormSale/commit/f0e7a514e6512541b09673041686496c8aeb1ba1))
* repair stale E2E specs and demo split pay flows ([deac838](https://github.com/StormSale/StormSale/commit/deac83899768f751e4bcce10033c16356d2628da))
* resolve build errors and test failures ([241a6c5](https://github.com/StormSale/StormSale/commit/241a6c595d711fc294b9ffd8ee5f86ffe7e25d23))
* **split,auth:** restore shared wallet modules and route Split Pay navigation ([2457036](https://github.com/StormSale/StormSale/commit/2457036c49930b0651745b4a90f3caed6e1d6e3b))
* **wallet:** singleton EthereumProvider ref and standardized User Cancelled toast ([71d552f](https://github.com/StormSale/StormSale/commit/71d552fd099cfe9388c758a37b5895961a8a6d2f))
* **web3:** restore admin role calls and auditSaleOnChain lost in a merge ([bef683c](https://github.com/StormSale/StormSale/commit/bef683c672507cdf57422863c30bb258153af91e)), closes [#778](https://github.com/StormSale/StormSale/issues/778) [#798](https://github.com/StormSale/StormSale/issues/798)
* **web3:** restore admin role calls and auditSaleOnChain lost in a merge ([f0de975](https://github.com/StormSale/StormSale/commit/f0de9755124adcddfa3f6ec7268314a36bef2a0b)), closes [#778](https://github.com/StormSale/StormSale/issues/778) [#798](https://github.com/StormSale/StormSale/issues/798)


### Features

* **advertiser:** add tiered multi-level commission structure ([c21f7d8](https://github.com/StormSale/StormSale/commit/c21f7d8294152322deca3673114bb4c977519803))
* **affiliate:** live get_sale refresh and ledger-time clearing countdown ([#719](https://github.com/StormSale/StormSale/issues/719)) ([3e9abe1](https://github.com/StormSale/StormSale/commit/3e9abe189459b2d4e40239e549a46c55c931c6e0))
* **affiliate:** rank live leaderboard by claimed on-chain payout volume ([#714](https://github.com/StormSale/StormSale/issues/714)) ([5069314](https://github.com/StormSale/StormSale/commit/5069314ff3a93639bc371bd601ff01216a1342e2))
* **auditor:** implement live auditSaleContractCall and Approve Sale On-Chain action ([b5fb41c](https://github.com/StormSale/StormSale/commit/b5fb41cf25c06227a6909474404f48fb546193c5))
* **auth:** add live Ledger hardware wallet Soroban auth signing verification ([d0f3f75](https://github.com/StormSale/StormSale/commit/d0f3f7551dc27be6cdbc2c4149e6edbc4533d70c))
* **auth:** gate Instant Demo Account behind Demo Sandbox badge and live Testnet link ([5b2e45f](https://github.com/StormSale/StormSale/commit/5b2e45feea3895ff0c0e88824d11da67f71a75b2))
* **auth:** live Friendbot funding, encrypted vault backup, SEP-10 auth, and session persistence ([#647](https://github.com/StormSale/StormSale/issues/647), [#648](https://github.com/StormSale/StormSale/issues/648), [#649](https://github.com/StormSale/StormSale/issues/649), [#650](https://github.com/StormSale/StormSale/issues/650)) ([26a7017](https://github.com/StormSale/StormSale/commit/26a7017f3d024e96acfa5d6e8583af3d5679b208))
* **auth:** replace mock XLM balance fallback on Horizon 404 with explicit Unfunded Account state ([87c9e6e](https://github.com/StormSale/StormSale/commit/87c9e6e6736296c3d4d6ff9c2a1e4385ad55e590))
* **auth:** support switching between multiple saved Passkey accounts ([fb860a0](https://github.com/StormSale/StormSale/commit/fb860a0be27c413c26b13cda4e1ad5c108f45c98))
* **auth:** validate network mismatch between Freighter wallet and configured Stellar network ([1136281](https://github.com/StormSale/StormSale/commit/1136281f6596f9522a72401c197bbdbc1cf0e031))
* **auth:** verify live WebAuthn passkey XDR signatures ([#646](https://github.com/StormSale/StormSale/issues/646)) ([bf038d4](https://github.com/StormSale/StormSale/commit/bf038d4b71195b4e01a3d9727d2331b36e37b10f))
* **campaigns:** simpler Create Campaign form and reachable Add money ([b76b2ff](https://github.com/StormSale/StormSale/commit/b76b2ffb3c0b12e73239f09d2aebe3c4ba2b7b8a))
* **dashboard:** Add money on the role page; Sign out label ([37ed323](https://github.com/StormSale/StormSale/commit/37ed323b1c9a8c4e75defe882c645fa5b84c5452))
* **infra:** add automatic sequence refresh retry on tx_bad_seq ([28ae63a](https://github.com/StormSale/StormSale/commit/28ae63accb5ce65ad2dfd4aeb085aa8fa23c613e))
* **infra:** configure live .env.example, runtime validator, and Vite bundle splitting ([#747](https://github.com/StormSale/StormSale/issues/747), [#748](https://github.com/StormSale/StormSale/issues/748)) ([a342025](https://github.com/StormSale/StormSale/commit/a34202513b7f0dac1001e487ef4fffd995703ccf))
* passkey backend sessions and verified Admin dashboard ([ec08001](https://github.com/StormSale/StormSale/commit/ec0800151969198b2b80e67019b23f9c611ac940))
* **payments:** Funds page with card top-ups, anchor ramps and live swaps ([4522485](https://github.com/StormSale/StormSale/commit/4522485d0e41a4720bdfb323d9c3ee3a30c665ea))
* **split,auth:** add Split Pay workspace and remove external wallet connectors ([#677](https://github.com/StormSale/StormSale/issues/677), [#690](https://github.com/StormSale/StormSale/issues/690), [#766](https://github.com/StormSale/StormSale/issues/766), [#767](https://github.com/StormSale/StormSale/issues/767)) ([e8c18fc](https://github.com/StormSale/StormSale/commit/e8c18fcef2e4135695386e9f34592749c16147f9))
* **split:** add payer balance and trustline pre-check ([f035daa](https://github.com/StormSale/StormSale/commit/f035daae19be54ae50bc4c1e9c85a14cf51f4fbe))
* **split:** add pre-flight simulation fee and stroop dust preview ([32b27ef](https://github.com/StormSale/StormSale/commit/32b27ef595d64fa7b4affc99304ba4a3f90662b2))
* **split:** implement executeSplitContractCall and getSplitContractQuery ([03203c5](https://github.com/StormSale/StormSale/commit/03203c521353fda9328b1d77d33184e435072b23))
* **telegram:** browse live active Soroban campaigns with wallet-bound links ([#715](https://github.com/StormSale/StormSale/issues/715)) ([51c8e16](https://github.com/StormSale/StormSale/commit/51c8e16dd29b981cd91351c642568d69b746b590))
* **testing,security:** cover [#759](https://github.com/StormSale/StormSale/issues/759) [#761](https://github.com/StormSale/StormSale/issues/761) [#762](https://github.com/StormSale/StormSale/issues/762) [#763](https://github.com/StormSale/StormSale/issues/763) and enforce isContractPaused UI guards ([4f0faab](https://github.com/StormSale/StormSale/commit/4f0faab3bd08ec675d370f67fb4bae62d8e1a676))

# [1.14.0](https://github.com/StormSale/StormSale/compare/v1.13.0...v1.14.0) (2026-12-24)


### Features

* **payouts:** gate SEP-24 off-ramp and Auto-Swap behind live availability ([6acc891](https://github.com/StormSale/StormSale/commit/6acc891bda001dd27a15b09f285ee5b1df655049)), closes [#733](https://github.com/StormSale/StormSale/issues/733)

# [1.13.0](https://github.com/StormSale/StormSale/compare/v1.12.0...v1.13.0) (2026-12-22)


### Bug Fixes

* address CodeRabbit review, merge dev, repair CI ([2c66394](https://github.com/StormSale/StormSale/commit/2c66394ef8d351ce98aee94e4b1d7b3f84f54d13))
* **discord:** Resolve webhook validation and test issues ([2288d29](https://github.com/StormSale/StormSale/commit/2288d294cad9698c7a1a89fdf3c01b983ec7460f))
* resolve rebase conflicts and TypeScript/test compatibility after dev rebase ([dcc51db](https://github.com/StormSale/StormSale/commit/dcc51db3e8a47bd21f129949388903d81448ffc9))
* restore feature and main changes after merge ([c93693a](https://github.com/StormSale/StormSale/commit/c93693af494577da9d21ee37603fa56f540d5b7f))
* **stellar:** resolve duplicate executeSplitContractCall and isPausedContractQuery exports ([b34bd1b](https://github.com/StormSale/StormSale/commit/b34bd1b6ba6bcc5de736f83a97887314eae0bf3c))


### Features

* **advertiser:** wire live Soroban state, escrow monitor, and 0s clearing period ([eb38274](https://github.com/StormSale/StormSale/commit/eb38274b41682ec354d71d091022e7d273c92d38))
* **affiliate:** live campaigns, referral attribution, log_sale and sales list ([#706](https://github.com/StormSale/StormSale/issues/706), [#707](https://github.com/StormSale/StormSale/issues/707), [#708](https://github.com/StormSale/StormSale/issues/708), [#709](https://github.com/StormSale/StormSale/issues/709)) ([09d2bf7](https://github.com/StormSale/StormSale/commit/09d2bf7ed69c826cc5c6d64c27e370414ce4314b))
* **auth,web3:** harden Passkey/Passphrase cryptographic signer, AES-256-GCM vault, and Soroban signing ([2c66667](https://github.com/StormSale/StormSale/commit/2c66667131a2c7f055c80d6a4024f98b268393a2))
* **auth,web3:** harden Passkey/Passphrase cryptographic signer, AES-256-GCM vault, and Soroban signing ([32d90c4](https://github.com/StormSale/StormSale/commit/32d90c4fa93b36a99c80501a8532d6309c294e0e))
* **auth:** add live Freighter and Albedo account change listener ([a077df4](https://github.com/StormSale/StormSale/commit/a077df46e675c8865fd3a49f603344dec2fa212c))
* **auth:** add passkey-only passphrase backup onboarding, recovery flow, security settings, and tests ([c92b0ac](https://github.com/StormSale/StormSale/commit/c92b0ac3ee7bdb7b516c2ed0f8692a44a6d173ec))
* **auth:** add passkey-only passphrase backup onboarding, recovery flow, security settings, and tests ([ab0ef5e](https://github.com/StormSale/StormSale/commit/ab0ef5ee48445b16175013cdc6b57070e852c249))
* **discord:** Discord webhook integration for campaign announcements ([#198](https://github.com/StormSale/StormSale/issues/198)) ([0901363](https://github.com/StormSale/StormSale/commit/0901363e0d9052aa139460046c970ec1df7297a9))
* **payouts,admin:** wire live Soroban queries and admin controls ([#721](https://github.com/StormSale/StormSale/issues/721), [#723](https://github.com/StormSale/StormSale/issues/723), [#724](https://github.com/StormSale/StormSale/issues/724), [#725](https://github.com/StormSale/StormSale/issues/725)) ([4b674eb](https://github.com/StormSale/StormSale/commit/4b674eba2b2ec183e8f2c78c00857d623a1aafbf))
* **split:** add live Equal Split, Hackathon Prize Tiers, and Weighted Role presets ([#678](https://github.com/StormSale/StormSale/issues/678)) ([8ce8a7a](https://github.com/StormSale/StormSale/commit/8ce8a7a5fbeadf317dbedb9facafbc61413ca016))
* **split:** allow generating a Temporary Receive Account inline ([#684](https://github.com/StormSale/StormSale/issues/684)) ([3f850c7](https://github.com/StormSale/StormSale/commit/3f850c773a2a71205b0424ec21c6452e5a2f28ed))
* **split:** save reusable Team Roster templates locally (encrypted) ([#688](https://github.com/StormSale/StormSale/issues/688)) ([d084645](https://github.com/StormSale/StormSale/commit/d0846451b67142315071ddcdfde3737c5e311955))
* **split:** support Stellar Federation addresses in Split Pay recipient rows ([#685](https://github.com/StormSale/StormSale/issues/685)) ([2735c4b](https://github.com/StormSale/StormSale/commit/2735c4b0cbd3a5d52a5375810c6ff71ad5f083e4))

# [1.12.0](https://github.com/StormSale/StormSale/compare/v1.11.0...v1.12.0) (2026-12-19)


### Bug Fixes

* **ci:** resolve dev SplitPay/stellar build errors and stale unit test expectations ([ca0e5fd](https://github.com/StormSale/StormSale/commit/ca0e5fd1eb1cd03ef1275f9d8b8883ab50e80a5c))
* **ui:** anchor TransactionStatusDrawer bottom-left to avoid overlapping wizard actions ([81e27f5](https://github.com/StormSale/StormSale/commit/81e27f5a68658042ad34f9bf9bb19ce8b6e27fa3))


### Features

* add auditor crypto/clearing tools and affiliate watchlist/portfolio views ([6369f47](https://github.com/StormSale/StormSale/commit/6369f47cbb9e0628683d74953da494f7c3103ebc)), closes [#187](https://github.com/StormSale/StormSale/issues/187) [#186](https://github.com/StormSale/StormSale/issues/186) [#173](https://github.com/StormSale/StormSale/issues/173) [#187](https://github.com/StormSale/StormSale/issues/187) [#186](https://github.com/StormSale/StormSale/issues/186) [#173](https://github.com/StormSale/StormSale/issues/173) [#172](https://github.com/StormSale/StormSale/issues/172)
* **advertiser:** live role check, fee pre-flight, receipt and KPIs ([f98fd6a](https://github.com/StormSale/StormSale/commit/f98fd6ae3d04836f553679cd96c1dcb6972554e4)), closes [#694](https://github.com/StormSale/StormSale/issues/694) [#697](https://github.com/StormSale/StormSale/issues/697) [#698](https://github.com/StormSale/StormSale/issues/698) [#699](https://github.com/StormSale/StormSale/issues/699)
* **advertiser:** wire create_targeted_campaign audience selector ([4a62285](https://github.com/StormSale/StormSale/commit/4a622853a7dd7e1dd47acd774ae033b661fd644b))
* **advertiser:** wire live top_up_budget Soroban call ([9473912](https://github.com/StormSale/StormSale/commit/94739125c1630fa6eac6a73ea7ca7c473a295202))
* **advertiser:** wire set_campaign_operator and is_operator UI ([4c54c42](https://github.com/StormSale/StormSale/commit/4c54c423f0cd8c79f4817836542cdbe2ff8466a7))
* **affiliate:** live per-affiliate conversion chart with honest empty state ([#720](https://github.com/StormSale/StormSale/issues/720)) ([025e07f](https://github.com/StormSale/StormSale/commit/025e07f526a667b4d2b2496db85682cad5bea33f))
* **affiliate:** live toast when a sale is logged for the connected affiliate ([#718](https://github.com/StormSale/StormSale/issues/718)) ([a8d1190](https://github.com/StormSale/StormSale/commit/a8d119049d8a46f0929cefb43b8871b223a62185))
* **affiliate:** live wiring for [#710](https://github.com/StormSale/StormSale/issues/710), [#711](https://github.com/StormSale/StormSale/issues/711), [#712](https://github.com/StormSale/StormSale/issues/712), [#713](https://github.com/StormSale/StormSale/issues/713) ([21feda1](https://github.com/StormSale/StormSale/commit/21feda11b51aca07ac952fd17aabb8c207529da6))
* **campaigns:** sync private campaign applications via /api/applications ([#716](https://github.com/StormSale/StormSale/issues/716)) ([4a25d97](https://github.com/StormSale/StormSale/commit/4a25d97ddf4eb57423eb0a4c3652e69761bcd3a7))
* **disputes:** persist affiliate disputes via /api/disputes with on-chain campaign check ([#717](https://github.com/StormSale/StormSale/issues/717)) ([424a12d](https://github.com/StormSale/StormSale/commit/424a12da8775ec4fe704eac4a21ddb78924ee594))
* **infra:** add live PWA service-worker update prompt banner ([c243588](https://github.com/StormSale/StormSale/commit/c243588b48417e355e06357c627c4cfc861ac836))
* **infra:** add live transaction status tracker drawer with Stellar Expert links ([bd941e7](https://github.com/StormSale/StormSale/commit/bd941e7d2f14bb2e6566cbb9b436edf282f2e6d7))
* **infra:** tag Sentry scope with live Web3 context and scrub secrets/JWTs ([6fb854b](https://github.com/StormSale/StormSale/commit/6fb854be11ee722c07ce3fd35b8476645ea5cc0b))
* **infra:** wire RpcStatusModal to live getHealth probes and latest ledger height ([3353132](https://github.com/StormSale/StormSale/commit/33531324b3266ffd4a379498512a6a9e46c8f1e2))
* **split:** add CSV and print/PDF Split Receipt export ([0a9ecc5](https://github.com/StormSale/StormSale/commit/0a9ecc5277e42666df2aea46d49e45c1b37975c1))
* **split:** add public Split Receipt page at /split/:id ([b618e0e](https://github.com/StormSale/StormSale/commit/b618e0ec0f35da559b327fc03ddcb6d343cc5f56))
* **split:** add Telegram Mini App Split Receipt share button ([ab450a4](https://github.com/StormSale/StormSale/commit/ab450a4c2fa1df85370eb2414afa29e422a7f95e))
* **split:** guard Split Pay UI with is_paused check ([37e5859](https://github.com/StormSale/StormSale/commit/37e5859b5fd1fd6e50f2d222706ecff5830acdf4))
* **split:** render live Split History from split/executed events ([38c0ff5](https://github.com/StormSale/StormSale/commit/38c0ff53788b39e53e0bde0ef653ed366955aade))

# [1.11.0](https://github.com/StormSale/StormSale/compare/v1.10.0...v1.11.0) (2026-12-17)


### Features

* **auth,web3:** harden Passkey/Passphrase cryptographic signer, AES-256-GCM vault, and Soroban signing ([5d843e7](https://github.com/StormSale/StormSale/commit/5d843e73d78e8a13918bf082b32eac972b568e39))

# [1.10.0](https://github.com/StormSale/StormSale/compare/v1.9.1...v1.10.0) (2026-12-17)


### Features

* **auth:** add passkey-only passphrase backup onboarding, recovery flow, security settings, and tests ([09e1b80](https://github.com/StormSale/StormSale/commit/09e1b80434d7d50d8a15141719c197cf98085c67))

## [1.9.1](https://github.com/StormSale/StormSale/compare/v1.9.0...v1.9.1) (2026-12-13)


### Bug Fixes

* **payouts:** narrow txHash before setClaimedTxHashes state update ([2b583a9](https://github.com/StormSale/StormSale/commit/2b583a9b880318e224c5ca152d044aae7a633f02))
* **tests:** align unit and Playwright E2E tests with simplified UX and Soroban ABI ([ab0da8c](https://github.com/StormSale/StormSale/commit/ab0da8c725854cd7d022490a5cacd673b3916bc6))

# [1.9.0](https://github.com/StormSale/StormSale/compare/v1.8.0...v1.9.0) (2026-12-13)


### Bug Fixes

* **soroban:** align create_campaign ABI and decode contract errors ([c80b07f](https://github.com/StormSale/StormSale/commit/c80b07fc2051a1e46f21b966a0365c62d9254317))
* **theme:** enable class-based dark mode variant for Tailwind v4 ([7009e80](https://github.com/StormSale/StormSale/commit/7009e800e443d8f9823b35b6d22be1b062a4b60f))


### Features

* **landing:** highlight team split pay and temporary Stellar receive accounts ([b571e52](https://github.com/StormSale/StormSale/commit/b571e5278a8a42e55ef2ba7b2be4d2d73fe07498))
* **onboarding:** complete Phases 1-3 and add Storm crest to role header ([1b7bd88](https://github.com/StormSale/StormSale/commit/1b7bd8897aaa52a94396ac517565575ef532fc0e))
* **payouts:** wire Affiliate Quick Start Guide and Phase 4 live claim flow ([5418e7f](https://github.com/StormSale/StormSale/commit/5418e7f9194b61b85ffb976859eefa5ec057d685))
* **ux:** remove landing header from authenticated role dashboards ([503f75a](https://github.com/StormSale/StormSale/commit/503f75a5e62ca5f587e9bac16a3e7d0790cdfc63))
* **ux:** remove outer header and developer HUD from Role Selection page ([f5b500a](https://github.com/StormSale/StormSale/commit/f5b500a8d199c0c70b264493788e5ffe07a458a4))

# [1.8.0](https://github.com/StormSale/StormSale/compare/v1.7.0...v1.8.0) (2026-12-03)


### Features

* **rbac:** replace Connect Wallet gate with cryptographic Sign Up/Log In and simplify RBAC copy ([720ccf6](https://github.com/StormSale/StormSale/commit/720ccf6999c0040490033bf6982321faa85550b8))
* **ux:** simplify Advertiser Create Campaign and Overview for end users ([1a920b5](https://github.com/StormSale/StormSale/commit/1a920b5859bb5827cc2c855bef220d217c6062f6))

# [1.8.0](https://github.com/StormSale/StormSale/compare/v1.7.0...v1.8.0) (2026-12-03)


### Features

* **ux:** simplify Advertiser Create Campaign and Overview for end users ([1a920b5](https://github.com/StormSale/StormSale/commit/1a920b5859bb5827cc2c855bef220d217c6062f6))

# [1.7.0](https://github.com/StormSale/StormSale/compare/v1.6.0...v1.7.0) (2026-12-03)


### Features

* **auth:** replace Connect Wallet with cryptographic Passkey Sign Up/Log In and simplify UX ([ace7c7d](https://github.com/StormSale/StormSale/commit/ace7c7da4c5228d4200cb93c9e9407b5c688346f))

# [1.6.0](https://github.com/StormSale/StormSale/compare/v1.5.2...v1.6.0) (2026-12-02)


### Features

* **onboarding:** streamline role entry and focus sidebar on core transaction flow ([1b6ff1e](https://github.com/StormSale/StormSale/commit/1b6ff1eddea0f7648a18d4664d0f04845fdb52b0))

## [1.5.2](https://github.com/StormSale/StormSale/compare/v1.5.1...v1.5.2) (2026-12-02)


### Bug Fixes

* **e2e:** remove AnimatePresence mode=wait stall in Affiliate and stabilize dispute flow spec ([1c91c6d](https://github.com/StormSale/StormSale/commit/1c91c6dffa339b9d015dd85871b1c262e562c704))

## [1.5.1](https://github.com/StormSale/StormSale/compare/v1.5.0...v1.5.1) (2026-12-02)


### Bug Fixes

* **deploy:** consolidate telegram endpoints to stay under Vercel 12-function limit ([fe0a9b5](https://github.com/StormSale/StormSale/commit/fe0a9b55a18ab93f008a5dd54982ffc259d147a6))

# [1.5.0](https://github.com/StormSale/StormSale/compare/v1.4.2...v1.5.0) (2026-12-02)


### Bug Fixes

* **ci:** sync package-lock.json and repair affiliate/campaign tests ([272f87b](https://github.com/StormSale/StormSale/commit/272f87be57d2de7420f1198ceff502a32bc5b33c))
* **ui:** harden persistent UI state cache on current dev ([#73](https://github.com/StormSale/StormSale/issues/73)) ([588131c](https://github.com/StormSale/StormSale/commit/588131caaa7058240ba3075b1136d64a07394f9d))


### Features

* **b2c:** affiliate sub-network tree visualization component ([#451](https://github.com/StormSale/StormSale/issues/451)) ([d906b81](https://github.com/StormSale/StormSale/commit/d906b81352a7b2291575bb08dfac827bb7ed3d10)), closes [Hi#performance](https://github.com/Hi/issues/performance)
* **dev:** batch features, performance optimizations, and test stabilization on dev ([071f6a1](https://github.com/StormSale/StormSale/commit/071f6a1aa313ccd522202a12b98a0303725ebd1c))
* **security:** proof-of-work challenge, voucher lockout, volume warning, and telemetry schema ([#477](https://github.com/StormSale/StormSale/issues/477), [#479](https://github.com/StormSale/StormSale/issues/479), [#480](https://github.com/StormSale/StormSale/issues/480), [#482](https://github.com/StormSale/StormSale/issues/482)) ([8f3d73f](https://github.com/StormSale/StormSale/commit/8f3d73f4f7f34544071d9e075ffa89f66b975c3a))

## [1.4.2](https://github.com/StormSale/StormSale/compare/v1.4.1...v1.4.2) (2026-11-26)


### Bug Fixes

* **e2e:** repair wallet journey tests ([d12cda5](https://github.com/StormSale/StormSale/commit/d12cda5edce1e81c8b418a09f58c2220eb75415c))
* resolve build errors and test failures ([57c4c61](https://github.com/StormSale/StormSale/commit/57c4c61a39d9c50067cd7cfe5175d2b82b633962))

## [1.4.1](https://github.com/StormSale/StormSale/compare/v1.4.0...v1.4.1) (2026-11-25)


### Bug Fixes

* use current Stellar SDK signature APIs ([5b99e96](https://github.com/StormSale/StormSale/commit/5b99e9687d9b5f924a1c0a6aaba541e1aba1cace))

# [1.4.0](https://github.com/StormSale/StormSale/compare/v1.3.0...v1.4.0) (2026-11-22)


### Features

* test(b2c): affiliate instant commission claim and micro-payout test suite ([#449](https://github.com/StormSale/StormSale/issues/449)) ([cb73577](https://github.com/StormSale/StormSale/commit/cb7357702f2c3b725ab6a6589164d036550f37f7))

# [1.3.0](https://github.com/StormSale/StormSale/compare/v1.2.0...v1.3.0) (2026-11-21)


### Features

* **dev:** batch features, performance optimizations, and test stabilization on dev ([115dc71](https://github.com/StormSale/StormSale/commit/115dc71d77a663aeb433cf3ae877e91b83b07f3e))

# [1.2.0](https://github.com/StormSale/StormSale/compare/v1.1.2...v1.2.0) (2026-11-21)


### Bug Fixes

* **affiliate:** address review feedback for sales ledger, claim toasts, and fuzz tests ([18c68d5](https://github.com/StormSale/StormSale/commit/18c68d50a040d7ce77f55e600ae31b9ce7094e7f))
* **ci:** exclude e2e from vitest, fix date drift in heatmap test, and ignore gitleaks false positives ([cebbbd4](https://github.com/StormSale/StormSale/commit/cebbbd43f8f39d7327549355a342b6b2a8cf9b5f))
* **e2e:** await advertiser command center mount and increase expect timeout to 10s for webkit ([5f31127](https://github.com/StormSale/StormSale/commit/5f31127472244a89599abd645e21a3080e5e41bd))
* **e2e:** prevent status role collision in Playwright and add defensive context mocks ([70887dd](https://github.com/StormSale/StormSale/commit/70887dd997c140cfada12f6ab1257018c5a93762))
* **useEscrow:** add safe fallbacks for partial stellar config test mocks ([fd5901c](https://github.com/StormSale/StormSale/commit/fd5901c716fdfccb3ea8f7822c0b93def75cd2c9))
* **useEscrow:** skip overlapping poll ticks with in-flight guard ([2bb72fe](https://github.com/StormSale/StormSale/commit/2bb72fe738c89d7a6d294b72574c4dbe64f48d9a))


### Features

* admin emergency kill-switch, automated wallet E2E, Soroban profiler, and PWA offline shell ([#86](https://github.com/StormSale/StormSale/issues/86), [#92](https://github.com/StormSale/StormSale/issues/92), [#129](https://github.com/StormSale/StormSale/issues/129), [#205](https://github.com/StormSale/StormSale/issues/205)) ([d2a6ef2](https://github.com/StormSale/StormSale/commit/d2a6ef2c217a3a85d45ac28dd852f581e8a71ffa))
* **advertiser,auditor:** commission caps, attribution engine, price oracle, and master decryption portal ([f587230](https://github.com/StormSale/StormSale/commit/f5872308f03f8ab963bc1cb5a71b763ae0e498a0))
* **affiliate:** earnings history and performance charts ([#48](https://github.com/StormSale/StormSale/issues/48)) ([60052e2](https://github.com/StormSale/StormSale/commit/60052e260c3537a44ed5e8a912503510ca5df7cf))
* **auditor:** contract integrity verification UI and warning modal ([#65](https://github.com/StormSale/StormSale/issues/65)) ([8585b51](https://github.com/StormSale/StormSale/commit/8585b513fe58b7cda4352f581b0086f7123ef594))
* **infra:** add Playwright smoke tests for wallet connectors and core flows ([8c8d243](https://github.com/StormSale/StormSale/commit/8c8d24339cafa360c077cf536c215ed2cba95c66))
* **platform:** implement auditable ledger, claim confetti toasts, vitest integration, and validation fuzzing ([#51](https://github.com/StormSale/StormSale/issues/51), [#53](https://github.com/StormSale/StormSale/issues/53), [#87](https://github.com/StormSale/StormSale/issues/87), [#96](https://github.com/StormSale/StormSale/issues/96)) ([e815bb6](https://github.com/StormSale/StormSale/commit/e815bb693df85a0b267e0754ce4866640430c3a9))
* **state:** add high-fidelity indigo boot loader ([98be277](https://github.com/StormSale/StormSale/commit/98be277b3206e5eea1a11c6e52b3886f7583229d)), closes [hi#fidelity](https://github.com/hi/issues/fidelity)
* **state:** implement useEscrowBalance contract monitor with polling and multi-token support ([#71](https://github.com/StormSale/StormSale/issues/71)) ([3fd6d44](https://github.com/StormSale/StormSale/commit/3fd6d44ac946ccae4b38174daa0928b28549249c))
* visual skeleton system, Soroban event streaming, A/B testing attribution, and solvency oracle ([d39d964](https://github.com/StormSale/StormSale/commit/d39d9645d07d750f605ba471492978b69b2fa5c6))
* **web3:** add soroban event indexer pipeline, dashboard query integration, and header tx queue status widget ([25eb728](https://github.com/StormSale/StormSale/commit/25eb72819d1c5a3732bab74bd723c393aca56bc7))
* **web3:** automated SAC token allowance delegation & TTL extension for stablecoin escrows ([#119](https://github.com/StormSale/StormSale/issues/119)) ([bdb38c8](https://github.com/StormSale/StormSale/commit/bdb38c8bffabda5eec11ba18a4ccf7912ad387e0))
* **web3:** graphql indexer, optimistic ui, tx queue desync recovery, and component snapshots ([fc30dc9](https://github.com/StormSale/StormSale/commit/fc30dc949bda51e839891a3a62fa81e4c80e7db2))

## [1.1.2](https://github.com/StormSale/StormSale/compare/v1.1.1...v1.1.2) (2026-11-15)


### Bug Fixes

* **deploy:** remove invalid vercel function runtime and specify node engine ([50075da](https://github.com/StormSale/StormSale/commit/50075daff54429e0cd50527afc1e5407ea7116de))

## [1.1.1](https://github.com/StormSale/StormSale/compare/v1.1.0...v1.1.1) (2026-11-15)


### Bug Fixes

* **security:** resolve CSP connect-src violations, telegram SRI mock, and web3 role fallback ([2bbf33b](https://github.com/StormSale/StormSale/commit/2bbf33b3a707fb5e8253ed27245fec006e52ffff))

# [1.1.0](https://github.com/StormSale/StormSale/compare/v1.0.1...v1.1.0) (2026-11-15)


### Bug Fixes

* **advertiser:** repair reserve feature merge conflicts ([736215a](https://github.com/StormSale/StormSale/commit/736215a886acc8d680cef2bf64cabdf30afa3d5d))
* **affiliate:** address short-link review and build failures ([d363988](https://github.com/StormSale/StormSale/commit/d363988b728ba66b4cd0e107226ad07c88515941))
* **affiliate:** clarify link attribution behavior ([21ed9c0](https://github.com/StormSale/StormSale/commit/21ed9c0ad2a739186d048a2650f8f53c2ecd1f08))
* **affiliate:** resolve CodeRabbit review on slug availability, error propagation, and link deletion ([e0d3ac5](https://github.com/StormSale/StormSale/commit/e0d3ac561ae1cd77709565d9ab87927ff3579603))
* **ci:** make malware-defense workflow fork-safe by switching pull_request_target to pull_request ([4e6873b](https://github.com/StormSale/StormSale/commit/4e6873b5478863636d3420abb410e2b4fbacbcdd))
* **ci:** make PR preview workflow valid YAML ([21a685f](https://github.com/StormSale/StormSale/commit/21a685fa68131c749a19a4c16577be8c45aa851e))
* **ci:** remove out-of-scope notification change to restore 100% PR coverage gate ([6734385](https://github.com/StormSale/StormSale/commit/673438579eaf1547ef02a1d632a8897178001d05))
* **ci:** repair dependency install and fork-safe workflows ([d7ba5b2](https://github.com/StormSale/StormSale/commit/d7ba5b2ed6cb04565863658a3c64a329765098d5))
* **ci:** resolve failing checks for [#349](https://github.com/StormSale/StormSale/issues/349) ([8a1e038](https://github.com/StormSale/StormSale/commit/8a1e038ddd3e399d82228c0f84ede821fed76076))
* **ci:** skip PR preview deployment for external forks ([4ad8578](https://github.com/StormSale/StormSale/commit/4ad85789f5ad0e400b05d0b51b4db250191ad882))
* **rebase:** resolve upstream conflicts, add safe contract ID fallback, and update test mocks ([c123a29](https://github.com/StormSale/StormSale/commit/c123a2985917fb5fc49aac94ac6fa21541e940a6))
* remove bot workflow, repair CI action versions, fix useWeb3 rules of hooks, and resolve test timeouts ([f4fe891](https://github.com/StormSale/StormSale/commit/f4fe891073905dcc7d3efca1bc33474a20799ad9))
* **review:** address review comments on commissions, escrow permissions, pause enforcement, and referral seeding ([aca1f9b](https://github.com/StormSale/StormSale/commit/aca1f9b721083557d26c5a40a7f8613a0c85d01e))
* **review:** address review feedback on permissions, fraud engine, referral tree, and ZK proofs ([1045f6f](https://github.com/StormSale/StormSale/commit/1045f6ffa8db6a9941ba0cf3cdb1ba28cfd9cd92))
* **security:** address CodeRabbit review, resolve duplicate nginx CSP, and sync test mocks ([346cbaa](https://github.com/StormSale/StormSale/commit/346cbaaa84b6cab9d68b4d8a08a44ea5baa60190))
* **security:** derive SRI from disk bytes in closeBundle; unpin Telegram ([#85](https://github.com/StormSale/StormSale/issues/85)) ([c4251f7](https://github.com/StormSale/StormSale/commit/c4251f77deef4c524414c7b151b486caa9a37e16))
* **security:** drop rollup type import to unblock tsc build in CI ([#85](https://github.com/StormSale/StormSale/issues/85)) ([5a29686](https://github.com/StormSale/StormSale/commit/5a2968654c5040aba444a9f35045308d29a68818))
* **security:** refine bundle resolution and protocol-relative URL guards in SRI plugin ([49bbc95](https://github.com/StormSale/StormSale/commit/49bbc95f13b3478deb076a48976311995a5c1c54))
* **security:** register subresourceIntegrity plugin and refine attribute boundaries ([ad495f8](https://github.com/StormSale/StormSale/commit/ad495f8e2dd5db4163a37ac6acde8b0c1098dc88))
* **tracking-sdk:** address review findings on validation, timeout, and test placement ([f419e6c](https://github.com/StormSale/StormSale/commit/f419e6cfc0f559a71d5f8f046a9fc184f4f55bf1))
* **ui:** address menu and navigation review findings ([33651b9](https://github.com/StormSale/StormSale/commit/33651b9e7916a8174ed5b1f749ed66142fd6309b))
* **ui:** resolve CodeRabbit review items and test suite mocks ([e0f5ab8](https://github.com/StormSale/StormSale/commit/e0f5ab8639e89bbddb8faea099519b1daabb682f))
* **ui:** resolve wallet, badge, and tab review issues ([0f7569f](https://github.com/StormSale/StormSale/commit/0f7569f8794865016d3816c4533c1b0e98a6d863))
* **web3:** read Horizon subentry_count, subtract selling liabilities, and distinguish unfunded from unavailable accounts ([ccd6196](https://github.com/StormSale/StormSale/commit/ccd619651f54eb1da19b8ca38468c258bd35f3ce))
* **web3:** refresh reserve after escrow deposit, reject exponent budgets, and reset state on Max ([dc6a293](https://github.com/StormSale/StormSale/commit/dc6a2930c59238c9985c023f4ec3dafe9d2820a3))
* **web3:** repair CreateCampaignForm merge duplicates and reserve-aware test ([31a375c](https://github.com/StormSale/StormSale/commit/31a375c51e1b1da11677a1152c36f27fb696bc1c))
* **web3:** repair federation address review findings ([21bffb7](https://github.com/StormSale/StormSale/commit/21bffb7fa3740b3da6d3cf5629af8602dc5e51b1))
* **web3:** repair LogSaleForm merge corruption and sync test mocks ([23fb440](https://github.com/StormSale/StormSale/commit/23fb44020e6799d3a23fb48b55ce841708416fec))
* **web3:** resolve committed merge conflicts and address reserve review feedback ([fe7cd04](https://github.com/StormSale/StormSale/commit/fe7cd042888b395cb1c1eaa347c244c71839ff74))
* **web3:** resolve ConnectWalletModal merge conflict and address federation review feedback ([9134f0e](https://github.com/StormSale/StormSale/commit/9134f0e292f4390d3306a989ab5952a553635c52))


### Features

* [Auditor] Suspicious Activity & Anomaly Detection ([#60](https://github.com/StormSale/StormSale/issues/60)) ([cfbb086](https://github.com/StormSale/StormSale/commit/cfbb0864013c6ff21e8f2b3e6b7c188d5ee1f7e7)), closes [hi#velocity](https://github.com/hi/issues/velocity)
* **advertiser:** automated escrow top-up logic ([#107](https://github.com/StormSale/StormSale/issues/107)) ([21a62b6](https://github.com/StormSale/StormSale/commit/21a62b64fb7c99d92afc731bf65b1511b9d1ad0f))
* **advertiser:** Batch Sale Conversion Uploader with CSV/JSON Parsing & Merkle Verification ([d9bd16d](https://github.com/StormSale/StormSale/commit/d9bd16d3ab32e951d5ac507830e130dd59b9283f))
* **affiliate:** add click stream heatmap and geolocation visualizer ([#162](https://github.com/StormSale/StormSale/issues/162)) ([60b7e90](https://github.com/StormSale/StormSale/commit/60b7e905087a641c56b9162333862c90a5f08b87))
* **affiliate:** add Telegram notification bot integration for commission alerts ([#163](https://github.com/StormSale/StormSale/issues/163)) ([30fe9b5](https://github.com/StormSale/StormSale/commit/30fe9b5b3c73a2826a06f00dcf5ca2e26fc1d6cf))
* **affiliate:** affiliate leaderboards & gamified milestone NFT badge claims ([#166](https://github.com/StormSale/StormSale/issues/166)) ([3836587](https://github.com/StormSale/StormSale/commit/38365872922ddae4ff177d8b47969dcc734a8c26))
* **affiliate:** custom short-link domain routing and cloaked URL generator ([70d310a](https://github.com/StormSale/StormSale/commit/70d310affc00d5919bf4a88cd12999d48d5fad04))
* **affiliate:** migrate custom-link persistence to shared Upstash Redis store ([6eec56f](https://github.com/StormSale/StormSale/commit/6eec56f216917f95687d1521154134f7f3d772ac))
* **auditor:** add interactive enterprise compliance checklist ([d9d2950](https://github.com/StormSale/StormSale/commit/d9d29502ced2f67bba1fc6c359c89f5338432047))
* **auditor:** NIST SP 800-53 Automated Security Control Scorecard Export ([#176](https://github.com/StormSale/StormSale/issues/176)) ([#308](https://github.com/StormSale/StormSale/issues/308)) ([2c2b7f4](https://github.com/StormSale/StormSale/commit/2c2b7f48bdfc07ff4d05fa1418d6295a39214771))
* **auditor:** platform financial volume widget ([#61](https://github.com/StormSale/StormSale/issues/61)) ([843d530](https://github.com/StormSale/StormSale/commit/843d530f845a49e0891f2db9c98ce716a0220f61))
* **campaigns:** private campaigns with affiliate application and approval ([20bd327](https://github.com/StormSale/StormSale/commit/20bd3273ea8332ebd6d82f383434509fef30845d)), closes [#147](https://github.com/StormSale/StormSale/issues/147)
* **infra:** add Sentry error tracking with privacy scrubbing ([38f3b74](https://github.com/StormSale/StormSale/commit/38f3b74ffd2d0f97f6e784f55c36f9658156c7fd))
* **integration:** add lightweight tracking SDK ([28e22d7](https://github.com/StormSale/StormSale/commit/28e22d7993c02173cb2ce9081836fabcb91ea0b7)), closes [#194](https://github.com/StormSale/StormSale/issues/194)
* **plugins:** add WooCommerce plugin that tracks affiliate referrals and logs purchases to StormSale campaigns ([53bfcbf](https://github.com/StormSale/StormSale/commit/53bfcbfc105881bbd2b0f46b334fdc6349b6ae95)), closes [#192](https://github.com/StormSale/StormSale/issues/192)
* real-time fraud score, RBAC guards, DEX auto-swap, preview deploys ([475671b](https://github.com/StormSale/StormSale/commit/475671b35ebd057066552262da7fe1007f13e164)), closes [#108](https://github.com/StormSale/StormSale/issues/108) [#111](https://github.com/StormSale/StormSale/issues/111) [#127](https://github.com/StormSale/StormSale/issues/127) [#108](https://github.com/StormSale/StormSale/issues/108) [#111](https://github.com/StormSale/StormSale/issues/111) [#127](https://github.com/StormSale/StormSale/issues/127) [#214](https://github.com/StormSale/StormSale/issues/214)
* **security:** implement strict CSP headers and SRI hashes ([#211](https://github.com/StormSale/StormSale/issues/211)) ([2779424](https://github.com/StormSale/StormSale/commit/277942489b1089c769308a268d4e3d947181d877))
* **security:** implement subresource integrity build for assets ([14a9a41](https://github.com/StormSale/StormSale/commit/14a9a413cb2d9837959b070d7266c08109acab5b)), closes [#85](https://github.com/StormSale/StormSale/issues/85)
* **security:** pin external CDN scripts via SRI allow-list ([#85](https://github.com/StormSale/StormSale/issues/85)) ([c8ccdd4](https://github.com/StormSale/StormSale/commit/c8ccdd4f828cb4bd8aac45a1066d6d3b6e7d4b04))
* team permissions, fraud risk scoring, two-tier referral tree, and ZK revenue proofs ([#154](https://github.com/StormSale/StormSale/issues/154), [#152](https://github.com/StormSale/StormSale/issues/152), [#157](https://github.com/StormSale/StormSale/issues/157), [#174](https://github.com/StormSale/StormSale/issues/174)) ([e69328f](https://github.com/StormSale/StormSale/commit/e69328ff08b04ca4adb8c1162b3acbce0416d038))
* **ui:** add DataTable error state and shared display formatters ([f27570b](https://github.com/StormSale/StormSale/commit/f27570bc75dd80e21b3e4eb4015dbd8989e2623e))
* **ui:** add user menu and shared UI primitives ([7f703d1](https://github.com/StormSale/StormSale/commit/7f703d109d9908b5929b8632b16424199ea869a2))
* **web3:** add Stellar minimum reserve and spendable balance calculator ([1b37b40](https://github.com/StormSale/StormSale/commit/1b37b40b9306386b6fdb7f10780e51a0a40cedaa)), closes [#125](https://github.com/StormSale/StormSale/issues/125)
* **web3:** resolve Stellar federation addresses for user profiles ([eac96fb](https://github.com/StormSale/StormSale/commit/eac96fb48df7acdb0bc42bb865599308141ae538)), closes [#126](https://github.com/StormSale/StormSale/issues/126)
* **web3:** soroban footprint optimization utility for multi-operation batches ([#133](https://github.com/StormSale/StormSale/issues/133)) ([87a2404](https://github.com/StormSale/StormSale/commit/87a2404ce8ed42de1cd4ae504930c829a020692c))

## [1.0.1](https://github.com/StormSale/StormSale/compare/v1.0.0...v1.0.1) (2026-10-21)


### Bug Fixes

* **e2e:** stabilize role journeys, test network stubs, and production preview server ([f2f5ac7](https://github.com/StormSale/StormSale/commit/f2f5ac7a886cf16c2c0ec859d8b19289ae6dc8c8))

# 1.0.0 (2026-10-21)


### Bug Fixes

* address CodeRabbit review on schema validation, theme version check, and test stubs ([bd9c4d8](https://github.com/StormSale/StormSale/commit/bd9c4d8942a2a9b404110652e1214dcb44ad74cf))
* **advertiser:** fix AutoRefillConfigModal props and result message types in MyCampaignsList ([be981a4](https://github.com/StormSale/StormSale/commit/be981a4896aeb7eabcb210d0e34fceadba4ccdde))
* **advertiser:** remove unused icons and totalCommissions in MyCampaignsList ([3906539](https://github.com/StormSale/StormSale/commit/3906539c0f32c9a1b1995da3eebab5522b0e4766))
* **advertiser:** remove unused totalCommissions in MyCampaignsList ([81a3ff0](https://github.com/StormSale/StormSale/commit/81a3ff042af9926b25186ad1d456e44fe09c419b))
* **advertiser:** restore ContractTTL imports, state rent handlers, and mock campaign types in MyCampaignsList ([#132](https://github.com/StormSale/StormSale/issues/132)) ([b4974cf](https://github.com/StormSale/StormSale/commit/b4974cf2be215c48ad31ca822648b1e8bf13ad67))
* **affiliate:** address code review feedback on theme sync, storage error handling, and notification routing ([b36b34a](https://github.com/StormSale/StormSale/commit/b36b34a294bd2109fcc6db1a32afda7e05a190fb))
* **affiliate:** address CodeRabbit review feedback on clearing progress and mock sale state ([b9b596c](https://github.com/StormSale/StormSale/commit/b9b596ca2f98c4a50c703fde1888a00bf8565d0d))
* **affiliate:** address review comments on atomic preference persistence, safe theme handling, and notification routing ([66dcf1e](https://github.com/StormSale/StormSale/commit/66dcf1e1246552f2f139d04a28d2303c9aba4bd1))
* **affiliate:** remove duplicate and unused imports in Affiliate page ([b825ffd](https://github.com/StormSale/StormSale/commit/b825ffd5dd3fab2b481edf5e92c792b4bfd382f5))
* **affiliate:** report theme save failures, guard storage evaluation, and simplify notification cadence ([8c4dc07](https://github.com/StormSale/StormSale/commit/8c4dc07a072234d87d8e347726e2c7ed7bc673d1))
* **affiliate:** secure decrypt and claim settlement ([#353](https://github.com/StormSale/StormSale/issues/353)) ([52b1d50](https://github.com/StormSale/StormSale/commit/52b1d50aaf3a351dbf56c160b5398a16f8426680))
* **affiliate:** validate positive clearing periods and support custom sales prop ([fe3ef7e](https://github.com/StormSale/StormSale/commit/fe3ef7e54e19918f314692fc37c6756299fb518f))
* **affiliate:** verify theme change listeners, ThemeToggle precedence, and delivery cadences ([2a424a5](https://github.com/StormSale/StormSale/commit/2a424a505dd5ef2ac02a2fb46916e69b97cd4dde))
* **auditor:** address CodeRabbit review feedback on leaf encoding, verification, tooltip, and component tests ([16dc7c3](https://github.com/StormSale/StormSale/commit/16dc7c3fcf798c1c42dbd9491d779c3bba8f1baa))
* **auditor:** address review feedback on campaign matching, state reset, and helper testing ([f6f3fe4](https://github.com/StormSale/StormSale/commit/f6f3fe4bdd26e3c19c11597b878487219acb494a))
* **auditor:** address review feedback on Merkle proof verification, trusted roots, and record context ([4615511](https://github.com/StormSale/StormSale/commit/46155119be35c8f724cd952572b3d2b8ec930b4d))
* **auditor:** address review feedback on search reset, tooltip positioning, and tenancy scoping ([b3bc22a](https://github.com/StormSale/StormSale/commit/b3bc22a507e5c9be1cc74d13ab97fc6e77df3b50))
* **cohort:** implement maintainer reviews for cohort analysis and visualizer ([4fb8a16](https://github.com/StormSale/StormSale/commit/4fb8a16c8dfd8602b1fc76a1eed4246b4d7e00e4))
* **deps:** resolve typescript peer dependency conflict with typescript-eslint ([6d4958d](https://github.com/StormSale/StormSale/commit/6d4958d3360e1c434736ced41e15c874f5e10eba))
* **escrow:** align contractId fallback, allowance decimals, budget precision, and payout asset tracking ([bc5b44a](https://github.com/StormSale/StormSale/commit/bc5b44a707884c5edc7e759110199b29b36db69d))
* **escrow:** apply CodeRabbit review fixes for multi-asset escrow registry and allowances ([0f5c106](https://github.com/StormSale/StormSale/commit/0f5c106f4396477e828062b6840670eeca308112))
* **escrow:** restore refundCampaignEscrowContractCall and hook purgeOnLogout into disconnectWallet ([c73fbcc](https://github.com/StormSale/StormSale/commit/c73fbccc01c5086c98d9fc431ae530a200c783b0))
* **frontend:** resolve strict TypeScript compiler errors and type mismatch for production build ([e10d6c7](https://github.com/StormSale/StormSale/commit/e10d6c70e72f62780f2b129744078e17024cf205))
* implement role persistence, auto-redirection, and production-ready UI overhaul with full build stability ([7af5bb6](https://github.com/StormSale/StormSale/commit/7af5bb68dd9c9bbdfccdccc86c99a6c25745d3d7))
* **infra:** restore route-splitting lazy components and PageLoader export in App.tsx ([fa7da6f](https://github.com/StormSale/StormSale/commit/fa7da6f407344612545adc0343c2edeef29561ff))
* **integration:** address CodeRabbit review feedback for Telegram Mini App client ([847230a](https://github.com/StormSale/StormSale/commit/847230a683a64441d3a0d70e8077e63355885f59))
* **merge-keeper:** accurately detect merge conflicts and eliminate false rebase prompts ([48e00ba](https://github.com/StormSale/StormSale/commit/48e00ba22b9738dbf814e7c5e06e15427223e431))
* **next-middleware:** address CodeRabbit review feedback ([5457ae1](https://github.com/StormSale/StormSale/commit/5457ae1ab929cd0d7b98ec1172c5835e3069d4ad))
* **next-middleware:** address follow-up review on handler types and wrapper benchmark ([453c54a](https://github.com/StormSale/StormSale/commit/453c54a3dcfefd25922d466fab70a3fd105a604e))
* remove browser favicon and link for custom icon upload ([e7a1d6c](https://github.com/StormSale/StormSale/commit/e7a1d6c714a8bb204692c3973caa7c0bd3a234d6))
* resolve tsc build unused locals and sanitize test tokens for gitleaks ([542c257](https://github.com/StormSale/StormSale/commit/542c257ca79e8cb21a7176e760b00a1b3d826b2c))
* **security:** ignore malware scanner and test suite in self-scan to prevent false positives ([88eb0e7](https://github.com/StormSale/StormSale/commit/88eb0e754edcae1801a5798eed6f288d7f805bd6))
* **test:** normalize relative paths dynamically across CI environments ([55b0ada](https://github.com/StormSale/StormSale/commit/55b0adaeb03798449c9a1693c0c9a7089a3c4f43))
* **tma:** resolve review suggestions for clipboard fallback, username badge, and typing ([c11d19f](https://github.com/StormSale/StormSale/commit/c11d19fb403795065c6a7d73877eecbafa72ce45))
* **ui:** address CodeRabbit review recommendations on DataTable and Cell components ([69b3dab](https://github.com/StormSale/StormSale/commit/69b3dabc1f433473cd27b06ac03b706f6431bf25))
* **ui:** lock transaction buttons for 2s to stop double-submits ([#84](https://github.com/StormSale/StormSale/issues/84)) ([#358](https://github.com/StormSale/StormSale/issues/358)) ([6f9d80a](https://github.com/StormSale/StormSale/commit/6f9d80a1dd784ef557257e65b41d2a0bbcaf6993))
* **wallet:** address CodeRabbit review on WalletConnect singleton resilience and error narrowing ([2922956](https://github.com/StormSale/StormSale/commit/2922956636d2dea99a518a412383cbfeb80a2dc6))
* **wallet:** remove unused provider and isInitializing fields from singleton ([cb40055](https://github.com/StormSale/StormSale/commit/cb40055df2ba8197f4a1f156095461083c6500c3))
* **wallet:** resolve WalletConnect double initialization error ([#2](https://github.com/StormSale/StormSale/issues/2)) ([113b6f9](https://github.com/StormSale/StormSale/commit/113b6f9035de76a8bf5887744f1313876792a554))
* **web3:** address CodeRabbit review comments on multi-asset escrow SAC allowance and validation ([9b0fbb2](https://github.com/StormSale/StormSale/commit/9b0fbb23b59f0615fafd789d0b5de2409340bfb9))
* **web3:** correct allowance parameter typing and undefined variable references ([4e1d220](https://github.com/StormSale/StormSale/commit/4e1d220e18299e1d6cf0686e3c51370ff443ab2c))
* **web3:** integrate SAC allowance approval workflow, valid StrKey contract IDs, and asset selector dropdown ([400ee36](https://github.com/StormSale/StormSale/commit/400ee36c71270bb83851856cfb3a2c772f23a03e))
* **web3:** remove duplicate claimPayoutOnChain signature in Web3ContextType ([218ccfc](https://github.com/StormSale/StormSale/commit/218ccfc4f6b230bcb0811c5673b92a95e37e96c4))
* **web3:** restore batchClaimPayoutsOnChain and registerPasskeyAccount to Web3Context ([fa3c9e3](https://github.com/StormSale/StormSale/commit/fa3c9e3a08d09bcb9db0c9fc660adcb69132b358))
* **web3:** restore batchClaimPayoutsOnChain and registerPasskeyAccount to Web3Context ([8b71a6c](https://github.com/StormSale/StormSale/commit/8b71a6ce0f5ef6afd264fb04debc863985d76cd8))
* **webhooks:** address review comments on currency fallback, active endpoint retry guard, and template docs ([6bb65a9](https://github.com/StormSale/StormSale/commit/6bb65a983a67df2d5082424d64763546ca784c69))
* **webhooks:** address review suggestions for live delivery timing and consecutive failure retry exhaustion ([a47a2dd](https://github.com/StormSale/StormSale/commit/a47a2dd06c6437dc883e1001591a5768fd5175d6))


### Features

* **advertiser:** address review feedback on security, retry engine, and accessibility ([12ab319](https://github.com/StormSale/StormSale/commit/12ab31976627fea3e363efe2b4b2a0ab74269451))
* **advertiser:** Advertiser Cohort Analysis and Customer Lifetime Value (LTV) Visualizer ([7ca9db7](https://github.com/StormSale/StormSale/commit/7ca9db77f99956c29cc57d328e13d22c0a85322c)), closes [#143](https://github.com/StormSale/StormSale/issues/143)
* **advertiser:** automated conversion postback webhook engine with retry queue ([ef050f4](https://github.com/StormSale/StormSale/commit/ef050f401a8e25721dd09f5a32a2ebf811a1e270))
* **advertiser:** automated escrow auto-refill triggers based on low-balance thresholds ([#139](https://github.com/StormSale/StormSale/issues/139)) ([27c0f53](https://github.com/StormSale/StormSale/commit/27c0f53a2b64d866836e3566ccb89209b4679f90))
* **advertiser:** implement low escrow balance notification system with persistent alerts and top-up flow ([#41](https://github.com/StormSale/StormSale/issues/41)) ([c1fc853](https://github.com/StormSale/StormSale/commit/c1fc853721820a693290cc57298921bfcc96fbf0))
* **advertiser:** implement real-time escrow monitor with low-balance alerts and refund action ([#37](https://github.com/StormSale/StormSale/issues/37)) ([76048ce](https://github.com/StormSale/StormSale/commit/76048ce05fb644a69f74fb077b5fe18a7987b489))
* **advertiser:** implement sequential token approval and escrow creation flow ([#33](https://github.com/StormSale/StormSale/issues/33)) ([b2e8086](https://github.com/StormSale/StormSale/commit/b2e8086bd6837953f1541cc95a66a0f3a7379b12))
* **advertiser:** merge contract TTL restorer ([#132](https://github.com/StormSale/StormSale/issues/132)) and escrow auto-refill triggers ([#139](https://github.com/StormSale/StormSale/issues/139)) ([029add2](https://github.com/StormSale/StormSale/commit/029add24f77a43e44f53537c389e3ea61bdc6a5b))
* **affiliate:** add encrypted tracking links and QR codes ([#365](https://github.com/StormSale/StormSale/issues/365)) ([cc39070](https://github.com/StormSale/StormSale/commit/cc3907030668a6e06278059e54299e8afa145988))
* **affiliate:** add personalized payout and UI settings with theme persistence and notification frequency controls ([4f2473d](https://github.com/StormSale/StormSale/commit/4f2473d44bb54379e53fc82898bf6c61bc7465bd))
* **affiliate:** add UTC-synced clearing period countdown timer and progress bar ([a57b53d](https://github.com/StormSale/StormSale/commit/a57b53d5baed28d0256f4ac7fece67fbac3ba806))
* **affiliate:** integrate persistent theme toggle in Affiliate portal header and mobile sidebar ([d6dd7e3](https://github.com/StormSale/StormSale/commit/d6dd7e3e51e02a4c9e3e511864a244324dbef91c))
* **affiliate:** Projected Earnings Forecast Engine ([#161](https://github.com/StormSale/StormSale/issues/161)) ([#235](https://github.com/StormSale/StormSale/issues/235)) ([75e82c7](https://github.com/StormSale/StormSale/commit/75e82c7c1e667235bbff403e4a40bcbf27acfa7a))
* **analytics:** integrate stellar.expert explorer deep-links and soroban event streaming ([#113](https://github.com/StormSale/StormSale/issues/113)) ([b1aa067](https://github.com/StormSale/StormSale/commit/b1aa067c700b19971750eca1a7902d99f3bbd67e))
* **auditor:** add interactive Merkle Tree proof visualizer for batch-settled ledger logs ([405318a](https://github.com/StormSale/StormSale/commit/405318a90875311d669fc214d51ec58964d0ebd8))
* **auditor:** add OFAC/Chainalysis sanctions screening for wallets ([248fdc8](https://github.com/StormSale/StormSale/commit/248fdc8198e2ce2afe93730f29a388016b21dcba))
* **auditor:** add transaction network risk visualizer ([2d66e96](https://github.com/StormSale/StormSale/commit/2d66e963d34b3d3fee482e6c4c17f641f03422fc))
* **auditor:** automated SOC 2 Type II audit evidence packager with h… ([#266](https://github.com/StormSale/StormSale/issues/266)) ([0539806](https://github.com/StormSale/StormSale/commit/05398069946158381a6a6f41b777e8f4cd1e67ae))
* **auditor:** GDPR / privacy-preserving IP hash rotating salt verifier ([#184](https://github.com/StormSale/StormSale/issues/184)) ([#264](https://github.com/StormSale/StormSale/issues/264)) ([ccfa22f](https://github.com/StormSale/StormSale/commit/ccfa22f79489ce019421bae690aaa63f63727807))
* **auditor:** redesign verify access console and modernize README ([b9eafbc](https://github.com/StormSale/StormSale/commit/b9eafbc83780599145c958a0093d6d1fd41b4ac4))
* **auditor:** Regulatory Compliance and Signed Audit Export Suite ([698f736](https://github.com/StormSale/StormSale/commit/698f736cd8362781ca170d431fb7b155486536bb)), closes [#59](https://github.com/StormSale/StormSale/issues/59)
* **auditor:** SOC 2 Type II audit evidence packager and hash receipts ([#188](https://github.com/StormSale/StormSale/issues/188)) ([#391](https://github.com/StormSale/StormSale/issues/391)) ([b0f0a99](https://github.com/StormSale/StormSale/commit/b0f0a99dfc7ebc4eb91f02fc7a87f63126c4b319))
* commission auto-split, tamper-evident audit ledger & multi-tenant auditor scopes ([#167](https://github.com/StormSale/StormSale/issues/167), [#182](https://github.com/StormSale/StormSale/issues/182), [#189](https://github.com/StormSale/StormSale/issues/189)) ([#379](https://github.com/StormSale/StormSale/issues/379)) ([f4ac13f](https://github.com/StormSale/StormSale/commit/f4ac13f7f7da660e821b0122e62841d0cf980c09))
* **infra:** add CSP frame-ancestors and security header verification ([21939d4](https://github.com/StormSale/StormSale/commit/21939d40bae7b500e05d6869bb7a4c58923d5523))
* **infra:** automate semantic release and changelog generation ([ca2e0e9](https://github.com/StormSale/StormSale/commit/ca2e0e9792ce5f6b8c851ea6142616e0e146c6a1))
* **infra:** configure strict security headers including HSTS, X-Frame-Options, and Permissions-Policy ([#215](https://github.com/StormSale/StormSale/issues/215)) ([b8fc54d](https://github.com/StormSale/StormSale/commit/b8fc54da0e4b65a5892017960e295047ffd60acd))
* **infra:** configure strict security headers including HSTS, X-Frame-Options, and Permissions-Policy ([#215](https://github.com/StormSale/StormSale/issues/215)) ([2d603bc](https://github.com/StormSale/StormSale/commit/2d603bc2ecb6bd0d1215c70d717c6596a9105567))
* **infra:** Dynamic Code Splitting and Vendor Chunk Optimization for < 100KB Initial Load ([#207](https://github.com/StormSale/StormSale/issues/207)) ([#236](https://github.com/StormSale/StormSale/issues/236)) ([91deb84](https://github.com/StormSale/StormSale/commit/91deb84639675cf9f8860b8e5e8add62ff4071f2))
* **infra:** implement local node and BlockDAG RPC fallback logic with automatic silent failover ([#109](https://github.com/StormSale/StormSale/issues/109)) ([0eb2393](https://github.com/StormSale/StormSale/commit/0eb239324016d1e6372c674d9a9b5470d681b4eb))
* **infra:** Local IndexedDB Cache Layer for Instant Dashboard Metric Hydration ([#237](https://github.com/StormSale/StormSale/issues/237)) ([e832e2a](https://github.com/StormSale/StormSale/commit/e832e2a24ea7bc2189f9f440ad12218a84aaba31))
* **infra:** route splitting and chunk optimization ([#99](https://github.com/StormSale/StormSale/issues/99)) ([31e1fb0](https://github.com/StormSale/StormSale/commit/31e1fb0d0f66e12bafc4426358e884b57e3e292e))
* **integration:** add Next.js referral middleware ([6a0799a](https://github.com/StormSale/StormSale/commit/6a0799abfeed8edd08098e35ca08b0199b48ac71))
* **integration:** add Zapier and Make webhook events ([4db1345](https://github.com/StormSale/StormSale/commit/4db1345e5ab7d7897312078a8e09026c9723a428))
* **integration:** Telegram Mini-App (TMA) client for affiliate browsing ([943a3b1](https://github.com/StormSale/StormSale/commit/943a3b15476a9bb8832a09342dc4edae8d735560))
* **landing:** add official community links and enforce PR target to dev branch ([2cf1864](https://github.com/StormSale/StormSale/commit/2cf1864aef86e90027a236ed142b817bda0172f2))
* **merge-keeper:** audit all open PRs with pacing and use user profile identity ([d6d358b](https://github.com/StormSale/StormSale/commit/d6d358b565b73f80c02ef074f509a6f3e69e24c9))
* require multi-sig secondary signature for refunds >$10k ([#104](https://github.com/StormSale/StormSale/issues/104)) ([13b0dfc](https://github.com/StormSale/StormSale/commit/13b0dfc02b2768b66296089d3dafaac727b11a19))
* **security:** add automated malware & supply chain defense, remove merge bot, and fix upstream regressions ([fbc093f](https://github.com/StormSale/StormSale/commit/fbc093fafb03ba365d4bd8a91e28f7beb0b444ac))
* **security:** encrypted local cache layer with automatic purge on logout ([#82](https://github.com/StormSale/StormSale/issues/82)) ([0f1affa](https://github.com/StormSale/StormSale/commit/0f1affa066d7aabc3b36fabe572510d83b2add4c))
* **security:** upgrade frontend security policy and add dependabot vulnerability monitoring ([152bc46](https://github.com/StormSale/StormSale/commit/152bc460ccf064d42977b41abaacb0f1a3436d31))
* **soroban:** implement live RPC contract calls, Freighter signing, and escrow settlement ([53ce50f](https://github.com/StormSale/StormSale/commit/53ce50f89c5dbc118d0798d7cc0699bc7c83427b))
* **stellar:** refactor frontend to native Freighter wallet and Soroban contracts ([9b3cd4c](https://github.com/StormSale/StormSale/commit/9b3cd4cc3ad50530095e7724744898bb1c04b5a6))
* **stellar:** refactor to native Freighter wallet and add Vitest test suite ([481cc56](https://github.com/StormSale/StormSale/commit/481cc56f106e3edf4f399022e42c118f8c75c5cd))
* **ui,auth:** implement skeleton loader, contextual tooltips, copy toolkit, and RBAC route guards ([1e18ea6](https://github.com/StormSale/StormSale/commit/1e18ea621823adced281b71978add5bcb7c99aa9))
* **ui:** add contextual tooltip and terminology guide (fixes [#8](https://github.com/StormSale/StormSale/issues/8)) ([25fb36d](https://github.com/StormSale/StormSale/commit/25fb36d42e4185cd3e8329dbbf0c687166b9c5b4))
* **ui:** add High-Contrast WCAG AAA accessibility theme and expand ThemeToggle ([#212](https://github.com/StormSale/StormSale/issues/212)) ([e709722](https://github.com/StormSale/StormSale/commit/e7097223515c66f94e6d9b0ebfaf1e653f5014c9)), closes [Hi#Contrast](https://github.com/Hi/issues/Contrast)
* **ui:** add universal multi-wallet support and responsive mobile navigation ([53088da](https://github.com/StormSale/StormSale/commit/53088da6d2d87f5a27ac705cf9d05bc44c3d86a0))
* **ui:** create generic DataTable component with multi-column sorting and skeleton loading (fixes [#6](https://github.com/StormSale/StormSale/issues/6)) ([dc75119](https://github.com/StormSale/StormSale/commit/dc75119ed380c4cc2638865c23d94642d40b5c12))
* unified dialog sizing, walletconnect QR modal, copy toolkit, and toast progress ([#9](https://github.com/StormSale/StormSale/issues/9), [#10](https://github.com/StormSale/StormSale/issues/10), [#11](https://github.com/StormSale/StormSale/issues/11), [#12](https://github.com/StormSale/StormSale/issues/12)) ([491e84e](https://github.com/StormSale/StormSale/commit/491e84e6126b853b7f8f780aed112ba84f9c6efb))
* unified Zod validation schemas and versioned localStorage preferences ([48a6df7](https://github.com/StormSale/StormSale/commit/48a6df7530c2df352ab43fb8c4d3266cc839c873))
* **wallet:** integrate WalletConnectProvider into App and ConnectWalletModal ([b023361](https://github.com/StormSale/StormSale/commit/b02336161331900f6445e29764602fec3dfe5c2d))
* **web3:** add multi-asset escrow support for Stellar USDC and EURC ([09af6f3](https://github.com/StormSale/StormSale/commit/09af6f3c60ce959e891488217017900816e6e6ba))
* **web3:** automated contract state archival and persistent instance TTL restorer ([#132](https://github.com/StormSale/StormSale/issues/132)) ([c52dec5](https://github.com/StormSale/StormSale/commit/c52dec5f106bf9090f4164c11218838d21ac4191))
* **web3:** implement multi-signature campaign escrow approvals via Stellar SEP-0030 ([#122](https://github.com/StormSale/StormSale/issues/122)) ([a7e4ae2](https://github.com/StormSale/StormSale/commit/a7e4ae2e82020db67d2879b7143c37c79d77d174))
* **web3:** implement stellar claimable balance support for unclaimed commission escrows ([#131](https://github.com/StormSale/StormSale/issues/131)) ([e4a3f58](https://github.com/StormSale/StormSale/commit/e4a3f589c53757f2b0a4be8d5781604270aa602f))
* **web3:** integrate ledger bridge, passkey smart signer, brand customizer, and batch claims ([c04ddfe](https://github.com/StormSale/StormSale/commit/c04ddfe221bab33056cc0c467896e8a79119837e))

All notable changes to this project are documented in this file.

The format is based on [Conventional Commits](https://www.conventionalcommits.org),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Release notes are generated automatically by
[semantic-release](https://github.com/semantic-release/semantic-release) whenever
conventional commits are merged into `main`.
