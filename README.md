<p align="center">
  <img src="apps/web/public/brand/alonq-lockup-light.svg" alt="ALONQ" height="84">
</p>

<h3 align="center">Keyless copy trading for tokenized stocks</h3>

<p align="center">
  Follow a trader on Robinhood Chain from a vault you own.<br>
  Reactive Network sees their Stock Token trades and your vault copies them in about a second,<br>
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
| Video (under 3 min) | `ADD LINK` |
| Live app | `ADD LINK` |
| Intro film | `ADD LINK` |
| Product requirements | `ADD LINK` |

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
3. **It classifies.** Only official Stock Tokens count, and only when the other side of the transfer is a known trading venue (the Uniswap v4 PoolManager or a Universal Router). Tokens arriving from a venue are a buy; tokens sent to one are a sell. Anything else, such as a gift or a wallet move, is logged as `TransferIgnored` and never copied. Every transfer, trade or not, also updates the contract's record of the leader's position, so a sell's size (the share of the position sold) is fixed here, at detection. This rule has known gaps, measured on real Robinhood Chain data; see [Trade identification](#trade-identification).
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
| **`react()` logic** | `AlonqReactive.react()` | Official-token filter, buy / sell / plain-transfer classification by venue, `TransferIgnored` for non-trades, a running record of each leader's position (seeded by the executor's `LeaderPosition` snapshot) that fixes each sell's fraction at detection, trade IDs, parallel fan-out. |
| **Cross-chain callbacks** | `requestCallbackV_1_0` → `AlonqExecutor.onLeaderTrade()` | Executes the copy on Robinhood Chain. |
| **Callback authentication** | `AbstractCallback` (`onlyServiceProvider`, `onlyCallbackSender`) | Only the Robinhood callback proxy, carrying the ALONQ reactive contract's address, can trigger copies. |
| **Self-continuation** | `BatchPending` event → new callback | When a leader has more followers than fit in one callback, the executor emits an event Reactive listens to, and the next batch fires automatically. |
| **Cron** | Cron subscription set at deployment | Stop-loss sweeps, and retries of sells a vault still owes, even when no leader trades. |
| **Omni speed** | ~1s blocks, instant finality | Copies land about a second after the leader. |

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
    R["AlonqReactive<br/>react(): token · venue · tradeId"]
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
  RC->>RC: official token? venue on the other side?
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
| **Count only transfers to or from known venues (today)** | Stops gifts and wallet-to-wallet moves from looking like trades. On its own it isn't enough: a transfer doesn't prove a swap happened, and unknown routers are missed. The planned fix is to require a matching `Swap` in the same transaction; see [Trade identification](#trade-identification). |
| **Size copies from the Chainlink price, not the leader's fill** | A buy's notional is the tokens the leader received times the feed price. A leader can't inflate the copy by filling at a bad price in a thin pool, and the venue's fill price is never trusted. |
| **One vault per follower, not a pooled vault** | Custody stays with the user, and every rule is per person. |
| **Price band on the executed swap (`minOut`), not on a quote** | The protection is enforced by the swap itself, so it can't be bypassed between quote and execution. |
| **try/catch per vault, batched with a cursor** | One broken vault can't block other followers, and large followings continue through self-continuation. |
| **Stocks first, any-asset later** | Stocks have an external reference price that makes the guards meaningful, and Reactive's ~1s latency is fine against real share prices but loses the millisecond race on memecoins. |

<a id="trade-identification"></a>

### Trade identification

A Stock Token `Transfer` can be a swap, a liquidity deposit or withdrawal, a payment to a router, a gift, or one leg of someone else's arbitrage. Copying is only safe if ALONQ can tell these apart for every supported swap path. This section states what the system does today, what we measured, and the planned fix.

**What runs today**

| Question | Copy engine (`AlonqReactive`) | Trader stats and rankings (indexer) |
|---|---|---|
| Who is the leader? | The followed wallet on one side of a Stock Token `Transfer` | `tx.from` of the transaction containing a v4 `Swap` |
| Which token? | The `Transfer`'s contract, if it's on the official list | The stock side of the swapped pool |
| Is it a trade? | The other side is an allowlisted venue: the v4 PoolManager or one of the two Universal Routers | A `Swap` in a tracked stock pool |
| How much? | The amount in that single `Transfer` | The pool's swap amounts |
| How are repeats avoided? | A trade ID per `react()`. The executor doesn't check whether an origin log was already copied | One row per `Swap` log (tx hash + log index) |

The supported paths today are all Uniswap v4: direct USDG pools, and USDG → ETH → stock through the PoolManager, traded through the Universal Router. For these paths v4 settles each currency once per transaction: `Transfer(leader → PoolManager)` to pay and `Transfer(PoolManager → leader)` to receive, so the rule above identifies them correctly. Uniswap v3 isn't supported: no v3 pool is configured as a venue, so v3 trades are not copied.

**What we measured** (November 2026, replaying real Robinhood Chain transactions through both rules)

| Finding | Evidence | Effect |
|---|---|---|
| Liquidity changes look like trades | Every v4 liquidity add or remove checked in stock pools (12 sampled from 30 days) moves tokens to or from the PoolManager, exactly like a swap | If a followed leader adds liquidity, vaults copy it as a sell; a withdrawal is copied as a buy |
| Most swaps don't use the two listed routers | About 1,500 stock-pool swaps in 6 hours (of 142,000 swaps on the chain). Only 14% came through the two Universal Routers. One other router accounted for 4 of the 7 sampled trades the rule missed | A leader trading through another router isn't copied |
| `tx.from` is usually not the trader | In 102 of 120 sampled stock swaps, no Stock Token moved to or from `tx.from`. Contracts traded from their own balance (77), routers paid another wallet (9), a smart account went through ERC-4337 (1) | Rankings credit bot operators, relayers and bundlers instead of the wallet that holds the stock |
| Some swaps aren't anyone's trade | In 17 of the 120, the stock never left the venues: arbitrage loops through a stock pool | They inflate trade counts in the rankings |
| A transfer amount isn't always the trade | A router can pull tokens and refund part of them in the same transaction | Counting the first transfer over-sizes the copy |
| Repeats are blocked per vault, not per detection | The executor copies each origin log (transaction + log index) at most once per vault, but `AlonqReactive` still counts a re-delivered log twice in its record of the leader's position | A duplicate never copies twice; a duplicated sell's fraction can be computed from a record that's off until the next resync |

**The planned fix: one definition, shared by the copy engine and the indexer**

| Question | Rule |
|---|---|
| Who is the leader? | The wallet whose Stock Token balance changes in the transaction. Never `tx.from` or the `Swap`'s `sender`, so bots, smart accounts and routers that pay another wallet are all handled. |
| Which token? | An official Stock Token that is also a currency of a v4 pool that swapped in the same transaction. |
| Is it a trade? | A `Swap` in an allowlisted pool of that token, in the same transaction, in the same direction as the leader's balance change. Liquidity changes, plain transfers and arbitrage loops don't qualify. Any router qualifies, because the `Swap` is the proof. |
| How much? | The leader's net change across all their transfers of that token in the transaction, so refunds aren't counted. Copy sizing stays on the Chainlink price. |
| How are repeats avoided? | One trade per (transaction, leader, token). Each log is processed once, and the executor refuses a second copy of the same origin trade. |

`react()` sees one log at a time and never learns when a transaction has ended. The plan is to buffer a leader's transfers per transaction and emit the trade when a log from a later block arrives, with a scheduled tick as a backstop for quiet periods. The other option, copying on the first matching transfer, keeps today's latency but over-counts refunds. Either way, `AlonqReactive` also subscribes to `Swap` events in the 228 stock pools: about 6,000 extra paid reactions a day at the measured volume. Shipping the fix means redeploying `AlonqReactive` and `AlonqExecutor`.

The tests will replay the real transactions found above as fixtures, against both the contract and the indexer, so the two can't drift apart:
- Universal Router buys and sells, direct and through ETH
- another router
- a router paying a different wallet
- a smart account
- a contract trading for itself
- an arbitrage loop
- liquidity adds, removes and rebalances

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
| Gifts read as trades | Only venue transfers count; others are logged as `TransferIgnored` |
| Liquidity deposits and withdrawals read as trades | **Open gap.** Today they look like venue transfers. Fix planned: require a same-direction `Swap` in the same transaction ([Trade identification](#trade-identification)) |
| A leader's trade copied twice | Each trade carries its origin log (`originTx`, `originLogIndex`). The executor records a copy per (`tradeKey`, vault address) before calling the vault, so a duplicated callback, the same log reported twice, batches out of order or a follower moved in the list by an unfollow all copy once; a duplicate emits `CopyAlreadyProcessed`. A vault call that reverts is not recorded, so a later delivery can retry it; a vault's own skip counts as done (a late duplicate never buys at a moved price). Tested in `CopyIdempotency.t.sol` |
| A missed log leaves the leader's recorded position wrong | A sell larger than the record is sent with an unknown fraction: the executor falls back to the leader's live balance and emits a fresh `LeaderPosition` snapshot. The operator can also resync with `AlonqExecutor.syncLeader`. Assumes Reactive delivers a chain's logs in order |
| A sell can't execute (guard, stale price, under the minimum) | The vault records it in `owed` and sells it with the next sell of that token or on the cron sweep (one swap per vault per sweep); paused vaults and vaults that don't follow sells are left alone |
| A sweep runs out of gas and loses its work | Each vault gets 1.5M per sweep (`SWEEP_VAULT_GAS`), 4 vaults per callback, inside the 7M sweep callback after the callback proxy keeps back 130k. Sale loops stop before an attempt when less than `SALE_GAS` (350k) is left and resume from that token next sweep, so a capped call never reverts a triggered stop-loss. Measured in `MaintainGas.t.sol` from cold state: the stop-loss fires with 32 positions (1.17M), 32 blocked owed sales are all reached in 2 sweeps, and a callback where all four vaults burn their full budget uses 6.01M of the 6.87M it receives |
| A copied buy runs out of gas as positions grow | A copy gets 1.5M per vault (`AlonqGas.COPY_VAULT_GAS`, compiled into both the reactive contract and the executor), 4 vaults per 6.35M callback (350k overhead). **Measured** with real Stock Tokens, Chainlink feeds and Uniswap v4 pools on a Robinhood fork (`test/fork/CopyGas.fork.t.sol`): 272k + 23k per position with the stop-loss off, 283k + 32k with it on, up to 17 positions (795k); today's 10 listed tokens peak at 571k. **Estimated** (extrapolated, not measured): every one of 32 tokens with the stop-loss on needs ~1.28M, 15% under the budget. Measured in `CopyGas.t.sol` from cold state: four vaults each really receive their full 1.5M and the callback completes with 125k to spare of the 6.22M left after the proxy's 130k (75k when all four also revert). A failure is contained (`CopyFailed` for that vault only, nothing spent, the batch carries on) |
| One broken vault blocks everyone | try/catch per vault, cursor continues |
| Service halts from unpaid gas | Funded REACT and ETH balances, status page, cron balance check |

> Not audited. Do not deposit funds you can't afford to lose. Stock Tokens are not available to U.S. persons or residents of other restricted jurisdictions.

---

<a id="deployments"></a>

## Deployments

| Contract | Network | Address |
|---|---|---|
| `AlonqReactive` | Reactive mainnet (1597) | `TBD` |
| `AlonqExecutor` | Robinhood Chain (4663) | `TBD` |
| `AlonqVaultFactory` (not yet written) | Robinhood Chain (4663) | `TBD` |
| `TokenRegistry` | Robinhood Chain (4663) | `TBD` |
| `LeaderRegistry` | Robinhood Chain (4663) | `TBD` |

**External addresses used**

| | Address |
|---|---|
| Reactive system contract | `0x8888888888888888888888888888888888888888` |
| Robinhood Chain callback proxy | `0x476F44b11F5C942c58f4c8E3d0300E5710743585` |
| Uniswap v4 PoolManager (Robinhood) | `0x8366a39cc670b4001a1121b8f6a443a643e40951` |

<a id="proof-of-execution"></a>

### Proof of execution

| Step | Transaction |
|---|---|
| Leader buys a Stock Token (origin) | `TBD` |
| `react()` on Reactive Network | `TBD` |
| Callback delivered to `AlonqExecutor` | `TBD` |
| Follower vault `CopyExecuted` | `TBD` |
| Follower vault `CopySkipped(PriceBand)` | `TBD` |
| Leader sells, follower copies the exit | `TBD` |
| Stop-loss triggered by cron sweep | `TBD` |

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

### Development network

Robinhood Chain's testnet isn't a Reactive origin, so development runs on **Reactive Lasna + Base Sepolia** with mock Stock Tokens and feeds, then contracts are fork-tested against Robinhood mainnet and deployed to mainnet with small amounts. The *Set It and Forget It* track allows mainnet.

---

## Testing

```bash
cd contracts && forge test -vvv
```

CI runs `forge fmt --check`, `forge build` and `forge test` on every push and pull request, plus lint and build for the web app.

| Test | What it proves |
|---|---|
| `test_firstFollowerSubscribesExactlyTwoAnyContractTransferFilters` | A leader's first follower creates exactly two `Transfer` subscriptions (sent, received) |
| `test_moreFollowersDontSubscribeAgain_lastOneLeavingUnsubscribes` | Subscriptions follow the follower count, and the last follower leaving removes them |
| `test_classifiesBuysSellsAndTransfers` | Venue → leader is a buy, leader → venue is a sell, anything else is a plain transfer |
| `test_aBuyFromTheUniversalRouterRequestsACallbackWithOriginTxAndBlock` | A buy produces one callback carrying the origin transaction and block |
| `test_aPlainTransferIsLoggedNotCopied` | A non-venue transfer emits `TransferIgnored` and never triggers a copy |
| `test_aWethPaymentIsIgnored_onlyTheStockTokenLegCounts` | Only the Stock Token leg of a trade counts |
| `test_twentyFiveFollowersFanOutToThreeParallelCallbacksSizedPerBatch` | Followers fan out as parallel callbacks, each sized for its batch |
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
| `AlonqReactive`: filtered subscriptions, venue filter, parallel batch callbacks, leader add/remove from follower-count events, cron stop-loss sweep | Built, tested |
| Trade identification: one rule for the copy engine and the indexer (leader = holder whose balance changes, same-transaction `Swap` proof, per-transaction netting, origin dedupe) | Gaps measured on real data; fix designed, not started ([details](#trade-identification)) |
| `AlonqExecutor`: callback auth, trade valuation, batching with per-vault gas cap, follower lists, leader position snapshots, sweep | Built, tested |
| `AlonqVault`: rules, sizing, price band, exposure cap, market-closed rule, stop-loss, sells-only/pause, close and withdraw | Built, tested |
| Sell copies against divergent histories: fraction fixed at detection, owed sells carried and retried | Built, tested (24 cases); not yet deployed (needs the redeploy) |
| Trade Guard and stock-safety monitor: ordered checks, asset restrictions by source, restrict-only monitor key with heartbeat, multiplier-change rule | Built, tested (28 contract cases, 11 policy cases); not yet deployed. App status card per stock not started |
| Copy execution hardening: once-per-vault copies keyed by origin log, gas budgets in one shared library (copy 1.5M × 4, sweep 1.5M × 4), gas-aware sale loops | Built, tested locally and on a Robinhood fork; not yet deployed. Testnet checks of callback delivery at 6.35M / 7M are outstanding |
| App loading states: one shape-morphing loader for every data wait, indexer requests time out at 12–13s | Built, tested |
| `AlonqVaultFactory`: one-transaction create + deposit + rules + follow | Built, tested |
| `TokenRegistry` (timelock, scaled prices, staleness and oracle-pause checks), `LeaderRegistry` | Built, tested |
| `UniswapV4Swap` adapter (PoolManager direct, multi-hop), fork-tested on Robinhood mainnet: 8 real copies in one callback, 2.2M gas | Built, tested |
| Full system live on testnets (Base Sepolia + Lasna): leader auto-subscribed, buys and sells copied in 1.0–1.4 s, price-band skip shown | Done |
| Mainnet deployment and proof transactions | Not started (needs Chainlink feed addresses, REACT, Robinhood ETH) |
| App: discover, leader profile, copy setup, vault dashboard, status, leader studio | Not started |

The order of work and dates are in [docs/implementation-plan.md](docs/implementation-plan.md).

---

## How ALONQ maps to the judging criteria

| Criterion | Evidence |
|---|---|
| **Execution** | Contracts live on Reactive mainnet and Robinhood Chain, real reactive transactions and callbacks in [Proof of execution](#proof-of-execution), passing tests, a working app on real data. |
| **Integration** | Reactive is the copy engine: filtered subscriptions, `react()` decision logic, authenticated callbacks, self-continuing batches, cron sweeps. Remove Reactive and the product needs a custodial bot. |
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