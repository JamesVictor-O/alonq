# ALONQ implementation plan

From the landing page to a live product, following `ALONQ-PRD.pdf` (v0.1). Written Thursday 19 Nov 2026.
Submission is due **Saturday 5 Dec** — 16 days.

Each step has a **Done when**. We work top to bottom; a step isn't started until the one it depends on is done.
Dates are targets, not promises. Items marked **verify** are assumptions to confirm against the Reactive or
Robinhood docs before building on them.

---

## Where we are today

| Area | State |
|---|---|
| Landing page | Done: hero, problem, solution, Reactive, closing, footer (merged to `main`). |
| `AlonqReactive` | Subscriptions per leader per token, venue filter, cooldown, callback. Batch continuation is a TODO; no cron. |
| `AlonqExecutor` | Callback auth and batching skeleton. Passes the raw token amount to vaults: no valuation, no sold fraction. No cron sweep, no way to remove a follower. |
| `AlonqVault` | Custody, rules, owner controls. `copyBuy` / `copySell` always skip (TODO). No swap, no stop-loss, no `closeAndWithdraw`, no `unfollow`. |
| `TokenRegistry` | Timelocked token list and feed freshness. No pool route; price is not scaled to USDG decimals. |
| `LeaderRegistry` | Opt-in, fee cap, listing. Not wired to Reactive. |
| `AlonqVaultFactory` | Does not exist. |
| Tests | One test file (`AlonqReactive.t.sol`), 5 tests passing. Libraries are pinned git submodules; CI runs fmt, build and tests. |
| Deployments | None, on any network. |
| App beyond landing | None of the six product screens exist. No indexer. |

### Problems found while reading the code (fixed in the steps below)

1. `vault.follow(newLeader)` changes the vault's leader, but the executor still lists the vault under the old leader. Following and unfollowing must go through the executor.
2. `vault.deposit` is `onlyOwner`, so the factory can't do the PRD's one-transaction "create + deposit + rules + follow".
3. The executor passes `amount` (token units) as `leaderNotional` for buys and as the sold fraction for sells. Both are wrong until valuation (step 2.5) lands.
4. `BatchPending` can't be continued: the reactive contract doesn't store the trade details by `tradeId`.
5. `CopyExecuted` has no `lagMs`. The lag can be derived from block timestamps in the indexer instead, which is more honest anyway, so we drop it from the event.

---

## Phase 0 · Unblock (Thu 19 Nov)

**0.1 Build and test locally.** ✅ Done 19 Nov: libraries installed as submodules at the `foundry.lock` pins, `bracket_spacing` kept in `forge fmt`, one lint warning fixed, 5/5 tests pass, CI added (`.github/workflows/ci.yml`).
Originally: run `./contracts/setup.sh`, then `forge build` and `forge test`. Fix whatever breaks against the real `reactive-lib-omni` API.
Done when: `pnpm contracts:test` is green on a clean checkout, and CI runs it on every push (GitHub Actions: Foundry + `pnpm build`).

**0.2 Accounts and funds (you).**
- A deployer key for dev and a separate one for mainnet, kept out of the repo (`.env`, never committed).
- Testnet funds: lREACT on Lasna, Base Sepolia ETH.
- Mainnet: REACT for `AlonqReactive`, ETH on Robinhood Chain for the executor's callback tank, ETH for gas, USDG for test copies ($50–100 total is enough).
- **Eligibility:** check the Stock Token issuer's restricted-jurisdiction list for Nigeria before buying any mainnet Stock Tokens (PRD §17). If it's restricted, a teammate or a test leader elsewhere has to hold the tokens.

**0.3 Fix the README status.** ✅ Done 19 Nov. It said the reactive contract is "Done, tested"; it isn't, until 0.1 passes.

---

## Phase 1 · Prove the loop (Thu 19 – Sat 21 Nov)

The riskiest unknown is the Reactive → Robinhood path itself. Prove it with the smallest possible contracts before building the full ones.

**1.1 Dev loop on Lasna + Base Sepolia.** ✅ Proven 20 Nov. A leader buy on Base Sepolia was copied by the receiver **2 seconds later** (7 Base Sepolia blocks), through Reactive Lasna:

| Hop | Chain | Transaction |
|---|---|---|
| Leader buys mock NVDA | Base Sepolia, block 60795719, 09:36:52 UTC | `0xcc303cbb46216a1d257445a721c76903eac1c035acb5169edd6ca3d934c1eb8d` |
| `react()` → callback requested (trade #1) | Lasna, block 8723715, 09:36:52 UTC | `0x8274ff4fc4c6410a95ae9ce2b7d5cf53713455c78249863a44280c3da74ceae6` |
| Callback via proxy → `SpikeCopied` (trade #1), $10 of mock NVDA bought | Base Sepolia, block 60795726, 09:36:54 UTC | `0x68a046efe33ab8d873090b739b73842373253709369c5c4e2131b356bd9e9d2c` |

**Latency, measured 20 Nov** (Base Sepolia makes a block every 0.2 s, so block counts are a finer clock than timestamps, which round to whole seconds): six trades were copied 7, 8, 6, 8, 5 and 7 blocks after the leader, i.e. **1.0–1.6 s, mean 1.37 s**. The first figure of "2 s" was timestamp rounding.

Where the time goes: Reactive has to see the leader's block, run `react()` in its next block, then relay the callback into the destination's next block. The floor is roughly one Reactive block plus one destination block; our contracts' gas use doesn't move it. Block times measured the same day: Lasna 1.07 s, Base Sepolia 0.20 s, **Reactive mainnet 0.83 s, Robinhood Chain 0.11 s**. Both mainnet chains are faster than the testnets, so **mainnet should land around 0.9–1.3 s** (to be confirmed in 1.2).

What our design does control is lag *at scale* (see 2.5 and 2.7): with self-continuing batches of 8, every extra batch waits a full extra round trip, so a leader with 40 followers would reach the last follower ~7 s after the trade. Requesting all batch callbacks in parallel from the one `react()` keeps every follower near the single-batch lag.

Contracts: `AlonqReactive` `0x5b6f9141fb42C382732D5ebEB27278A8333b3D44` (Lasna), `SpikeReceiver` `0xa884ddf40F3bb04645FbD6E68d8C97EB253fd44F` (Base Sepolia); all addresses in `contracts/deployments/spike-lasna-base-sepolia.json`.
Observed costs: one `react()` with its callback request cost the reactive contract **~0.018 lREACT**; the callback cost the receiver **~0.0000011 ETH**. Deploying `AlonqReactive` cost ~0.24 lREACT of gas.

Code: `src/dev/` (mocks, `SpikeReceiver`), `script/DeploySpike.s.sol`, `script/TradeSpike.s.sol`, runbook in [phase-1-spike.md](phase-1-spike.md), local test `test/SpikeLoop.t.sol`.
Originally: `src/dev/` (mocks, `SpikeReceiver`), `script/DeploySpike.s.sol`, `script/TradeSpike.s.sol`, runbook in [phase-1-spike.md](phase-1-spike.md). The full flow passes locally (`test/SpikeLoop.t.sol`) and the two-chain deploy simulates cleanly against the real RPCs.
Originally: Deploy a mock Stock Token, a mock Chainlink feed, a Uniswap v3 pool (mock token / mock USDG) on Base Sepolia; `AlonqReactive` on Lasna; a minimal executor + vault on Base Sepolia that swaps a fixed amount.
Done when: a `Transfer` from the pool to the test leader on Base Sepolia produces a `react()` on Lasna and a callback that swaps in the test vault, all visible on the explorers.

**1.2 Mainnet dust spike.** The same minimal loop on Reactive mainnet (1597) → Robinhood Chain (4663) with $1–2.
Done when: one real callback lands on Robinhood Chain from a real Stock Token transfer.

**1.3 Answer the PRD's open questions, using the spike.** Write the answers into this file.

Answered from the Reactive docs on 19 Nov (dev.reactive.network: origins-and-destinations, reactive-contracts, economy, callback-contracts, reactive-mainnet):
- **Robinhood Chain (4663)** is a supported origin and destination for Reactive mainnet. **Base Sepolia (84532)** is an origin and destination for Lasna. Robinhood's testnet (46630) is not supported anywhere. Mainnets and testnets can't be mixed.
- **Callback proxy:** `0x476F44b11F5C942c58f4c8E3d0300E5710743585` on both Robinhood Chain and Base Sepolia (matches the PRD).
- **Subscribing from `react()` works** ("including from inside `react()`"). So `LeaderListed` / `LeaderDelisted` events can add and remove subscriptions automatically (step 2.7). `unsubscribe` must repeat all six `subscribe` arguments exactly, or it fails silently.
- **Cron:** subscribe on `block.chainid` to the legacy system contract `0x0000000000000000000000000000000000fffFfF` (**verify** on Lasna before relying on it: the docs page quoted it with an odd number of digits). Cron1000 (every 1000 blocks, ~17 min) topic0 `0xe20b31294d84c3661ddc8f423abb9c70310d0cf172aa2714ead78029b325e3f4`; Cron100 (~2 min) `0xb49937fb8970e19fd46d48f7e3fb00d659deac0347f79cd7cb542f0fc1503c70`. Every tick is billed even if `react()` does nothing.
- **Billing:** the reactive contract pays in REACT, the callback recipient pays in the destination's native token. When reserves run out, the system contract or proxy calls `pay()` on the contract (implemented by `AbstractPayer`). **Any debt stops execution**, and reverted `react()` calls and failed callbacks are still charged. Funding via a payable constructor works; `depositTo(address)` on the system contract adds reserves. Add an external `coverDebt()` to both contracts.
- **Gas:** callbacks need at least 100,000 gas (below that they're ignored); reactive transactions are capped at 900,000.
- **Payload auth:** the first 160 bits of the payload are replaced with the requesting reactive contract's address; the destination checks it with `onlyCallbackSender`.
- **Lasna:** RPC `https://lasna-rpc.rnk.dev/`, explorer `https://lasna.reactscan.net/`, lREACT from the faucet contract `0x2afaFD298b23b62760711756088F75B7409f5967` on Base Sepolia (`request(address)`, 1 ETH → 100 lREACT, never more than 5 ETH per transaction).
- **Mainnet:** RPC `https://mainnet-rpc.rnk.dev/`, explorer `https://reactscan.net/`. How to acquire REACT isn't documented there (the site links `portal.reactive.network`). **Open.**
- **Robinhood Chain, confirmed 20 Nov** (docs.robinhood.com, Uniswap deployment docs, Robinhood's public assets API, and on-chain reads):
  - **Eligibility:** Nigeria is not a restricted jurisdiction. Prohibited: Cuba, Belarus, Iran, North Korea, Russia, Syria, Ukraine, South Sudan, Sudan, Myanmar, Venezuela; offers also restricted in the U.S., Canada, the UK and Switzerland.
  - **USDG** `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168` (decimals: read on-chain in 2.2). **WETH** `0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73`.
  - **Stock Tokens:** 203 active, all 18 decimals, list from `https://api.robinhood.com/rhj/assets`. NVDA `0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC`, TSLA `0x322F0929c4625eD5bAd873c95208D54E1c003b2d`, AAPL `0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9`, MSFT `0xe93237C50D904957Cf27E7B1133b510C669c2e74`, AMZN `0x12f190a9F9d7D37a250758b26824B97CE941bF54`, GOOGL `0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3`, META `0xc0D6457C16Cc70d6790Dd43521C899C87ce02f35`, SPY `0x117cc2133c37B721F49dE2A7a74833232B3B4C0C`, QQQ `0xD5f3879160bc7c32ebb4dC785F8a4F505888de68`.
  - **Tokens emit the standard `Transfer`** (verified on NVDA: every transfer emits `Transfer` and `TransferWithScaledUI`). Our subscription design holds. ERC-8056: balances don't rebase; `uiMultiplier()` is display-only; the feed price already includes the multiplier.
  - **Oracle pause:** each token exposes `oraclePaused()` during corporate actions (advisory). The registry checks it alongside staleness. Feeds are 24/5. Feed addresses: Chainlink's Robinhood page 404s; **open**, find before 2.2's mainnet seeding.
  - **Uniswap v4** is deployed: PoolManager `0x8366a39cc670b4001a1121b8f6a443a643e40951`, Universal Router 2.1.2 `0x204FAca1764B154221e35c0d20aBb3c525710498`, Quoter `0x8dc178efb8111bb0973dd9d722ebeff267c98f94`, StateView `0xf3334192d15450cdd385c8b70e03f9a6bd9e673b`, Permit2 `0x000000000022D473030F116dDEE9F6B43aC78BA3`. v3 addresses not found. **Decision: the swap adapter targets v4** (2.3).
  - **Where NVDA trades:** in a 2,000-second sample (2,108 transfers), the PoolManager was the 3rd-busiest counterparty; the top two and several others are unidentified contracts (likely aggregator routers, RFQ settlers such as 0x/1inch/LiFi, and Rialto). **Open for 1.2:** identify them by watching a real leader trade; the venue list must include every contract a leader's tokens arrive from.


- Can `SYSTEM.subscribe` be called from inside `react()` on Omni? If yes, `LeaderListed` events add leaders automatically; if not, `addLeader` stays an owner transaction on Reactive. **verify**
- The Cron1000 subscription (topic and system address). **verify**
- Callback billing: how the executor's ETH tank is funded and how debt is cleared (`AbstractCallback`, `coverDebt` or equivalent). **verify**
- Venues to whitelist on Robinhood Chain: Uniswap v4 PoolManager, the Universal Router, any v3 pools.
- For the first five tickers: which quote is deepest, USDG or WETH, and is the liquidity on v3 or v4? This decides the swap adapter (step 2.3).
- Confirm every address in PRD §20 against the official docs.

---

## Phase 2 · Core contracts (Sat 21 – Wed 25 Nov)

Order matters: registry and swap first, then the vault that uses them, then the factory and executor around it.

**Progress, 20 Nov:** 2.1, 2.2, 2.4–2.7 built; 2.8 unit and integration tests done (**76 tests passing**, zero warnings, all contracts well under the 24 KB size limit: vault 11.6 KB). Remaining after 2.3 (done, see below): the **deploy scripts** (2.9) and the Chainlink feed addresses. The swap adapter is behind `IAlonqSwap`; tests use `MockSwap`, which lets the pool price drift from the reference to exercise the band.

What changed from the original design while building it:
- Vaults are minimal-proxy clones; protocol settings (executor, registry, USDG, swap adapter, minimum trade) are immutables of the implementation, so no vault can be pointed elsewhere.
- Three pause modes: Active, SellsOnly (stop buys, still follow exits) and Paused.
- `onLeaderTrade` takes a `planned` argument: only the batch that reaches the planned follower count may emit `BatchPending`, so parallel batches never request duplicate continuations.
- The executor caps each vault at 350k gas inside its try/catch, so one bad vault can't starve its batch.
- The reactive contract skips the callback entirely when a leader has no followers (no fee for nothing).
- Buy exposure over the cap is a skip (as the PRD's copy-log example), not a smaller buy.
- A full batch of 8 buys uses ~1.5M gas with the mock swap (callback limit 3.2M). Re-measure with the real v4 swap in the fork tests.

**2.1 Types and rules.** Validate `Rules` on set (`copyBps ≤ 10000`, `bandBps ≤ 500`, `maxTokenBps ≤ 10000`, `closedBandBps ≤ bandBps`). Add `minTrade`. Add a `SellsOnly` pause mode (PRD §11: sells keep copying while paused, unless the follower unfollows).

**2.2 TokenRegistry.** Add the pool route per token (from 1.3). Make `price()` return the price scaled to USDG's decimals, using the feed's `decimals()`. Keep the 48h timelock and instant deactivation.
**Note the timelock:** mainnet tokens must be *proposed* at least 48h before the first mainnet copy. Deploy the mainnet registry and propose the first five tokens early in Phase 3 (or at the end of Phase 2).

**2.3 Swap adapter.** ✅ Done 20 Nov: `UniswapV4Swap` calls the v4 PoolManager directly (unlock → swap each hop → settle → take), no router or Permit2; a route is `abi.encode(PoolKey[])`. Fork-tested against Robinhood mainnet (`test/fork/`, runs when `ROBINHOOD_RPC` is set):
- **NVDA liquidity is mostly against native ETH**, not USDG (707 NVDA v4 pools; the deepest is ETH/NVDA 0.05%). Quoted on 20 Nov, $25: direct USDG/NVDA (0.3%) round trip costs 0.70%; **USDG → ETH (0.05%) → NVDA (0.05%) costs 0.26%**. At $1,000: 0.87% vs 0.58%. Default route for NVDA: through ETH, both ways. The registry keeps separate buy and sell routes, so each token can use its best path per direction; pick them per token with `quoteExactInput` before seeding mainnet.
- Pool keys used: USDG/ETH `(0x0, USDG, 500, 10, no hooks)`, ETH/NVDA `(0x0, NVDA, 500, 10, no hooks)`.
- **Real gas:** one callback copying a buy into 8 vaults used **2.22M** (limit 3.2M); 8 sells 1.39M. About 270k per vault buy against the 350k per-vault cap.
- Still open: **Chainlink feed addresses** for the Stock Tokens on Robinhood Chain (the fork test uses a mock feed at the pool price).
Originally: One small internal library or contract, `AlonqSwap`, behind an interface: `swapExactIn(tokenIn, tokenOut, amountIn, minOut, route) → amountOut`. Implement only the venue 1.3 chose (v3 `SwapRouter02` or v4 via the Universal Router). Exact-amount approvals, output always sent to the vault.

**2.4 Vault: the copy logic (PRD §11).**
- `copyBuy(token, leaderNotional, tradeId)`: skip if paused, stopped, token inactive, market closed (with `closedMode` 0), target below `minTrade`, exposure above `maxTokenBps`; otherwise swap USDG → token with `minOut` from the Chainlink price and `bandBps`. A swap that reverts on the band becomes a `PriceBand` skip.
- `copySell(token, soldFractionWad, tradeId)`: sell the same fraction of the vault's balance, `minOut` from the price and band.
- `checkStop()`: value the vault; below `stopFloor`, sell everything to USDG (band applies) and set `stopped`.
- `closeAndWithdraw()`, `unfollow()` (through the executor, see 2.6), `pause(mode)`, `resume()`.
- Every executor-facing function returns an outcome and never reverts the batch.
- Keep the `CopyExecuted` / `CopySkipped` events stable: the indexer and the app depend on them.

**2.5 Executor: valuation and batching.**
- Buys: `leaderNotional = amount × registry.price(token)`.
- Sells: `soldFraction = amount / (balanceOf(leader) + amount)`, read at callback time. (If the leader traded again in between, this is an approximation. Note it in the README.)
- Batches of 8 with try/catch per vault. **Latency:** batches run in parallel, not in sequence. `onLeaderTrade` takes a `cursor`, and AlonqReactive requests one callback per batch from the same `react()` (it knows each leader's follower count from the executor's follow/unfollow events, step 2.7). `BatchPending` stays only as a fallback for followers who joined after the count was read.
- `onCronSweep(rc, cursor)`: `checkStop()` across vaults in batches.
- Follower list per leader with O(1) removal (swap-and-pop with an index map), so `unfollow` and leader changes stay in sync with the vaults.
- ETH tank for callback billing, as found in 1.3.

**2.6 Factory.** `AlonqVaultFactory` deploys minimal-proxy vaults (OpenZeppelin `Clones`) and in one transaction: creates, pulls USDG from the user (approve or `permit` if USDG supports it), initialises with rules, deposits, and registers with the executor. The vault's `follow` / `unfollow` call the executor, which accepts calls only from vaults the factory created.

**2.7 Reactive contract.**
- **Parallel batches:** subscribe to the executor's `FollowerAdded` / `FollowerRemoved` events to keep a follower count per leader, and request `ceil(count / 8)` callbacks (cursor 0, 8, 16, …) from one `react()`. Measure the gas per `requestCallbackV_1_0` against the 900,000 reactive gas cap to set how many batches one `react()` can fan out (expect ~8 → 64 followers in one round trip); above that, fall back to `BatchPending`.
- Store `{leader, token, isBuy, amount}` by `tradeId` so `BatchPending(tradeId, leader, nextCursor)` can re-send the same trade with the next cursor.
- Cron subscription → `onCronSweep` callback.
- Leader add/remove: from `LeaderRegistry` events if 1.3 says subscribing from `react()` works; otherwise owner transactions, plus `removeLeader` (unsubscribe).
- Venue management (`setVenue`), owner-only.

**2.8 Tests.**
- Unit tests per contract, including every skip reason and every rules boundary.
- An integration test: mock system contract → `AlonqReactive` → executor → vaults → mock pool, covering a buy, a sell, a band skip, an exposure skip, a market-closed skip, a stop-loss and a 20-vault leader that needs `BatchPending`.
- Fork tests against Robinhood mainnet with the real pools and feeds from 1.3.
- Invariants: the owner can always withdraw everything; the executor can never move funds out of a vault except into a swap whose output returns to the vault.

**2.9 Deploy scripts.** ✅ Dev system live 20 Nov on Base Sepolia + Lasna (addresses in `contracts/deployments/dev-base-sepolia-lasna.json` and `dev-vaults.json`). End-to-end on live networks, with no manual step after deploy:
- The leader listed; **Reactive subscribed to their trades by itself** (from `LeaderListed`) and learned the 2 followers (from `FollowerCountChanged`) within ~3 s.
- Leader bought $300 NVDA → **both vaults copied $25 in 1.0 s**, one callback (`0xaf3135a9…8c7f`).
- Leader sold half → **both vaults sold exactly half in 1.4 s** (`0xea72443a…5ab4`).
- Pool pushed 0.8% above the reference → **vault A (1% band) copied, vault B (0.5% band) skipped with PriceBand**, same callback, 1.0 s (`0xc54c85a2…5e03`).
- Fees for the whole run (1 listing, 2 follows, 4 trades): 0.135 lREACT (~0.019 per event handled) and 0.0000093 ETH of callbacks.
- Found and fixed a bug in `DevSetup` (not in the contracts): `Rules memory b = a` aliased the struct, so both vaults got the 0.5% band; vault A was reset with `setRules`.

Built:  `DeployBase` (shared two-chain core deploy with reactive-address prediction), `DeployDev` (Base Sepolia + Lasna with mocks), `DevSetup` (leader lists, two follower vaults), `DevTrade` (buy, sell, pump/calm the pool, refresh feeds). Runbook: [dev-deployment.md](dev-deployment.md). The full deploy simulates cleanly against the real RPCs (≈1.44 lREACT and ≈0.0022 Base Sepolia ETH including funding). Also added: `TokenRegistry` takes an initial token list at deployment (active immediately; later changes keep the 48h timelock), and owner/deployer `withdrawFees` on `AlonqReactive` and `AlonqExecutor` so spare REACT/ETH can be recovered. Cron emitter `0x…00fffFfF` confirmed to exist on Lasna. Mainnet script waits on the Chainlink feed addresses.
Originally: `forge script` for dev (Lasna + Base Sepolia) and mainnet (1597 + 4663), writing `contracts/deployments/<network>.json`. The web app reads its addresses from these files (replacing the `NEXT_PUBLIC_*` address variables), and ABIs are generated from the build (`wagmi generate`).

Done when (Phase 2): the full loop runs on Lasna + Base Sepolia with the real contracts — buy, sell, each skip type, stop-loss — and all tests are green.

---

## Phase 3 · Mainnet (Wed 25 – Fri 27 Nov)

**3.1 Deploy** `TokenRegistry` first and propose the first five tokens (48h timelock). Then the executor, factory, vault implementation, `LeaderRegistry` and `AlonqReactive`. Verify every contract on its explorer.
**3.2 Fund** the REACT and ETH tanks.
**3.3 Leaders.** Register 3 leaders (real people, outside restricted jurisdictions). Subscriptions go live.
**3.4 First copies.** Follower vaults with $5–20. Watch the first real callbacks.
Done when: a leader's real trade produces a `CopyExecuted` in a follower vault on Robinhood Chain, with both transactions linked in the README's Proof table.

**3.5 Capture a market-closed skip on the weekend of 28–29 Nov.** Chainlink's equity feeds are 24/5, so a "market closed" skip can only be produced on a weekend, and 5 Dec is a Saturday (too late). Have a leader trade on Saturday 28 Nov.

---

## Phase 4 · Indexer (Thu 26 – Sat 28 Nov)

**4.1 Choose Envio HyperIndex or Ponder** — whichever supports chain 4663 on day one (PRD §14). Prefer Ponder if both work: it's TypeScript and runs on any Node host.
**4.2 Index:** vaults, rules, deposits and withdrawals, `CopyExecuted` / `CopySkipped`, `StopTriggered`, leader registry events, executor batches, leaders' Stock Token transfers, Uniswap swaps (for prices). Link each copy to its leader trade by `tradeId`, and to the Reactive transactions where possible.
**4.3 Derived data:** leader 7/30/90-day return, max drawdown, trade count, stocks traded; vault value, P&L and copy gap; lag (block timestamp of copy − block timestamp of leader trade); skip counts by reason.
**4.4 Host it** (Railway, Render or Fly) with a read-only GraphQL or REST API.
Done when: the API returns a leader's stats and a vault's copy log built only from chain data.

*Status (20 Nov), trader data done:* `apps/indexer` (Ponder 0.18) indexes real Robinhood Chain Stock Token trades. Markets come from Robinhood's official asset API (204 tokens) and pool-ID probing (232 Uniswap v4 pools across 105 tokens, ETH and USDG quoted). Each swap becomes a USD trade for the transaction sender, with mid and next-block prices. Its API serves the web app's `IndexerSource` with the same stats code, and the web app now uses real wallets by default. Measured volume: ~5,000 Stock Token swaps per 100k blocks, so the default window is 30 days (a full-history backfill needs a dedicated RPC). Still to do: vault events (`CopyExecuted` / `CopySkipped`, deposits) for the dashboard and copy log, and follower counts once the executor is on mainnet.

---

## Phase 5 · Product app (Sat 28 Nov – Wed 2 Dec)

Routes in `apps/web`, built in demo-priority order. Each screen uses the landing page's brand system (tokens, fonts, `Kicker`, no gradients or shadows).

**5.1 App shell and data layer.** `/app` layout, wallet connect (RainbowKit, already configured; add the region check and one-time risk notice), TanStack Query hooks against the indexer, generated contract hooks. A real `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` (removes today's console noise).
**5.2 Vault dashboard (`/app/vault`).** Value, P&L, copy gap, positions, and the copy log with the PRD §13 wording, lag and explorer links. Pause, resume, close and withdraw. *The demo's centrepiece.*
**5.3 Copy setup (sheet from a leader).** Amount (minimum $20, ETH gas note), rules as editable sentences with defaults (10% up to $25, band 1%, 40% per stock, stop at −20%, market closed: skip), review and sign: one factory transaction, plus an approval if needed.
*Status (19 Nov):* the follow flow is live at `/app`: connect → network → eligibility (geo header + attestation) → leader → deposit (balances, gas note, testnet USDG mint) → rules as sentences → review and sign. `AlonqVaultFactory.createVaultWithPermit` makes it one signature plus one transaction where USDG supports EIP-2612; otherwise the app falls back to an exact approval plus `createVault`. Tested end to end in a browser against a Base Sepolia fork. The live dev factory predates the permit path, so it uses the fallback until the next dev redeploy.

**5.4 Discover (`/app/leaders`).** Leader cards ranked by 30-day return; sort and filter. Indexer numbers only.
**5.5 Leader profile (`/app/leaders/[address]`).** Equity curve, holdings, trade history with links, fee, and the "$100 copied for 30 days" figure. For the hackathon, compute it by replaying the leader's indexed trades through the default rules with historical prices; a full oracle-round backtest is v1.
**5.6 Status (`/status`).** Reactive contract and executor balances, last callback, median lag, open debt. Public.
**5.7 Leader studio (`/app/studio`).** Opt in, name, X handle, fee (0 during the hackathon), followers and capital following, with the "leaders never touch follower funds" notice.
**5.8 Landing page links.** "Launch app" and "Start following" → `/app`; "Become a leader" → `/app/studio`; footer Docs → the README or a docs page; real X and buildathon URLs.

Done when: a new user can go from the landing page to a funded, following vault, then watch a real copy land in their copy log, without help.

---

## Phase 6 · Proof and story (Thu 3 – Fri 4 Dec)

Both are weekdays, so stock feeds are live.

**6.1 Proof.** Demo leaders trade through both sessions until there are 20+ real callbacks. Produce at least one of each main skip: price band (a follower with a tight band), exposure (a low per-stock cap), market closed (captured in 3.5), plus a stop-loss. Every hash goes into the README's Proof table.
**6.2 README.** Fill in deployments, proof transactions, the architecture diagram, how to run, contract list, and an honest Status table.
**6.3 Video, under 3 minutes**, following the PRD §18 script. Use the landing page's film modal for it (`public/media/alonq-story.mp4`).
**6.4 Metrics check** against PRD §16: 20+ mainnet callbacks, median lag under 3s, each skip type shown, 3 leaders and 5+ follower vaults, zero manual steps.

## Phase 7 · Submit (Sat 5 Dec)

DoraHacks submission: public repo (history starts after 5 Nov), README, deployed addresses, transaction hashes, video, track **Set It and Forget It**.

---

## If we fall behind, cut in this order

1. Leader studio → a registry form only.
2. "$100 for 30 days" → hide it rather than show a weak number.
3. Status page → a minimal balances-and-last-callback card.
4. Cron stop-loss sweep → stop-loss checked on copies only (state it in the README).
5. Multi-batch continuation → tested, but the demo stays under one batch (≤ 8 vaults per leader).

Never cut: the price band, the official-token list, owner withdrawals, the copy log with reasons, and real mainnet callbacks. These are the product.

## Needs your decision or action

- Eligibility check for holding Stock Tokens from Nigeria (Phase 0).
- Keys and funding for dev and mainnet (Phase 0).
- Three real leaders and five real followers for the demo (Phase 3, Phase 6).
- Indexer and app hosting accounts (Phase 4, Phase 5): Vercel for the app; Railway, Render or Fly for the indexer.
- WalletConnect project ID; the real X account and buildathon URLs for the footer.
