<p align="center">
  <img src="apps/web/public/brand/alonq-lockup-light.svg" alt="ALONQ" height="84">
</p>

<h3 align="center">Keyless copy trading for tokenized stocks</h3>

<p align="center">
  Follow a trader on Robinhood Chain from a vault you own.<br>
  Reactive Network sees their Stock Token trades and your vault copies them within seconds,<br>
  checked against the real stock price. No keys handed over. No server in the money path.
</p>

<p align="center">
  <a href="#demo">Demo</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#why-reactive">Why Reactive</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#deployments">Deployments</a> ·
  <a href="#getting-started">Run it</a>
</p>

<p align="center">
  <b>Reactive Omni Buildathon</b> · Track: <b>Set It and Forget It</b> · Chains: <b>Reactive Network (1597)</b> → <b>Robinhood Chain (4663)</b>
</p>

---

## TL;DR

| | |
|---|---|
| **What** | Copy trading for Robinhood Stock Tokens (TSLA, NVDA, AAPL…), executed onchain from a vault each follower owns. |
| **Problem** | Copy trading today means handing your funds to a platform or your keys to a bot, getting worse prices than the trader you copy, and trusting that trader not to dump on you. Tokenized stocks add fake tickers and frozen weekend prices. |
| **Solution** | A reactive contract on Reactive Network subscribes to a leader's Stock Token transfers on Robinhood Chain. When the leader trades, it calls back into each follower's vault, which copies the trade at the follower's size, but only within rules enforced in Solidity: a Chainlink price band, size and exposure caps, market-hours handling and a stop-loss. |
| **Why it matters** | The watching and the triggering both happen onchain. Nobody holds a key that can move a follower's funds, and every copy or skip is logged with a reason anyone can verify. |
| **Why Reactive** | Without Reactive, copying needs an always-on bot holding permission to trade every follower's account. That bot is exactly the custody risk users complain about. Reactive replaces it. |

---

## Demo

| | |
|---|---|
| Demo video | [youtu.be/kZMH9HWaeBY](https://youtu.be/kZMH9HWaeBY) |
| Live app (testnet) | [alonq.xyz](https://alonq.xyz) |
| Leader studio: make the testnet leader trade, then watch the copies | [alonq.xyz/app/studio](https://alonq.xyz/app/studio) |
| Reactive contract, live on Reactscan | [lasna.reactscan.net/address/0x81Fc…9E22](https://lasna.reactscan.net/address/0x81FcAC14cD9145A288D75249FE418c8B51399E22) |
| Source code | [github.com/JamesVictor-O/alonq](https://github.com/JamesVictor-O/alonq) |
| X (Twitter) | [@usealonq](https://x.com/usealonq) |

> Every claim in this README about onchain behaviour links to a contract, a test or a transaction in [Deployments](#deployments) and [Proof of execution](#proof-of-execution).

---

## The problem

Copy trading is a proven behaviour. eToro built a public company on it, Dub raised a $30M Series A copying public portfolios, and Bybit, Bitget, Binance and OKX all run copy desks. Onchain, GMGN, Axiom, Copin and Coinpilot copy memecoin and perp traders. The same three problems show up everywhere.

**1. You give up custody or keys.**
Exchange copy trading keeps your money on the exchange. Hyperliquid vaults pool it with the leader's. Telegram and terminal bots hold trading keys and run copies on their own servers. Even "non-custodial" tools ask for an API key that can trade your account.

**2. Followers get worse prices than the leader.**
A follower's order is placed only after the leader's fill is detected, so in a fast market it lands at a worse price. Leaders can also trade ahead of followers, or sell into the buying their followers create.

**3. Tokenized stocks add risks no copy tool handles.**
- **Fake tickers:** many tokens on Robinhood Chain share a stock's name or image. A bot that blindly mirrors an "NVDA" buy can buy a meme.
- **Market hours:** the underlying stocks don't trade on weekends. Chainlink's 24/5 feeds hold their last price while onchain pools keep moving.
- **Corporate actions:** dividends and splits change each token's multiplier, and feeds can pause around them.

**The gap:** no product lets you copy onchain Stock Tokens while keeping custody in your own vault, with every copy enforced against a real reference price and no company server able to act on your funds.

---

## The solution

ALONQ gives each follower a **personal vault** and turns copy trading into an **event-driven onchain loop**.

<a id="how-it-works"></a>

### How it works

1. **The leader trades normally.** They swap USDG for NVDA on Uniswap from their own wallet. Nothing changes for them.
2. **Reactive notices.** The NVDA token emits `Transfer(PoolManager → leader)`. `AlonqReactive` is subscribed to every Stock Token `Transfer` into or out of a followed leader's wallet and runs `react()`.
3. **It checks it was a trade.** Only official Stock Tokens count, and only when the same transaction swapped that token, in the same direction, in one of its Uniswap v4 pools: `AlonqReactive` also watches those pools' `Swap` events. Tokens in with a buy swap is a buy; out with a sell swap is a sell, sized at most at what the pool swapped. Anything else, such as a gift, a wallet move or a liquidity change, is logged as `TransferIgnored` and never copied. Every transfer, trade or not, also updates the contract's record of the leader's position, so a sell's size (the share of the position sold) is fixed here, at detection. See [Trade identification](#trade-identification).
4. **It calls back.** Reactive delivers a callback to `AlonqExecutor` on Robinhood Chain through the official callback proxy.
5. **Each vault decides for itself.** The executor walks the leader's followers. Each `AlonqVault` sizes the copy, checks its owner's rules and swaps with a minimum output set from the Chainlink price.
6. **Everything is explained.** The vault emits `CopyExecuted` or `CopySkipped(reason)`. The app shows *"Copied · Bought NVDA · 1.2s after leader"* or *"Skipped · pool 1.6% above the NVDA price, your limit is 1%."*

### What a follower controls

| Rule | Example | Enforced in |
|---|---|---|
| Copy size | Copy 10% of each trade, up to $25 | `AlonqVault` |
| Price band | Skip if the pool is more than 1% away from the Chainlink price | swap `minOut` |
| Exposure cap | Never hold more than 40% in one stock | `AlonqVault` |
| Stop-loss | Sell everything to USDG if the vault falls below $80 | `AlonqVault` + cron sweep |
| Market closed | Skip while the stock market is closed | feed freshness check |
| Exit | Withdraw any token at any time | owner-only, no lock-up |

### Why the price band stops leaders dumping on followers

On a memecoin, the "price" is whatever the pool says, so a leader can pump it, let followers buy the top, and sell into them. **A Stock Token has an outside reference: the real share price from Chainlink, which no onchain trader can move.** If a leader pushes the pool 3% above NVDA, follower buys fail the band and are logged as skips. This is why ALONQ starts with stocks.

<a id="trade-guard"></a>

### The Trade Guard

Reactive watches the market activity. ALONQ watches the conditions under which that activity is safe to follow.

Every leader trade Reactive delivers goes through the same deterministic policy inside each follower's vault, in a fixed order, before anything is swapped. The first check that fails is the skip reason, so the reason alone tells you which checks passed:

| # | Check | Source | Fails as |
|---|---|---|---|
| 1 | **Token identity**: the official Stock Token contract (buys; a delisted token can still be sold) | `TokenRegistry`, 48h timelock to add | `NotListed` |
| 2 | **Asset state**: the token itself isn't paused; for buys, the asset isn't `CLOSING_ONLY` or `HALTED`, and the stock-safety monitor has reported recently | The token's `paused()`; `TokenRegistry` restrictions and heartbeat | `TokenPaused` · `ClosingOnly` · `Halted` · `MonitorStale` |
| 3 | **Reference price**: sequencer up, oracle not paused, no multiplier change within 24h (or one the feed hasn't caught up with), a sane price, fresh or a valid held price | Chainlink feed and sequencer feed; the token's `oraclePaused()`, `newUIMultiplier()`, `effectiveAt()` | `SequencerDown` · `CorporateAction` · `MultiplierChange` · `BadPrice` · `StalePrice` |
| 4 | **Follower rules**: copy size, per-trade cap, stock limit (the copy is reduced to fit, and skipped only if what's left is under the minimum), cash | The vault's rules | `TooSmall` · `PerTradeCap` · `StockLimit` · `NoCash` · `LeaderTradeSmall` |
| 5 | **Execution price**: the pool within the follower's band of the Chainlink price, enforced inside the swap | `minOut` | `PriceGuard` |

`TokenRegistry.quote(token)` returns every condition in checks 1–3 in one read, so the app's per-stock status and the vault's decision can't disagree.

**Restrictions block new buys and nothing else.** A `CLOSING_ONLY` or `HALTED` asset can still be sold, by a copied sell, the stop-loss or the owner's exit, as long as the token can move and the price checks pass. No restriction ever liquidates a position.

**The stock-safety monitor** ([`apps/indexer/scripts/stock-monitor.ts`](apps/indexer/scripts/stock-monitor.ts)) reads Robinhood's asset API (asset status, whole-share trading capability per session, pending multipliers) and mirrors it into the registry. An inactive asset, or one untradable in every session, is `HALTED`. A session restriction, a pending multiplier, a missing or unknown field, or a token the API no longer lists is `CLOSING_ONLY`. Its key is deliberately weak:

- It can restrict a listed token, clear **its own** restriction, and post a heartbeat. Nothing else: it can't list tokens, change rules, trade, withdraw, touch a vault, or clear a restriction from another source.
- Sources are independent. The owner's manual restriction and the monitor's are stored separately and the most restrictive applies. Conditions the chain already knows (token paused, oracle paused, multiplier change) are read live and can't be cleared by any key.
- It fails safe. Each heartbeat carries the API data's time, not the time the monitor ran. The API body has no timestamp and is served through a CDN, so the monitor dates the data from the response's `Age` and `Date` headers. A cached response it can't date, malformed headers, data older than `MAX_DATA_AGE` (default 10 minutes), a mostly malformed response, or any failed transaction means no heartbeat. If none is newer than `maxMonitorAge` (default 1 hour), vaults refuse new buys until it reports again. Sells carry on.
- It fails closed per token. A token the API omits, lists twice (`DUPLICATE_ENTRY`) or describes in an unexpected shape (`MALFORMED`) is `CLOSING_ONLY`, and so is a restriction in any trading session, including sessions the policy doesn't know yet. One bad entry doesn't stop the others.
- Every restriction and clearance emits `RestrictionSet` / `RestrictionCleared` with the token, source, status, reason and sender.

**The owner's override.** The owner can rotate the monitor key at any time, so a lost or compromised key is replaced in one transaction. The old key is revoked at once, and the new key inherits the monitor's restrictions and can clear them. That means the owner can also clear monitor restrictions by rotating to a key it holds. It's deliberate (no timelock, so recovery is fast) and auditable: `MonitorChanged(previous, monitor)`, then `RestrictionCleared` with `source = Monitor` and `by` = the new key. The owner can never remove the monitor, turn off its freshness check, or renounce ownership (which would leave a lost key unreplaceable).

**Known limitation.** The token's own pause and multiplier state are read with `try`: a token without those methods reads as unpaused with no multiplier change. Every official Stock Token has them (checked against the deployed implementation), and a new token can only be listed after the 48-hour timelock.

**When a sale can't run.** Copied sells that are blocked are logged as `Skipped` with their trade. Vault sales with no leader trade behind them (the stop-loss, a sweep retrying an owed sell, an owner's close) are logged as `Skipped` with trade ID 0 and no origin transaction, and the app shows them as "Couldn't sell", not as skipped copies. A close that can't sell or send a token (a paused token) leaves it in the vault (`WithdrawFailed`) and still withdraws everything else.

---

<a id="why-reactive"></a>

## Why Reactive Network

Reactive isn't an add-on here. It *is* the copy engine.

| Without Reactive | With Reactive |
|---|---|
| A bot polls the chain for the leader's trades | `AlonqReactive` subscribes to the exact event and runs only when it happens |
| The bot holds keys or API permissions for every follower | The callback can only call `AlonqExecutor`, which can only call vault functions bounded by each owner's rules |
| If the server is down or compromised, copies stop or worse | Detection and triggering are onchain, verifiable on Reactscan |
| Users trust a company's backend | Users can read the contracts and the transaction trail |

### Reactive features used

| Feature | Where | Purpose |
|---|---|---|
| **Filtered event subscriptions** | `AlonqReactive._onFollowers()` | When a leader gets their first follower (`FollowerCountChanged` from the executor), exactly two subscriptions: `Transfer` from any contract with `topic1 = leader` (sent) and with `topic2 = leader` (received). Both are removed when the last follower leaves. |
| **`react()` logic** | `AlonqReactive.react()` | Official-token filter, trades proved by a same-transaction v4 `Swap` in a registered pool (in either order, sized at most at what the pool swapped), `TransferIgnored` for non-trades, each origin log applied once, a running record of each leader's position (seeded by the executor's `LeaderPosition` snapshot) that fixes each sell's fraction at detection, trade IDs, parallel fan-out. |
| **Cross-chain callbacks** | `requestCallbackV_1_0` → `AlonqExecutor.onLeaderTrade()` | Executes the copy on Robinhood Chain. |
| **Callback authentication** | `AbstractCallback` (`onlyServiceProvider`, `onlyCallbackSender`) | Only the Robinhood callback proxy, carrying the ALONQ reactive contract's address, can trigger copies. |
| **Self-continuation** | `BatchPending` event → new callback | When a leader has more followers than fit in one callback, the executor emits an event Reactive listens to, and the next batch fires automatically. |
| **Cron** | Cron subscription set at deployment | Stop-loss sweeps, and retries of sells a vault still owes, even when no leader trades. |
| **Omni speed** | ~1s blocks, instant finality | Detection and the callback request happen in seconds. On the testnet (Lasna to Base Sepolia), copies landed 3–12 blocks (6–24 s) after the leader ([proof](#proof-of-execution)). Robinhood mainnet isn't measured yet. |

<a id="reactive-walkthrough"></a>

### How ALONQ uses Reactive, step by step

Each step names the code that does it and where to see it happen onchain ([Deployments](#deployments), [Proof of execution](#proof-of-execution)).

**1. Deploy: the reactive contract subscribes to the executor.**
- [`AlonqReactive`'s constructor](contracts/src/AlonqReactive.sol#L178-L185) calls `SYSTEM.subscribe` on the system contract (`0x…8888`). It subscribes to four `AlonqExecutor` events on the destination chain: `FollowerCountChanged`, `LeaderPosition`, `BatchPending` and `SweepPending`.
- Optionally, it also subscribes to a Reactive cron topic.
- From then on, executor events come back to the reactive contract as `react()` calls. No server relays them.
- See the [subscriptions tab](https://lasna.reactscan.net/address/0x51dc09F54B39cb69AD2F5a660d9819E7FCc2c8fd?screen=subscriptions).

**2. A follower joins: subscriptions are added at runtime.**
- Creating a vault ([`AlonqVaultFactory`](contracts/src/AlonqVaultFactory.sol)) registers it with the executor, which emits `FollowerCountChanged(leader, count)` ([`AlonqExecutor.sol#L167`](contracts/src/AlonqExecutor.sol#L167)).
- `react()` routes that event to [`_onFollowers`](contracts/src/AlonqReactive.sol#L423). On the leader's first follower, [`_subLeader`](contracts/src/AlonqReactive.sol#L438) adds two filtered subscriptions: `Transfer` from any contract with `topic1 = leader` (tokens out) and with `topic2 = leader` (tokens in).
- When the last follower leaves, it removes exactly those two.
- So the network only delivers logs about followed leaders, and nobody polls.

**3. The leader trades: `react()` decides.** [`react()`](contracts/src/AlonqReactive.sol#L196) runs in Reactive's ReactVM for each matching log:
- It checks the token against the official list.
- It checks that the same transaction contains a same-direction `Swap` in a registered pool ([`_onTransfer`](contracts/src/AlonqReactive.sol#L272), [`_onSwap`](contracts/src/AlonqReactive.sol#L245)). [`setPools`](contracts/src/AlonqReactive.sol#L469) adds one subscription per pool.
- It caps the amount at what the pools swapped ([`_confirm`](contracts/src/AlonqReactive.sol#L328)) and applies each origin log once.
- It fixes a sell's fraction from its own record of the leader's position.
- It gives the trade an id ([`_trade`](contracts/src/AlonqReactive.sol#L381)).

Transfers that aren't trades emit `TransferIgnored` instead. Every run shows under [reactive executions](https://lasna.reactscan.net/address/0x51dc09F54B39cb69AD2F5a660d9819E7FCc2c8fd?screen=reactive_executions).

**4. Fan-out: parallel cross-chain callbacks.** `_trade` splits the leader's followers into batches of 4 and requests up to 8 callbacks at once (`MAX_FANOUT`), each through [`_callback`](contracts/src/AlonqReactive.sol#L404) → `SYSTEM.requestCallbackV_1_0({chainId, recipient: executor, gasLimit, payload})`. The gas limit is sized for the vaults that batch reaches (`callbackGas`, from [`AlonqGas`](contracts/src/libraries/AlonqGas.sol)). See the [callbacks tab](https://lasna.reactscan.net/address/0x51dc09F54B39cb69AD2F5a660d9819E7FCc2c8fd?screen=callbacks).

**5. Delivery: authenticated on the destination.**
- Reactive's signer sends the callback to the callback proxy (`0x476F…3585`), which calls [`AlonqExecutor.onLeaderTrade`](contracts/src/AlonqExecutor.sol#L198).
- That function has two guards from Reactive's library:
  - `onlyServiceProvider`: the caller is the callback proxy.
  - `onlyCallbackSender(rc)`: the reactive contract that requested the callback is ALONQ's. Reactive overwrites the first argument with the requester's address, so a forged payload can't claim to be ALONQ.
- Anything else reverts ([`AbstractCallback`](contracts/lib/reactive-lib-omni/src/base/AbstractCallback.sol)).
- In the proof table, every callback transaction is `from` Reactive's signer and `to` the proxy.

**6. Execution: each vault decides for itself.**
- The executor walks its batch of followers.
- Each vault gets a fixed gas budget inside `try/catch`, so one failure can't block the others.
- Each copy is recorded once per vault, keyed by the leader's transaction and log index.
- The vault applies its owner's rules and either swaps (`Copied`) or logs why it didn't (`Skipped(reason)`).
- The executor ends with `TradeProcessed`, which references the leader's transaction.

**7. Self-continuation: more followers than one round fits.** If followers remain after the planned batches, the executor emits `BatchPending(tradeId, leader, nextCursor)` ([`#L218`](contracts/src/AlonqExecutor.sol#L218)). The reactive contract is subscribed to that event (step 1), so it requests the next callback. The trade keeps going through followers with no server involved. If a continuation is lost, the operator can call [`requestBatch`](contracts/src/AlonqExecutor.sol#L254), which never copies anyone twice.

**8. Cron: work that happens when nobody trades.**
- A cron tick reaches `react()` and requests [`onCronSweep`](contracts/src/AlonqExecutor.sol#L222).
- The sweep checks every vault's stop-loss and retries sells a vault still owes, 4 vaults per callback.
- It continues through `SweepPending` the same way as step 7.

**9. Funding: what keeps it running.**
- The reactive contract pays for `react()` in REACT, and the executor pays for callbacks on the destination chain.
- Any debt stops execution.
- Both expose `funding()` and `coverDebt()`, and the app's [health view](apps/web/src/lib/infra-health.ts) reads them, along with the indexer's pending batches and failed copies.

**What stays out of Reactive's hands.** A callback can only call `onLeaderTrade` and `onCronSweep`, and those can only call vault functions bounded by the owner's rules and rolling limits. Nothing can name a recipient or withdraw. [If the callback path is compromised](#if-the-callback-path-is-compromised) gives the worst case.

---

<a id="architecture"></a>

## Architecture

```mermaid
flowchart LR
  subgraph RH1["Robinhood Chain · 4663 (origin)"]
    L["Leader wallet"] -->|"swap on Uniswap"| T["Stock Token<br/>Transfer(PoolManager → leader)"]
    EX2["AlonqExecutor<br/>BatchPending"]
  end
  subgraph RN["Reactive Network · 1597"]
    R["AlonqReactive<br/>react(): token · swap proof · tradeId"]
  end
  subgraph RH2["Robinhood Chain · 4663 (destination)"]
    P["Callback proxy<br/>0x476F…3585"] --> EX["AlonqExecutor<br/>auth · batch"]
    EX --> V1["AlonqVault (you)"]
    EX --> V2["AlonqVault (follower)"]
    EX --> V3["AlonqVault (follower)"]
    V1 --> U["Uniswap pool"]
    V1 -.->|"price band"| C["Chainlink feed"]
    TR["TokenRegistry<br/>official tokens + feeds"] -.-> V1
  end
  T -->|"subscription"| R
  EX2 -->|"subscription"| R
  R -->|"requestCallbackV_1_0"| P
```

### Lifecycle of one copy

```mermaid
sequenceDiagram
  autonumber
  participant Leader
  participant Token as Stock Token (RH)
  participant RC as AlonqReactive (Reactive)
  participant Proxy as Callback proxy (RH)
  participant Exec as AlonqExecutor (RH)
  participant Vault as AlonqVault (RH)
  participant Pool as Uniswap + Chainlink
  Leader->>Pool: swap USDG → NVDA
  Pool->>Token: Transfer(PoolManager → leader)
  Token-->>RC: subscribed log delivered
  RC->>RC: official token? same-direction Swap in this transaction?
  RC->>Proxy: requestCallbackV_1_0(onLeaderTrade)
  Proxy->>Exec: onLeaderTrade(rc, leader, NVDA, buy, amount, id, cursor)
  Exec->>Vault: copyBuy(NVDA, notional, id)
  Vault->>Pool: read price, swap with minOut from band
  alt within rules
    Vault-->>Vault: emit CopyExecuted
  else outside rules
    Vault-->>Vault: emit CopySkipped(reason)
  end
  Exec-->>RC: BatchPending(id, nextCursor) if more followers
```

### Design decisions

| Decision | Why |
|---|---|
| **Identify the leader from Stock Token `Transfer` events, not from `Swap` or `tx.from`** | A v4 `Swap` names the router as its `sender`, and `tx.from` is often a bot operator, a bundler or a relayer (measured below). The wallet whose tokens move is the trader. |
| **A swap proves a trade, not the counterparty** | A transfer alone doesn't prove a swap happened, and routers vary. Requiring a same-direction `Swap` in a registered pool of the token, in the same transaction, stops gifts, wallet moves and liquidity changes from looking like trades, and lets any router through; see [Trade identification](#trade-identification). |
| **Size copies from the Chainlink price, not the leader's fill** | A buy's notional is the tokens the leader received times the feed price. A leader can't inflate the copy by filling at a bad price in a thin pool, and the venue's fill price is never trusted. |
| **One vault per follower, not a pooled vault** | Custody stays with the user, and every rule is per person. |
| **Price band on the executed swap (`minOut`), not on a quote** | The protection is enforced by the swap itself, so it can't be bypassed between quote and execution. |
| **try/catch per vault, batched with a cursor** | One broken vault can't block other followers, and large followings continue through self-continuation. |
| **Stocks first, any-asset later** | Stocks have an external reference price that makes the guards meaningful, and Reactive's ~1s latency is fine against real share prices but loses the millisecond race on memecoins. |

<a id="trade-identification"></a>

### Trade identification

A Stock Token `Transfer` can be a swap, a liquidity deposit or withdrawal, a payment to a router, a gift, or one leg of someone else's arbitrage. The copy engine copies only what it can prove was a swap, and skips everything else.

**The copy engine's rule** (`AlonqReactive`, tested in [`TradeIdentification.t.sol`](contracts/test/TradeIdentification.t.sol))

| Question | Rule |
|---|---|
| Who is the leader? | The followed wallet whose Stock Token moved: never `tx.from` or the swap's `sender`, so routers that deliver to another wallet are handled. |
| Which token? | An official Stock Token (the registry's list). |
| Is it a trade? | Only if the same transaction swapped that token, in the same direction, in a registered Uniswap v4 pool (`setPools`, every pool of each listed token: `pnpm stock-pools`). The swap is the proof, so any router qualifies and liquidity changes, gifts, wallet moves, mints and burns never do. The swap and the leader's transfer are paired in either order. |
| Which way? | Tokens into the leader with a buy swap is a buy; out with a sell swap is a sell. A transfer against a swap in the other direction isn't a trade. |
| How much? | The leader's transfer, capped at what the pools swapped in that transaction, so a router's fee or refund can't inflate it. |
| How are repeats avoided? | Each origin log is applied once (a re-delivered log doesn't move the position record or trade again); one trade per (transaction, leader, token, side); and the executor copies each origin log at most once per vault. |

A transfer whose transaction has no matching swap is reported as `TransferIgnored` once that transaction is over, which is when the next event for that token arrives.

**Supported routes:** Uniswap v4 pools of the listed Stock Tokens, through the PoolManager directly or any router, including the Universal Router and third-party routers. **Not supported, so never copied:** Uniswap v3 pools, Rialto, and any pool created after the last `pnpm stock-pools` until it's registered.

**What we measured on Robinhood Chain** (November 2026)
- The v4 `Swap` amounts are the swapper's deltas: negative means the stock went into the pool (a sell), positive means it came out (a buy). This matched the traders' transfers in every sampled transaction.
- In 8 of 8 buys where the trader could be identified, the pool's `Swap` came before the token reached the trader.
- 2 of 5 sampled NVDA trades went through routers that the old allowlist didn't include.
- Liquidity changes move tokens to or from the PoolManager without a `Swap`, so under this rule they're never copied.

**Replayed real transactions** ([`TradeReplay.t.sol`](contracts/test/TradeReplay.t.sol), fixtures from `pnpm trade-fixtures`). 40 real Robinhood Chain transactions that swapped a Stock Token in a v4 pool (blocks 126.9M–127.0M; 28 of them delivered the tokens to an address other than the sender) were replayed log by log through the copy engine and compared with the trader's actual balance change:
- **Never wrong:** no trade had the wrong trader, token or direction, and none was larger than the trader's balance change (all 40).
- **33 exact.**
- **4 copied smaller:**
  - three solver or batch settlements, where most of the trader's order was matched directly and only part went through a pool;
  - one aggregator that used several pools, some of them unregistered.
- **3 not copied:**
  - two SPY sells through pools that aren't in `config/robinhood-pools.json`;
  - a dust transfer in a transaction that only sold.

**Limits**
- **Pool coverage:** only pools in `config/robinhood-pools.json` prove a trade. The market sync finds hookless pools at the standard fee tiers. Real SPY volume went through pools it doesn't list, so those trades are skipped (copied too small or not at all, never wrongly). Re-run `pnpm --filter indexer sync-markets` and `pnpm stock-pools`, and register new pools; the indexer's `/markets/health` lists pools it isn't tracking.
- **Partly matched orders:** when a solver matches part of an order directly, only the part that went through a pool is copied.
- **Split deliveries** add up, capped at what the pools swapped.
- **Two leaders, one token, one transaction:** each leader's transfer is tracked separately, but together they're capped at what the pools swapped in that direction, so neither can borrow the other's swap (tested).
- **Buy and sell of one token in one transaction** (an arbitrage loop by a leader): both legs are copied, so the follower ends flat like the leader.
- **Cost:** every swap in a registered pool runs `react()` on Reactive Network. Measured: 53k gas each. At about 6,000 stock-pool swaps a day, that's an ongoing REACT cost, still to be confirmed on testnet.
- **Rankings use a different rule:** the indexer still credits trades to `tx.from`, which is often a router, solver or bundler rather than the trader (see [the indexer README](apps/indexer/README.md)). The fix is to apply the copy engine's rule there too: the trader is the address whose balance of the token changed in a transaction with a matching swap. The replay harness above is the way to check it.

---

## Smart contracts

| Contract | Chain | Responsibility |
|---|---|---|
| [`AlonqReactive`](contracts/src/AlonqReactive.sol) | Reactive | Subscriptions, trade detection, callback requests. Holds REACT for its own execution; holds no user funds. |
| [`AlonqExecutor`](contracts/src/AlonqExecutor.sol) | Robinhood | The only callback recipient. Authenticates callbacks, keeps the follower list per leader, processes vaults in batches, pays callback gas in ETH. |
| [`AlonqVault`](contracts/src/AlonqVault.sol) | Robinhood | One per follower. Holds USDG and Stock Tokens, stores rules, owner-only withdrawals, executor-only `copyBuy` / `copySell` that never revert the batch. |
| [`TokenRegistry`](contracts/src/TokenRegistry.sol) | Robinhood | Official Stock Tokens mapped to Chainlink feeds. New tokens wait out a 48-hour timelock; removal is instant. |
| [`LeaderRegistry`](contracts/src/LeaderRegistry.sol) | Robinhood | Leader opt-in, display name, fee (capped at 20%), listing status. |

### Copy math

```text
Buy
  leaderNotional = leaderAmount × P(token)                  P = Chainlink price
  target         = min(leaderNotional × copyBps, maxPerTrade, usdgBalance)
  exposureAfter  = (heldValue + target) / vaultValue        must be ≤ maxTokenBps
  minTokensOut   = target / (P × (1 + bandBps))             swap reverts if the pool is worse

Sell
  soldFraction   = leaderAmount / leaderPositionBefore     fixed in AlonqReactive at detection
  owed          += (vaultBalance − owed) × soldFraction    plus anything earlier sells couldn't sell
  sellAmount     = owed                                    all of it if what's left is under minTrade;
                                                           skip (still owed) if owed is under minTrade
  minUsdgOut     = sellAmount × P × (1 − bandBps)
  retry          a refused or too-small sell stays owed: the next sell or the cron sweep sells it

Market closed    feed older than staleAfter → skip (or follow with a tighter band, if the user opts in)
Stop-loss        vaultValue < stopFloor → sell all to USDG, stop copying
Leader fee (v1)  fee = (vaultValue − netDeposits − highWaterMark) × feeBps, only on new profit
```

### Skip reasons

`Paused` · `SellsOff` · `Stopped` · `NotListed` · `TokenPaused` · `ClosingOnly` · `Halted` · `MonitorStale` · `SequencerDown` · `CorporateAction` · `MultiplierChange` · `BadPrice` · `StalePrice` · `TooSmall` · `LeaderTradeSmall` · `PerTradeCap` · `StockLimit` · `NoCash` · `NotHeld` · `PriceGuard` · `ExecutionFailed`

They follow the [Trade Guard](#trade-guard)'s order.

Each one is shown in the app in plain words, next to its transaction.

---

## Security model

| Threat | Control |
|---|---|
| Fake or look-alike token | Official-only `TokenRegistry`, seeded from Robinhood's contract list, additions behind a 48h timelock |
| Leader pumps the pool and dumps on followers | Chainlink price band on every swap, per-trade cap, copy size from the feed price rather than the leader's fill, leaders paid only on follower profit |
| Thin liquidity | Band applies to the executed price; skip instead of a bad fill |
| Stale weekend prices, paused feeds | Freshness check, market-closed rule |
| An asset becomes inactive, closing-only or untradable | The stock-safety monitor restricts it in `TokenRegistry`; vaults stop new buys, positions are preserved and stay sellable ([Trade Guard](#trade-guard)) |
| Split or dividend: the multiplier and the price disagree | No copies within 24h of a scheduled multiplier change, or after one until the Chainlink feed has updated |
| The monitor stops reporting | Its heartbeat goes stale after `maxMonitorAge`: new buys stop until it's back |
| The monitor key is stolen | It can only restrict listed tokens and clear its own restrictions: the worst case is no new buys. It can't list tokens, change rules, trade, withdraw or clear another source's restriction; the owner rotates it |
| The monitor reports old data as fresh | The heartbeat is dated from the API response's `Age` and `Date` headers; an undatable cached response or data over `MAX_DATA_AGE` posts no heartbeat |
| The owner overrides the monitor | Possible by rotating the key (fast recovery, no timelock), and visible as `MonitorChanged` followed by `RestrictionCleared` from the new key |
| A paused token blocks the owner's exit | A close leaves an immovable token in the vault and withdraws everything else |
| Spoofed callbacks | Executor accepts only the callback proxy, and only when the first argument equals the ALONQ reactive contract |
| ALONQ team or executor misbehaves | Vaults expose only bounded executor functions, swaps can only return tokens to the vault, no admin withdrawal path, owner can always withdraw |
| Gifts, wallet moves or liquidity changes read as trades | A transfer is a trade only with a same-direction `Swap` of that token in a registered v4 pool in the same transaction; others are logged as `TransferIgnored` ([Trade identification](#trade-identification)) |
| A follower joins or leaves while a trade's batches are running | Each vault records the block it followed in (`followedAt`): trades from before it are never copied to it. An unfollow empties its slot instead of moving another follower into it, so no follower is skipped or reached twice. Tested in `CopyIdempotency.t.sol` |
| The copy engine can't run (out of funds, owing fees) and nobody notices | Both contracts' funding and debt are read onchain; the indexer reports the last callback, pending batches and failed copies (`/health/execution`). The app shows every user a banner and "Paused · automation" instead of "Copying" when copying is known to be stopped; the operator sees the full health list, with unreadable values as unknown and old data as stale |
| A leader's trade copied twice | Each trade carries its origin log (`originTx`, `originLogIndex`). The executor records a copy per (`tradeKey`, vault address) before calling the vault, so a duplicated callback, the same log reported twice, batches out of order or a follower moved in the list by an unfollow all copy once; a duplicate emits `CopyAlreadyProcessed`. A vault call that reverts is not recorded, so a later delivery can retry it; a vault's own skip counts as done (a late duplicate never buys at a moved price). Tested in `CopyIdempotency.t.sol` |
| A missed log leaves the leader's recorded position wrong | A sell larger than the record is sent with an unknown fraction: the executor falls back to the leader's live balance and emits a fresh `LeaderPosition` snapshot. The operator can also resync with `AlonqExecutor.syncLeader`. Assumes Reactive delivers a chain's logs in order |
| A sell can't execute (guard, stale price, under the minimum) | The vault records it in `owed` and sells it with the next sell of that token or on the cron sweep (one swap per vault per sweep); paused vaults and vaults that don't follow sells are left alone |
| A sweep runs out of gas and loses its work | Each vault gets 1.5M per sweep (`SWEEP_VAULT_GAS`), 4 vaults per callback, inside the 7M sweep callback after the callback proxy keeps back 130k. Sale loops stop before an attempt when less than `SALE_GAS` (350k) is left and resume from that token next sweep, so a capped call never reverts a triggered stop-loss. Measured in `MaintainGas.t.sol` from cold state: the stop-loss fires with 32 positions (1.17M), 32 blocked owed sales are all reached in 2 sweeps, and a callback where all four vaults burn their full budget uses 6.01M of the 6.87M it receives |
| A copied buy runs out of gas as positions grow | A copy gets 1.5M per vault (`AlonqGas.COPY_VAULT_GAS`, compiled into both the reactive contract and the executor), 4 vaults per 6.35M callback (350k overhead). **Measured** with real Stock Tokens, Chainlink feeds and Uniswap v4 pools on a Robinhood fork (`test/fork/CopyGas.fork.t.sol`): 272k + 23k per position with the stop-loss off, 283k + 32k with it on, up to 17 positions (795k); today's 10 listed tokens peak at 571k. **Estimated** (extrapolated, not measured): every one of 32 tokens with the stop-loss on needs ~1.28M, 15% under the budget. Measured in `CopyGas.t.sol` from cold state: four vaults each really receive their full 1.5M and the callback completes with 125k to spare of the 6.22M left after the proxy's 130k (75k when all four also revert). A failure is contained (`CopyFailed` for that vault only, nothing spent, the batch carries on) |
| One broken vault blocks everyone | try/catch per vault, cursor continues |
| Service halts from unpaid gas | Funded REACT and ETH balances, status page, cron balance check |

### Roles and authority

Tested in [`PermissionBoundaries.t.sol`](contracts/test/PermissionBoundaries.t.sol) and [`StockSafety.t.sol`](contracts/test/StockSafety.t.sol).

| Role | Can | Cannot |
|---|---|---|
| Vault owner (the follower) | Deposit, withdraw any token at any time (paused or stopped too), set rules and the rolling daily limits, pause, follow or unfollow, close | — |
| `AlonqExecutor` | Call `copy`, `checkStop` and `maintain` on vaults, each bounded by the vault's rules, rolling daily limits, price guard and asset checks; swap output always returns to the vault | Withdraw, name a recipient, change rules, limits, mode, leader or owner, trade an unlisted token, sell what the vault doesn't hold |
| The executor's deployer | `setFactory` once; `withdrawFees` (the executor's own ETH for callbacks); `syncLeader` | Touch a vault or its funds; swap in another factory |
| `AlonqReactive`, the callback proxy | Deliver authenticated callbacks to the executor | Call a vault. A compromised one could forge trades; see below for what they can do |
| `TokenRegistry` owner | List tokens (48h timelock), delist and restrict instantly, rotate the monitor key | Move funds, remove the monitor, renounce ownership |
| `AlonqConfig` owner | Set the per-copy fee (capped at $0.50), the sequencer feed, the held-price age (capped) | Move funds |
| `UniswapV4Adapter` owner | Set swap routes | Redirect output: the vault checks what it received against its own minimum |
| Monitor key | Restrict listed tokens, clear its own restrictions, post heartbeats | Anything else |
| Factory | Create and register vaults | Nothing after creation: no admin |

Vaults are EIP-1167 minimal proxies of an implementation fixed at deployment. There's no proxy admin and no upgrade path: a new version means new vaults that owners choose to move to.

### If the callback path is compromised

ALONQ trusts Reactive Network, the callback proxy and `AlonqReactive` to report trades truthfully. If any of them were compromised, forged trades would reach the executor as if they were real, each with its own origin key, so the once-per-vault record wouldn't stop them. Each vault limits what forged trades can do, by itself, onchain:

- **Every copy passes the vault's own checks:** the owner's rules (copy size, `maxPerTradeUsd`, the 40% per-stock limit, minimum size), the price guard against Chainlink, and the oracle, sequencer, multiplier and restriction checks. Output always returns to the vault. Nothing can name a recipient.
- **Rolling 24-hour limits** (`AlonqVault.setLimits`, owner only):
  - **Buys:** at most `dailyBuyUsd` of buying across all tokens (default 5 × `maxPerTradeUsd`).
  - **Copies:** at most `dailyCopies` copied buys and sells (default 20). That also caps copy fees, since the fee per copy is capped.
  - **How they refill:** continuously over 24 hours, with no midnight reset to burst through.
  - **What counts:** only successful swaps; a refused or failed swap counts nothing.
  - **Near the limit:** a buy larger than what's left is shrunk to fit, or skipped as `DailyLimit` if that's under the minimum.
  - **Sells over the copy limit:** they stay owed and are sold by the sweep. Sweep and stop-loss sales don't count, since they only sell what the vault holds and can't open a position.
- **So the most a compromised callback path can cost a vault in a day** is the spread the price guard allows on `dailyBuyUsd` of buying and on selling what it holds, plus `dailyCopies` capped fees. It can never take the funds themselves.
- **The owner's controls never depend on the automation:**
  - `setMode(Paused)` stops every copied buy and sell;
  - `unfollow()` leaves the leader;
  - `withdraw` and `closeAndWithdraw` work in any state, paused, stopped or with the automation down.

Tested in [`CopyLimits.t.sol`](contracts/test/CopyLimits.t.sol):
- forged unique trades in volume, and many small ones;
- the per-stock limit;
- the rate limit refilling, at the exact second;
- boundary values;
- failed swaps;
- blocked sells and retries;
- pause and withdraw;
- other vaults staying unaffected.

> Not audited. Do not deposit funds you can't afford to lose. Stock Tokens are not available to U.S. persons or residents of other restricted jurisdictions.

---

<a id="deployments"></a>

## Deployments

### Live on testnet: Base Sepolia (84532) + Reactive Lasna (5318007)

Deployed on 1 Dec 2026 from the current code: swap-proof trade identification, rolling limits, shared gas budgets and the cron stop-loss sweep (Cron10000, about every 3 hours).

Robinhood Chain's testnet isn't a Reactive origin ([Reactive's chain list](https://dev.reactive.network/origins-and-destinations)), so Base Sepolia stands in for Robinhood Chain, as both origin and destination. Reactive Lasna runs the reactive contract. Stock Tokens, USDG and price feeds are mocks. The mock venue emits Uniswap v4's `Swap` event, so trades are proven the same way as on Robinhood.

The app and the indexer read these addresses from [`contracts/deployments/dev-base-sepolia-lasna.json`](contracts/deployments/dev-base-sepolia-lasna.json).

| Contract | Chain | Address | Deploy transaction |
|---|---|---|---|
| `AlonqReactive` (the copy engine) | Reactive Lasna | [`0x81FcAC14cD9145A288D75249FE418c8B51399E22`](https://lasna.reactscan.net/address/0x81FcAC14cD9145A288D75249FE418c8B51399E22) | [`0xc83f2b31…`](https://lasna.reactscan.net/tx/0xc83f2b31cdc8916884bd6bf8c142ea10824886feb2dfd5758eeb085e47883ba7), pools registered in [`0xb98bb71d…`](https://lasna.reactscan.net/tx/0xb98bb71d98b69344983fd6ac6933d14605236c3d5aede622fbe079964241217a) |
| `AlonqExecutor` (callback target) | Base Sepolia | [`0x05133207d93D71bF64e7d7dD53Ba33f35aEE98BF`](https://sepolia.basescan.org/address/0x05133207d93D71bF64e7d7dD53Ba33f35aEE98BF) | [`0x214d5fe6…`](https://sepolia.basescan.org/tx/0x214d5fe61cd533772a77d4d8d467d5770a09779d3f80711628039c62e3dbc5f9) |
| `AlonqVaultFactory` | Base Sepolia | [`0xd6D1D75C225650dc03AC2817f074508aB7919d9f`](https://sepolia.basescan.org/address/0xd6D1D75C225650dc03AC2817f074508aB7919d9f) | [`0x2f606f9e…`](https://sepolia.basescan.org/tx/0x2f606f9ec8e5865d38b48aba936ed335469043c211b569a781b6404b5b2d6ed4) |
| `AlonqVault` (implementation, cloned per follower) | Base Sepolia | [`0xb0726CCa1E436771e18A05c6c173841ef8e313A3`](https://sepolia.basescan.org/address/0xb0726CCa1E436771e18A05c6c173841ef8e313A3) | created by the factory deploy |
| `TokenRegistry` | Base Sepolia | [`0x456dB5Ac92828B2f48bC0A68942932C415430216`](https://sepolia.basescan.org/address/0x456dB5Ac92828B2f48bC0A68942932C415430216) | [`0x7ae3dc2f…`](https://sepolia.basescan.org/tx/0x7ae3dc2ff678914ce2027902d9127e53ffe6784760c72d0a73d3fd19b6cc7734) |
| `LeaderRegistry` | Base Sepolia | [`0x7A324b691BFA2A123A4C4c58F205f6C514a72740`](https://sepolia.basescan.org/address/0x7A324b691BFA2A123A4C4c58F205f6C514a72740) | [`0xc95e179c…`](https://sepolia.basescan.org/tx/0xc95e179c599d34f5d227c58138f9a24dd91d579b8a297c3880f05518ef10945d) |
| `EligibilityRegistry` | Base Sepolia | [`0x4660701CCf722De04Fa4c5f6c8d23A824Fbf9dec`](https://sepolia.basescan.org/address/0x4660701CCf722De04Fa4c5f6c8d23A824Fbf9dec) | [`0x197bcea6…`](https://sepolia.basescan.org/tx/0x197bcea64151ebf641d39df4b9ba378a06edb031ad3c15c6c42e95d9d2f6ea05) |
| `AlonqConfig` | Base Sepolia | [`0xA36cA5849D9f4A9B48CE6d62AB793ef0cC8E9953`](https://sepolia.basescan.org/address/0xA36cA5849D9f4A9B48CE6d62AB793ef0cC8E9953) | [`0x0bfb77bc…`](https://sepolia.basescan.org/tx/0x0bfb77bc186fdec5249c5525eefe744ff6a7202cd737f84bf7c237db32d8a8cb) |
| Mock USDG | Base Sepolia | [`0x94F32f3623AbdD0D678bf30B4d7025c7B552187f`](https://sepolia.basescan.org/address/0x94F32f3623AbdD0D678bf30B4d7025c7B552187f) | [`0x8c96f72f…`](https://sepolia.basescan.org/tx/0x8c96f72f3268209fb3c60a53a498e42798b6454bbce81d4e942becdeef68f8f1) |
| Mock NVDA / TSLA Stock Tokens | Base Sepolia | [`0x78cd1363…7F5a`](https://sepolia.basescan.org/address/0x78cd1363f25df678f7E4B551e6cB8b1392b87F5a) / [`0x0d6c51F1…D865`](https://sepolia.basescan.org/address/0x0d6c51F1f0b908e441f82f385D9c9E4fB73DD865) | [`0x4520208b…`](https://sepolia.basescan.org/tx/0x4520208b65b3a1a4edcf4c05ddaf04f6b6ed258b5fae9f01a6e2fa2efe38839d) / [`0xfc54e2a6…`](https://sepolia.basescan.org/tx/0xfc54e2a63ac034c2548e3847ddcad052c604195fdf3f5b6b85f96e618cee274d) |
| `MockVenue` (where the leader trades; emits v4 `Swap`) | Base Sepolia | [`0x033D547bF791FB3d94D60f2bBF415813b6B03796`](https://sepolia.basescan.org/address/0x033D547bF791FB3d94D60f2bBF415813b6B03796) | [`0xd4021b63…`](https://sepolia.basescan.org/tx/0xd4021b6363e78d1f3938d73ff0c83bd1c5236db1b92ba6f6bce3886e0489b15d) |
| `MockAdapter` (the vaults' swap route, with a settable pool price) | Base Sepolia | [`0xa23eB60423A40cD860E8112C648E58AdA20D560e`](https://sepolia.basescan.org/address/0xa23eB60423A40cD860E8112C648E58AdA20D560e) | [`0xc10d4664…`](https://sepolia.basescan.org/tx/0xc10d46642cdccbc3ac78be0bd7c42381a96735abe58c1aa0acaba51258dba824) |

**Leader and followers:**
- **Leader:** [`0xc91E9c4B…D6aC`](https://sepolia.basescan.org/address/0xc91E9c4Bb87DA53623BAfF446cbbBB9b818fD6aC), listed as "Ada (dev leader)" in [`0x7f33f84e…`](https://sepolia.basescan.org/tx/0x7f33f84ec3b7c125c3cb9ef996ad532ca573f3e5c96e626942ee09c77764214d).
- **Vault A**, 1% price guard: [`0xc10602b8…638d`](https://sepolia.basescan.org/address/0xc10602b857438a92A73B3CC498f80fBA5942638d), created in [`0x72a18cee…`](https://sepolia.basescan.org/tx/0x72a18ceecadbabf3e11ba0808f7c09e6556a8b0b1544c54e6832b4593826effa).
- **Vault B**, 0.5% price guard: [`0x5063DcbA…E4C7`](https://sepolia.basescan.org/address/0x5063DcbA47867b0aD58891c4765587687413E4C7), created in [`0x53fe58a1…`](https://sepolia.basescan.org/tx/0x53fe58a17f7de6916d87b0fa6adce96d8acb1004521bfdc20ea5ecfebbede755).
- Each vault was funded with $100 of test USDG. Its first `FollowerCountChanged` is what made Reactive subscribe to the leader.

**On Reactscan:** [reactive executions](https://lasna.reactscan.net/address/0x81FcAC14cD9145A288D75249FE418c8B51399E22?screen=reactive_executions) (every `react()` run) · [subscriptions](https://lasna.reactscan.net/address/0x81FcAC14cD9145A288D75249FE418c8B51399E22?screen=subscriptions) · [callbacks](https://lasna.reactscan.net/address/0x81FcAC14cD9145A288D75249FE418c8B51399E22?screen=callbacks).

<a id="proof-of-execution"></a>

### Proof of execution

Every callback below is sent by Reactive's signer ([`0xF9F61C1D…14B0`](https://sepolia.basescan.org/address/0xF9F61C1D3325e2d4aBb55dd9e0Db84F7A0D914B0)) to the callback proxy (`0x476F…3585`). The proxy calls `AlonqExecutor.onLeaderTrade`. The vault results are decoded from the callback's own `Copied` and `Skipped` events, and `TradeProcessed` names the leader's transaction.

| Trade id | The leader | Leader transaction (origin) | Reactive callback (destination) | Delay | Callback gas | What the vaults did |
|---|---|---|---|---|---|---|
| 1 | Bought $300 of NVDA | [`0x9462570f…`](https://sepolia.basescan.org/tx/0x9462570f7f31cbc4ad17870da8de052c356d31957564f15585eec3930530a831) | [`0xfdb02a54…`](https://sepolia.basescan.org/tx/0xfdb02a549cc3067883e8b68ccb597aa9a03acd1b634733193beb57102732840e) | 8 blocks (~16 s) | 619,419 | **A and B both copied:** bought $25.00 of NVDA (0.1378 shares) at the live feed price |
| 2 | Sold half their NVDA | [`0x3391ec3d…`](https://sepolia.basescan.org/tx/0x3391ec3d2c91889f49586828e0d7a9e3f31c7e6dd76b76c058cc13a492b5bf52) | [`0x7f19cba9…`](https://sepolia.basescan.org/tx/0x7f19cba91a8b83fe8d07d4c82df9ca173ca386708634a9b3ed7f290a14624d09) | 6 blocks (~12 s) | 377,061 | **A and B both sold half:** 0.0689 shares for $12.50 each. The fraction was fixed when Reactive detected the sell |
| 3 | Bought $300 of NVDA with the vaults' pool pushed 0.79% above the feed ([`0xcf60dd38…`](https://sepolia.basescan.org/tx/0xcf60dd38268bc35598ec5569217fea4ae600df8df49c839c9becfe783774f1b1)) | [`0x3bb5ebde…`](https://sepolia.basescan.org/tx/0x3bb5ebdef2fe1476af500c0769131c2b56abd5f5f47fdc2c1a3e296d0123ec65) | [`0x3f2acfb1…`](https://sepolia.basescan.org/tx/0x3f2acfb17d402652e75adfaf0c15336180d465ec31edad70294ee0d49ec5517e) | 5 blocks (~10 s) | 381,498 | **A copied:** within its 1% guard. **B skipped:** `PriceGuard`, 79 bps away against its 50 bps guard. The price was put back after the copy landed ([`0x5446f3e6…`](https://sepolia.basescan.org/tx/0x5446f3e6ce904211f1fca8d91836569bea7e110997a704b6e290e3f3391a6a9c)) |

**What this deployment showed, including what went wrong:**
- **Reactive running out of funds stops copying, and the missed trades are lost:**
  - Between trades 1 and 2, the reactive contract ran out of lREACT. It went into debt (0.0127 lREACT), and Reactive stopped running it.
  - A sell ([`0xc4fe559f…`](https://sepolia.basescan.org/tx/0xc4fe559fa6afaab1618ecf9c176a13d03e5fb80743ed5177f25e63f5ea638257)) and a buy ([`0x8955d387…`](https://sepolia.basescan.org/tx/0x8955d38779d0989053512bddc80fc0b645b6f57bb429c03bbde0b96afcd00c87)) made while it owed were never delivered, even after the debt was paid. They weren't queued.
  - Recovery: fund it, call `coverDebt()`, then `AlonqExecutor.syncLeader` ([`0xa7820609…`](https://sepolia.basescan.org/tx/0xa7820609c6d62fa8730d2ef229fec33abaa6650670401fb85961379b3815d8be)) to resend the leader's real balances. Only then are later sells sized correctly again (trade 2 above).
  - The app's health view treats any debt as "copying stopped".
- **Cost:**
  - On Lasna at 100 gwei, a `react()` run cost about 0.018 lREACT.
  - A leader's trade triggers about three runs: their USDG transfer, the stock transfer and the pool `Swap`.
  - A sync triggers one run per token.
  - The leader subscription matches `Transfer` from any contract, so the leader's non-stock transfers are paid for too, though they're ignored cheaply. That is a known trade-off. Narrowing the subscription to listed tokens would cut it.
  - Callbacks cost the executor almost nothing on Base Sepolia (about 0.0000055 ETH each).
- **Delay:** 5–8 Base Sepolia blocks (2-second blocks) from the leader's trade to the copy, including Lasna processing. Robinhood mainnet isn't measured yet.

### Earlier testnet deployment (retired 1 Dec 2026)

Robinhood Chain's testnet isn't a Reactive origin ([Reactive's chain list](https://dev.reactive.network/origins-and-destinations)), so the full system runs on Base Sepolia, which plays Robinhood Chain (origin and destination), with Reactive Lasna running the reactive contract. The Stock Tokens, USDG and price feeds there are mocks. Addresses are also in [`contracts/deployments/dev-base-sepolia-lasna.json`](contracts/deployments/dev-base-sepolia-lasna.json).

| Contract | Chain | Address | Deploy transaction |
|---|---|---|---|
| `AlonqReactive` (the copy engine) | Reactive Lasna | [`0x51dc09F54B39cb69AD2F5a660d9819E7FCc2c8fd`](https://lasna.reactscan.net/address/0x51dc09F54B39cb69AD2F5a660d9819E7FCc2c8fd) | [`0x6928c1e6…`](https://lasna.reactscan.net/tx/0x6928c1e6532768e9477193db891919f6a825c55e71b08f411a8b426c796924b7) |
| `AlonqExecutor` (callback target) | Base Sepolia | [`0x7A89366a3eB79c1cae9Fd6E2bb7CbF69F31C6a92`](https://sepolia.basescan.org/address/0x7A89366a3eB79c1cae9Fd6E2bb7CbF69F31C6a92) | [`0x59f87e00…`](https://sepolia.basescan.org/tx/0x59f87e005c17ac5ad52e7c388d41d64b4439196d03e1e4952cf2c38fc7a7bca2) |
| `AlonqVaultFactory` | Base Sepolia | [`0x2Abad8b8D3D0714F670FBA40276E3B5375d2f7B9`](https://sepolia.basescan.org/address/0x2Abad8b8D3D0714F670FBA40276E3B5375d2f7B9) | [`0x3d68842d…`](https://sepolia.basescan.org/tx/0x3d68842defa4444d663d08d6ab7a83a0237fe33daee89aefe751282b66489098) |
| `AlonqVault` (implementation, cloned per follower) | Base Sepolia | [`0x56e8b610A9C021DF29474c35e9B55966211787f3`](https://sepolia.basescan.org/address/0x56e8b610A9C021DF29474c35e9B55966211787f3) | created by the factory deploy |
| `TokenRegistry` | Base Sepolia | [`0xD3672C737824998d0087075a39592E84B4FE4F75`](https://sepolia.basescan.org/address/0xD3672C737824998d0087075a39592E84B4FE4F75) | [`0x5b84134e…`](https://sepolia.basescan.org/tx/0x5b84134ec3496d63da8d0ddac275977be665434a4937e3d59a9c34c1d1e02f83) |
| `LeaderRegistry` | Base Sepolia | [`0x17c9D44a3170a1fB921C19C8309C83f58C17716E`](https://sepolia.basescan.org/address/0x17c9D44a3170a1fB921C19C8309C83f58C17716E) | [`0x662d0145…`](https://sepolia.basescan.org/tx/0x662d0145c056f467724ed55893617850eb1e5ed9c2087d83f6d058c50476b4c8) |
| `EligibilityRegistry` | Base Sepolia | [`0x02e5072aB4522fB32c12624f2CC9D40E8b49ba5d`](https://sepolia.basescan.org/address/0x02e5072aB4522fB32c12624f2CC9D40E8b49ba5d) | [`0xae33800b…`](https://sepolia.basescan.org/tx/0xae33800b75ee1bd282481131d3a60d1bc21f47ec9c7e6495221909d9249e9750) |
| `AlonqConfig` | Base Sepolia | [`0xF9ddB7Dc594f349f47C13D8b5DE484f8463714c9`](https://sepolia.basescan.org/address/0xF9ddB7Dc594f349f47C13D8b5DE484f8463714c9) | [`0xd3cdadfd…`](https://sepolia.basescan.org/tx/0xd3cdadfd9b72e58835494ef6d2046bd94b82af6e6384c69349dbc9de8263cf2a) |
| Mock USDG | Base Sepolia | [`0x96F7BA8E912840D9eB2f0b813A2aC02A2f45F7C6`](https://sepolia.basescan.org/address/0x96F7BA8E912840D9eB2f0b813A2aC02A2f45F7C6) | [`0x00b80576…`](https://sepolia.basescan.org/tx/0x00b8057622ced56c685e167721e4140200770c5d6d6d666c1ae6f1e0f1a8727f) |
| Mock NVDA / TSLA Stock Tokens | Base Sepolia | [`0x43622dD1…884E`](https://sepolia.basescan.org/address/0x43622dD1861EA5728CDfC32AEa5D5335928D884E) / [`0x3B9C0fD5…6875`](https://sepolia.basescan.org/address/0x3B9C0fD5f74C9c04505a474602A31e4A08906875) | [`0x1ec6ee6a…`](https://sepolia.basescan.org/tx/0x1ec6ee6add546f1e5cd763d4c5c2842b87b70595a6167764defdc994c4e6634e) / [`0x80360ac5…`](https://sepolia.basescan.org/tx/0x80360ac5efea4bdc00584b175dcf1eb1d7d2701984e77cef3551994ad385ef15) |
| `MockVenue` (where the leader trades) | Base Sepolia | [`0x2D6139aED59e3643fD92EdB11DfC8B8CB26F8ee8`](https://sepolia.basescan.org/address/0x2D6139aED59e3643fD92EdB11DfC8B8CB26F8ee8) | [`0x77d4ceb1…`](https://sepolia.basescan.org/tx/0x77d4ceb1932b34d6649c6d9e580b1e2ee72cccf22e6022bb5f3deb990ecb9f3e) |

The test leader is [`0xc91E9c4B…D6aC`](https://sepolia.basescan.org/address/0xc91E9c4Bb87DA53623BAfF446cbbBB9b818fD6aC) ("Ada (dev leader)" in `LeaderRegistry`).

**On Reactscan:** the reactive contract's [reactive executions](https://lasna.reactscan.net/address/0x51dc09F54B39cb69AD2F5a660d9819E7FCc2c8fd?screen=reactive_executions) (every `react()` run), [subscriptions](https://lasna.reactscan.net/address/0x51dc09F54B39cb69AD2F5a660d9819E7FCc2c8fd?screen=subscriptions) and [callbacks](https://lasna.reactscan.net/address/0x51dc09F54B39cb69AD2F5a660d9819E7FCc2c8fd?screen=callbacks). On 1 Dec 2026 it listed 33 reactive executions, 5 subscriptions and 10 callbacks. The 10 callbacks are the 10 trades in the table below.

> **Retired.** This deployment ran the copy engine from before the hardening round. It identified a trade as a Stock Token transfer between the leader and the registered venue. Its remaining funds were withdrawn on 1 Dec 2026, so it no longer copies. Its addresses and trades are kept here as a record.

#### Its trades

Every leader trade on that deployment and the callback Reactive delivered for it. Each callback transaction is sent by Reactive's signer ([`0xF9F61C1D…14B0`](https://sepolia.basescan.org/address/0xF9F61C1D3325e2d4aBb55dd9e0Db84F7A0D914B0)) to the callback proxy (`0x476F…3585`). The proxy calls `AlonqExecutor.onLeaderTrade`, which runs every follower's vault. The vault results are decoded from each callback's `Copied` and `Skipped` events, and each event carries the leader's transaction hash (`originTx`).

| Trade id | Leader's trade | Leader transaction (origin) | Reactive callback (destination) | Delay | Callback gas | What the followers' vaults did |
|---|---|---|---|---|---|---|
| 1 | Buy NVDA | [`0x321fdc48…`](https://sepolia.basescan.org/tx/0x321fdc4829e62632adc7debf16d195dfd27baeac2b0e798cc0cfb942ed314b40) | [`0xbaf39a78…`](https://sepolia.basescan.org/tx/0xbaf39a78795ac4134a0ff7f025cd0c4bbee3d9e9dc0a6a51be56de3c6813dd98) | 12 blocks (~24 s) | 492,826 | 2 copied ($8.00 each) |
| 2 | Buy NVDA | [`0x6568101b…`](https://sepolia.basescan.org/tx/0x6568101b81f13ae5970d8d552b0a2ce68b2ba9b79bc85796f38532d87f70d255) | [`0x652a47ac…`](https://sepolia.basescan.org/tx/0x652a47acd1ea92d44e3c9aa94c1bdb4a5244c971227909f89044cb547ef4a923) | 7 blocks (~14 s) | 419,036 | 1 copied, 2 skipped: `StockLimit` (40% per-stock cap reached) |
| 3 | Buy NVDA | [`0x667c2da9…`](https://sepolia.basescan.org/tx/0x667c2da90cca10c2ccf9ec58e643740f8d41389ef9b4e3647e818cf823e7b848) | [`0xed5d81c2…`](https://sepolia.basescan.org/tx/0xed5d81c20b6f26bfb6cad83018f1f193d26be768f539ed5956d10a938ed494c5) | 11 blocks (~22 s) | 419,036 | 1 copied, 2 skipped: `StockLimit` |
| 4 | Buy NVDA | [`0x2535848f…`](https://sepolia.basescan.org/tx/0x2535848ff76b7389e6a918655b92301e5fb4cde5a27f1fb600c09cbf0495a376) | [`0x86b41cb2…`](https://sepolia.basescan.org/tx/0x86b41cb2e6ce9bc547cb2e643e4ab9a297352bc29d3432a8523b945016882371) | 4 blocks (~8 s) | 419,024 | 1 copied, 2 skipped: `StockLimit` |
| 5 | Buy NVDA | [`0x2539c31e…`](https://sepolia.basescan.org/tx/0x2539c31e13962104f514d40af0f936731a26c65d3ad4f58c21f78c188eeb11e6) | [`0x8c158935…`](https://sepolia.basescan.org/tx/0x8c15893507bf1219e5fa092c56043f1048900223b4905de87de8eb47690c50c0) | 5 blocks (~10 s) | 419,036 | 1 copied, 2 skipped: `StockLimit` |
| 6 | Buy NVDA | [`0xaf37116f…`](https://sepolia.basescan.org/tx/0xaf37116fb8e2f2b92dcb25e2d9f9752eb67248414abcbf42e43f8029bc624699) | [`0x7d1954d0…`](https://sepolia.basescan.org/tx/0x7d1954d0888ceefcb8cc9d065887ff589e37593649ca96f2f8e4afd8d8e6b793) | 5 blocks (~10 s) | 290,390 | 4 skipped: `TooSmall` (follower's share under their minimum) |
| 7 | Buy NVDA | [`0x088aaf23…`](https://sepolia.basescan.org/tx/0x088aaf2356a8213ad1e57310533c887ff813f3fa0fe20b7190ea7ffe45117d7a) | [`0xb631ef84…`](https://sepolia.basescan.org/tx/0xb631ef847f60c0ac0518354a29634741eb5989c574dba4ab1f6018f66b77cbf5) | 5 blocks (~10 s) | 731,500 | 3 copied, 2 skipped: `StockLimit` |
| 8 | Buy NVDA | [`0xe50a069f…`](https://sepolia.basescan.org/tx/0xe50a069feac1b6d45260077047c725bfd8e29a7a9432791c600e9c65b3d2e112) | [`0x60e2cecf…`](https://sepolia.basescan.org/tx/0x60e2cecf71a2d8679a75b225baac71095e161a4d434f21a76d8dad6af116647a) | 7 blocks (~14 s) | 529,417 | 1 copied ($10.00), 4 skipped: `StockLimit` |
| 9 | Sell NVDA | [`0x3c6dcbcf…`](https://sepolia.basescan.org/tx/0x3c6dcbcf057ebf3cccfa747f08b6e136dc3a786e3563f2527af02688d238ba1d) | [`0x7009742a…`](https://sepolia.basescan.org/tx/0x7009742aac02e18f2ad1b3e2aab4094226c3901faf1343042867b0232e4dadab) | 6 blocks (~12 s) | 506,819 | 4 copied (sold $8.00 each), 1 skipped: `TooSmall` |
| 10 | Sell NVDA | [`0xc5808da9…`](https://sepolia.basescan.org/tx/0xc5808da98cb2d0a0e242ad6526f167f05c609a4b4b3f18a48f15c8782c8a4121) | [`0x41c8a905…`](https://sepolia.basescan.org/tx/0x41c8a905ddf5d80865ddfce0f4c8594888b6fc975be162d956de94b19bf3778c) | 3 blocks (~6 s) | 297,607 | 1 copied (sold $10.00), 4 skipped: `NotHeld` (nothing left to sell) |

What the table shows:
- **Detected without a bot:** each leader transaction is a plain `buy` or `sell` on the venue. Nothing in it mentions ALONQ, and the copy arrives in a separate transaction from Reactive's signer.
- **Per-follower rules are enforced onchain:**
  - `StockLimit`: the 40% per-stock cap stopped vaults already heavy in NVDA from buying more.
  - `TooSmall`: the follower's share of the trade was under their minimum.
  - `NotHeld`: a sell for a stock the vault had already sold.
- **Sells are copied, and only as a fraction:** trade 9 sold the same fraction from every vault that held NVDA.
- **Delay:** 3–12 Base Sepolia blocks (2-second blocks, so 6–24 s) from the leader's trade to the copy. This is testnet delivery through Lasna. Robinhood mainnet latency isn't measured yet.
- **Not every trade got a callback:** two more leader buys in the same window got none, [`0x3ea40707…`](https://sepolia.basescan.org/tx/0x3ea40707a7a8964deafd1a2a86c6e1819c973d4a5ac979bc2101e26920ace77f) and [`0xbbf3eb01…`](https://sepolia.basescan.org/tx/0xbbf3eb0174679c587451ea31403ece54d77e3102754e649bfe8b0d18fac8cac1). The cause isn't visible in the onchain data. This is why the app tracks automation health, and why the executor has a recovery request (`requestBatch`).
- **Not yet shown live:** a price-guard skip and a cron stop-loss sweep on this deployment. Both are covered by the test suite.

**Check it yourself** (Base Sepolia's public RPC answers log queries over at most 200 blocks):

```bash
# The callback: sent by Reactive's signer to the callback proxy
cast tx 0x7009742aac02e18f2ad1b3e2aab4094226c3901faf1343042867b0232e4dadab --rpc-url https://sepolia.base.org
# The executor's record of trade 9, pointing back to the leader's sell
cast logs --address 0x7A89366a3eB79c1cae9Fd6E2bb7CbF69F31C6a92 --from-block 63842379 --to-block 63842379 --rpc-url https://sepolia.base.org
```

### Robinhood Chain mainnet (4663) + Reactive mainnet (1597)

Not deployed yet. [`DeployRobinhood.s.sol`](contracts/script/DeployRobinhood.s.sol) targets chain 4663 with Reactive mainnet and the callback proxy below. Reactive lists Robinhood Chain as both an origin and a destination.

**External addresses used**

| | Address |
|---|---|
| Reactive system contract (subscriptions, callbacks, debt) | `0x8888888888888888888888888888888888888888` |
| Callback proxy (Robinhood Chain, and Base Sepolia) | `0x476F44b11F5C942c58f4c8E3d0300E5710743585` |
| Uniswap v4 PoolManager (Robinhood) | `0x8366a39cc670b4001a1121b8f6a443a643e40951` |
| USDG (Robinhood) | `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168` |

---

## Tech stack

| Layer | Tools |
|---|---|
| Contracts | Solidity 0.8.30, Foundry, `reactive-lib-omni`, OpenZeppelin |
| Frontend | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4 |
| Motion | GSAP 3 (ScrollTrigger, SplitText, DrawSVG, MorphSVG), Lenis, Motion |
| Web3 | wagmi, viem, RainbowKit (custom brand theme), TanStack Query |
| Data | Chainlink tokenized-equity feeds, Uniswap v4 on Robinhood Chain |

---

## Repository

```text
alonq/
├── apps/
│   └── web/                     Next.js app
│       ├── src/app/             routes and layout
│       ├── src/components/      brand, motion primitives, wallet button
│       ├── src/config/          chains (Robinhood, Reactive, Lasna) and addresses
│       └── src/lib/             GSAP setup, fonts, wagmi config
├── contracts/
│   ├── src/                     AlonqReactive, AlonqExecutor, AlonqVault, registries
│   ├── test/                    Foundry tests (mock Reactive system contract)
│   ├── lib/                     forge-std, reactive-lib-omni, OpenZeppelin (git submodules, pinned)
│   └── setup.sh                 checks out the Solidity libraries
├── docs/
│   ├── implementation-plan.md   step-by-step plan from landing page to submission
│   └── prototypes/              approved HTML prototypes of the landing page
└── .github/workflows/ci.yml     contracts (fmt, build, test) and web (lint, build) on every push
```

---

<a id="getting-started"></a>

## Getting started

**Requirements:** Node 22+, pnpm 10, Foundry.

```bash
git clone --recurse-submodules https://github.com/JamesVictor-O/alonq.git
cd alonq

# web app
pnpm install
cp apps/web/.env.example apps/web/.env.local
pnpm dev                       # http://localhost:3000

# contracts
./contracts/setup.sh           # only if you cloned without --recurse-submodules
pnpm contracts:build
pnpm contracts:test
```

### Environment

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_ALONQ_ENV` | `dev` (Base Sepolia stand-in) or `mainnet` (Robinhood Chain) |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | WalletConnect wallets |
| `NEXT_PUBLIC_ROBINHOOD_RPC` | Optional dedicated RPC |
| `NEXT_PUBLIC_APP_URL` | Public URL of the app |
| `NEXT_PUBLIC_VAULT_FACTORY`, `NEXT_PUBLIC_EXECUTOR`, `NEXT_PUBLIC_TOKEN_REGISTRY`, `NEXT_PUBLIC_LEADER_REGISTRY` | Filled after deployment |
| `STUDIO_LEADER_PRIVATE_KEY` | **Server only, testnet only.** The testnet leader's key, so the Leader studio (`/app/studio`) can trade as that leader from any browser. The server signs only buys and sells of the two test stocks on the mock venue, and test-USDG mints: $1–$1,000 a buy, one trade every 20 seconds, none while the copy engine is in debt. Never prefix it with `NEXT_PUBLIC_`. |
| `BASE_SEPOLIA_RPC` | Optional RPC for the studio's server-side transactions |

### Development network

Robinhood Chain's testnet isn't a Reactive origin, so development runs on **Reactive Lasna + Base Sepolia** with mock Stock Tokens and feeds, then contracts are fork-tested against Robinhood mainnet and deployed to mainnet with small amounts. The *Set It and Forget It* track allows mainnet.

---

## Testing

```bash
cd contracts && forge test -vvv
```

CI runs `forge fmt --check`, `forge build` and `forge test` on every push and pull request, plus lint and build for the web app.

**Last full run (1 Dec 2026):**
- Contracts: 253 passed, 0 failed (20 suites, fork tests excluded).
- Robinhood fork tests: not verified this run. The public RPC answered forge with HTTP 403 Cloudflare challenges: 1 passed, 5 failed on those RPC errors, 1 skipped. They need a private `ROBINHOOD_RPC`.
- Web: 174 passed. Indexer: 55 passed.
- `forge fmt --check`, lint, typecheck and the production build: all clean.

**Local versus testnet.** Everything below runs locally. The contract tests use a mock of Reactive's system contract and callback proxy, which delivers callbacks with the gas Robinhood Chain's proxy really forwards (the requested limit less 130k, read onchain). Robinhood fork tests use the real Stock Tokens, Chainlink feeds and Uniswap v4 pools. **On the testnet deployment of 1 Dec 2026** (Base Sepolia + Lasna, [proof](#proof-of-execution)):
- **Checked live:**
  - end-to-end buy and sell copies, and a price-guard skip;
  - a cron stop-loss sweep callback delivered with its full **7,000,000** gas limit ([`0x85ef8fe4…`](https://sepolia.basescan.org/tx/0x85ef8fe46cfbde228119d1d24e53d5dba05f650aa975f59146e9e23e9faba2fe), 2 vaults checked);
  - copy callbacks of 3.35M (two vaults);
  - no duplicate copies;
  - the indexer and the app's activity and health views against these events;
  - the `react()` cost: about 0.018 lREACT per run at 100 gwei.
- **Still open:**
  - a full 6.35M copy callback, which needs 4 vaults in one batch;
  - all of these on Robinhood Chain itself;
  - the 48-hour monitor dry run.

**Gas assumptions** (`contracts/src/libraries/AlonqGas.sol`, measured in `CopyGas.t.sol`, `MaintainGas.t.sol`, `test/fork/CopyGas.fork.t.sol`):

| Path | Budget | Measured worst case (cold state) |
|---|---|---|
| Copy callback, 4 vaults | 6.35M (1.5M × 4 + 350k) | Every vault gets its full 1.5M; 116k spare with four vaults using it all, 66k when all four also revert |
| One copied buy | 1.5M | Real swaps: 283k + 32k per position with the stop-loss on, measured to 17 positions (795k); 32 positions estimated at about 1.29M |
| Sweep callback, 4 vaults | 7M (1.5M × 4) | Four vaults burning their whole budget: 6.01M of the 6.87M forwarded |
| `react()` on Reactive Network | 900k cap | A leader's buy with 32 followers (8 parallel callbacks): 302k; any pool swap: 53k |

Followers past the first 32 are reached 4 at a time by continuation callbacks, one round trip each, so a trade reaches a follower in position 100 about 17 round trips after the leader. A lost continuation shows in the health view as a pending batch; the operator re-asks with `AlonqExecutor.requestBatch`, which can't copy anyone twice and refuses a batch past the leader's followers (`NoSuchBatch`). A trade has no maximum age: a late recovery copies at the price at that time, still inside the vault's price guard and limits, so recover lost batches promptly.

| Test | What it proves |
|---|---|
| `test_firstFollowerSubscribesExactlyTwoAnyContractTransferFilters` | A leader's first follower creates exactly two `Transfer` subscriptions (sent, received) |
| `test_moreFollowersDontSubscribeAgain_lastOneLeavingUnsubscribes` | Subscriptions follow the follower count, and the last follower leaving removes them |
| `test_classifiesCandidatesByDirection_theSwapDecides` | Into the leader is a buy candidate, out a sell candidate; mints, burns and leader-to-leader moves never trade |
| `test_aRouterBuyRequestsACallbackWithOriginTxLogAndBlock` | A buy with its swap produces one callback carrying the origin transaction, log and block |
| `test_aPlainTransferIsLoggedNotCopied` | A transfer with no swap emits `TransferIgnored` and never triggers a copy |
| `test_aWethPaymentIsIgnored_onlyTheStockTokenLegCounts` | Only the Stock Token leg of a trade counts |
| `test_twentyFiveFollowersFanOutToSevenParallelCallbacksSizedPerBatch` | Followers fan out as parallel callbacks, each sized for its batch |
| `test_onlySystemCanReact` | Only Reactive's system contract can call `react()` |

[`SellDivergence.t.sol`](contracts/test/SellDivergence.t.sol) drives the whole loop (reactive → executor → vaults, with Reactive's callback delay simulated) through histories where the follower's position doesn't match the leader's:

| Test | What it proves |
|---|---|
| `test_missedTheLeadersBuy_nothingToSell_skippedNotHeld`, `test_missedTheFirstBuy_sellsItsShareOfWhatItCopied` | A follower who joined late sells its share of what it holds, or nothing |
| `test_guardRefusedTheBuy_theSellFindsNothing`, `test_guardRefusedOneOfTwoBuys_theSellHalvesWhatItHas` | A refused buy doesn't distort a later sell |
| `test_alreadySoldPart_eachSellTakesItsShareOfWhatsLeft`, `test_ownerWithdrewHalf_theSellTakesItsShareOfTheRest` | Earlier sells and manual withdrawals are respected |
| `test_twoPartialSellsBeforeTheCallbacks_eachKeepsItsOwnFraction` | Two sells before the callbacks land: 25% kept, like the leader (it was 16.7%) |
| `test_sellThenBuyBackBeforeTheCallback_sellsHalfThenBuysBack` | A buy-back before the callback doesn't shrink the sell |
| `test_aTransferOutAfterTheSell_isNotAnExit` | A wallet move after a sell doesn't turn it into a full exit |
| `test_parallelBatchesSellTheSameFractionOfTheSameTrade` | 25 followers in three batches all sell the same fraction, even with a sell in between |
| `test_aFailedFullExitIsRetriedByTheSweep` | A refused exit is retried by the cron sweep until it sells |
| `test_aFailedPartialSellIsCaughtUpByTheNextSell`, `…ByTheSweep` | What a failed sell left is sold with the next sell or by the sweep |
| `test_smallScaleOutsAddUpUntilTheyClearTheMinimum` | Sells under the $5 minimum accumulate instead of being lost |
| `test_aNewSubscriptionForgetsTheOldRecord`, `test_anUnknownPositionFallsBackToTheBalanceAndResyncs` | The leader's recorded position resets on re-subscription and resyncs when it's wrong |

[`StockSafety.t.sol`](contracts/test/StockSafety.t.sol) covers the Trade Guard's asset checks and the monitor:

| Test | What it proves |
|---|---|
| `test_monitorKeyCant…` (4 tests), `test_nobodyButTheMonitorKeyCanUseTheMonitorFunctions` | The monitor key can't list or remove tokens, set the owner's restrictions, rotate itself, trade, withdraw, change a vault or drive the executor; nobody else can act as the monitor |
| `test_theWorstAMonitorCanDoIsStopNewBuys` | A hostile restriction blocks buys only: holdings untouched, sells copied, the owner withdraws |
| `test_aStaleMonitorStopsNewBuys_sellsCarryOn`, `test_staleness_isMeasuredFromTheDataTime_notTheTransaction`, `test_heartbeatsOnlyMoveForward_andNeverAheadOfTheChain` | Stale data stops buys; heartbeats can't be faked forward |
| `test_theMostRestrictiveSourceWins`, `test_theMonitorClearingItsRestrictionLeavesTheOwners`, `test_noKeyCanClearAnOraclePause`, `test_noKeyCanClearATokenPause` | Restriction sources are independent |
| `test_closingOnly_blocksBuys_followsSells`, `test_halted_sellsStillFaceEveryOtherCheck`, `test_aRestrictionNeverLiquidates`, `test_aStaleMonitorDoesntBlockAnOwnersExit` | Sells are independent of restrictions, and nothing is liquidated |
| `test_aMultiplierChangeBlocksCopiesAroundIt` | No copies around a split until the price has caught up |

[`StockSafetyEdges.t.sol`](contracts/test/StockSafetyEdges.t.sol) holds the regressions from the security review:
- **Multiplier timing:** a feed round in the same second as the change doesn't clear the guard, a held feed keeps blocking until a real update, and the 24-hour window edges.
- **Every sale path under a block:** copied sells (owed, then retried), stop-loss and close, each logging its reason with trade ID 0.
- **A paused token at close:** it stays in the vault while the rest is withdrawn.
- **Owed sells across tokens:** a token blocked before its swap doesn't hold up the others, one swap per vault per sweep, never more than is owed.
- **Ownership and the monitor key:** the old key is revoked at rotation, the owner's override is logged, ownership can't be renounced.
- **Mainnet deploy:** it refuses a zero `MONITOR`.

The monitor's policy is unit-tested in [`apps/indexer/lib/monitor-policy.test.ts`](apps/indexer/lib/monitor-policy.test.ts), including cached and stale responses, duplicate addresses, unknown trading sessions and malformed entries. Against the live API in November 2026 it marks all 205 Stock Tokens `ACTIVE`.

The other tests use synthetic logs. The replay of real Robinhood Chain transactions described in [Trade identification](#trade-identification) found gaps they don't cover; fixtures from those transactions come with the fix.

---

## Status

Honest progress, updated as we build.

| Area | State |
|---|---|
| Product spec, brand, UX copy | Done |
| Landing page | Done |
| Build and CI: contracts compile, formatted, tested on every push | Done |
| Copy loop proven on testnets (Base Sepolia → Reactive Lasna → Base Sepolia) | Done: 6 trades copied in 1.0–1.6 s, mean 1.37 s |
| `AlonqReactive`: filtered subscriptions, parallel batch callbacks, leader add/remove from follower-count events, cron stop-loss sweep | Built, tested |
| Trade identification in the copy engine: same-transaction v4 `Swap` proof, any router, sized at what the pool swapped, each origin log once | Built, tested with events modelled on measured Robinhood Chain data, live on the testnet (the mock venue emits v4 `Swap`). The indexer's rankings still use `tx.from` ([details](#trade-identification)) |
| Automation health: funding, debt, last callback, pending batches, failed copies; user banner when copying is stopped | Built, tested |
| `AlonqExecutor`: callback auth, trade valuation, batching with per-vault gas cap, follower lists, leader position snapshots, sweep | Built, tested |
| `AlonqVault`: rules, sizing, price band, exposure cap, market-closed rule, stop-loss, sells-only/pause, close and withdraw | Built, tested |
| Sell copies against divergent histories: fraction fixed at detection, owed sells carried and retried | Built, tested (24 cases); live on the testnet (a half sell copied as half by both vaults) |
| Trade Guard and stock-safety monitor: ordered checks, asset restrictions by source, restrict-only monitor key with heartbeat, multiplier-change rule | Built, tested (28 contract cases, 11 policy cases); deployed on the testnet without a monitor key (optional there). App status card per stock not started |
| Copy execution hardening: once-per-vault copies keyed by origin log, gas budgets in one shared library (copy 1.5M × 4, sweep 1.5M × 4), gas-aware sale loops | Built, tested locally and on a Robinhood fork; live on the testnet: a 7M sweep callback delivered in full; a 6.35M copy callback is still to check |
| App loading states: one shape-morphing loader for every data wait, indexer requests time out at 12–13s | Built, tested |
| Compromised-callback limits: rolling 24-hour buy and copy limits per vault, owner-set | Built, tested (16 cases); live on the testnet with the defaults (5 × the per-trade cap, 20 copies a day) |
| Trade identification checked on 40 real Robinhood Chain transactions | Never wrong; 33 exact, 7 copied smaller or skipped ([details](#trade-identification)) |
| `AlonqVaultFactory`: one-transaction create + deposit + rules + follow | Built, tested |
| `TokenRegistry` (timelock, scaled prices, staleness and oracle-pause checks), `LeaderRegistry` | Built, tested |
| `UniswapV4Swap` adapter (PoolManager direct, multi-hop), fork-tested on Robinhood mainnet: 8 real copies in one callback, 2.2M gas | Built, tested |
| Full system live on testnets (Base Sepolia + Lasna) with the current code, redeployed 1 Dec 2026: buy and sell copies, a price-guard skip, a 7M cron sweep callback, indexed and shown in the app ([proof](#proof-of-execution)) | Done. Running out of lREACT stopped copying once, and the missed trades were lost (documented with the recovery) |
| Mainnet deployment and proof transactions | Not started (needs Chainlink feed addresses, REACT, Robinhood ETH) |
| App: discover traders, leader profile, copy setup, portfolio and vault dashboards, activity log, automation health | Built, running on the testnet deployment |
| Leader studio (testnet only): anyone can make the testnet leader buy and sell test stocks, signed on the server within fixed limits, and watch followers' copies arrive (`/app/studio`) | Built |

The order of work and dates are in [docs/implementation-plan.md](docs/implementation-plan.md).

---

## How ALONQ maps to the judging criteria

| Criterion | Evidence |
|---|---|
| **Execution** | The full system is live on Reactive Lasna + Base Sepolia, with 10 real leader trades and their Reactive callbacks linked in [Proof of execution](#proof-of-execution). Real Robinhood trades are replayed and fork-tested, the test suites pass, and the app runs on the testnet deployment. A Robinhood mainnet deploy is next ([Status](#status)). |
| **Integration** | Reactive is the copy engine: filtered subscriptions added and removed at runtime, `react()` decision logic, parallel authenticated callbacks, self-continuing batches, cron sweeps ([step-by-step walkthrough](#reactive-walkthrough)). Remove Reactive and the product needs a custodial bot. |
| **Usefulness** | A proven behaviour (copy trading) made safer for a new, growing asset class, with real users on both sides (followers and leaders) and a path to a company. |
| **Craft** | Plain-language rules, every copy explained, a distinct brand and motion system, clean contracts with clear responsibilities, documented design decisions. |

---

## Roadmap

| Phase | Scope |
|---|---|
| **Buildathon (by 5 Dec 2026)** | Mainnet loop, guards, copy log, core app screens, proof transactions, demo video |
| **v1 (Q1 2027)** | High-water-mark leader fees, protocol fee, follow several leaders per vault, trader backtests, mobile PWA, audit |
| **Later** | Portfolio mirroring (copy a leader's basket on a schedule), opt-in mode for stock-linked tokens with stricter caps, more chains with tokenized stocks, SDK so wallets can embed ALONQ vaults |

---

## Team

**James Victor**, Web3 frontend engineer and solo founder · Abuja, Nigeria · [@codeX_james](https://x.com/codeX_james)

---

## Disclaimer

ALONQ is experimental software built for a hackathon. It is not financial advice and has not been audited. Stock Tokens are issued by Robinhood and are not offered to U.S. persons or residents of restricted jurisdictions; check eligibility before use.

## License

MIT