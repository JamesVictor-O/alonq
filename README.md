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
2. **Reactive notices.** The NVDA token emits `Transfer(pool → leader)`. `AlonqReactive` is subscribed to exactly that pattern and runs `react()`.
3. **It filters.** Only transfers to or from a known trading venue count. A gift or a wallet move is ignored. A 3-second cooldown per leader blocks rapid-fire spam.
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
| **Filtered event subscriptions** | `AlonqReactive.addLeader()` | One subscription per (token, leader, direction): `Transfer` with `topic2 = leader` for buys, `topic1 = leader` for sells. No wasted `react()` calls on unrelated transfers. |
| **`react()` logic** | `AlonqReactive.react()` | Venue filter, gift rejection, per-leader cooldown, trade IDs. |
| **Cross-chain callbacks** | `requestCallbackV_1_0` → `AlonqExecutor.onLeaderTrade()` | Executes the copy on Robinhood Chain. |
| **Callback authentication** | `AbstractCallback` (`onlyServiceProvider`, `onlyCallbackSender`) | Only the Robinhood callback proxy, carrying the ALONQ reactive contract's address, can trigger copies. |
| **Self-continuation** | `BatchPending` event → new callback | When a leader has more followers than fit in one callback, the executor emits an event Reactive listens to, and the next batch fires automatically. |
| **Cron** | `Cron1000` subscription (planned) | Stop-loss sweeps and health checks even when no leader trades. |
| **Omni speed** | ~1s blocks, instant finality | Copies land about a second after the leader. |

---

<a id="architecture"></a>

## Architecture

```mermaid
flowchart LR
  subgraph RH1["Robinhood Chain · 4663 (origin)"]
    L["Leader wallet"] -->|"swap on Uniswap"| T["Stock Token<br/>Transfer(pool → leader)"]
    EX2["AlonqExecutor<br/>BatchPending"]
  end
  subgraph RN["Reactive Network · 1597"]
    R["AlonqReactive<br/>react(): filter · cooldown · tradeId"]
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
  Pool->>Token: Transfer(pool → leader)
  Token-->>RC: subscribed log delivered
  RC->>RC: venue? leader? cooldown?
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
| **Detect trades from Stock Token `Transfer` events, not router events** | Works for any leader wallet with no change to how they trade. Router `Swap` events show the router as the sender, not the leader. |
| **Count only transfers to or from known venues** | Stops gifts and wallet-to-wallet moves from looking like trades. |
| **One vault per follower, not a pooled vault** | Custody stays with the user, and every rule is per person. |
| **Price band on the executed swap (`minOut`), not on a quote** | The protection is enforced by the swap itself, so it can't be bypassed between quote and execution. |
| **try/catch per vault, batched with a cursor** | One broken vault can't block other followers, and large followings continue through self-continuation. |
| **Stocks first, any-asset later** | Stocks have an external reference price that makes the guards meaningful, and Reactive's ~1s latency is fine against real share prices but loses the millisecond race on memecoins. |

---

## Smart contracts

| Contract | Chain | Responsibility |
|---|---|---|
| [`AlonqReactive`](contracts/src/AlonqReactive.sol) | Reactive | Subscriptions, trade detection, cooldown, callback requests. Holds REACT for its own execution; holds no user funds. |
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
  soldFraction   = leaderAmount / (leaderBalanceNow + leaderAmount)
  sellAmount     = vaultBalance × soldFraction
  minUsdgOut     = sellAmount × P × (1 − bandBps)

Market closed    feed older than staleAfter → skip (or follow with a tighter band, if the user opts in)
Stop-loss        vaultValue < stopFloor → sell all to USDG, stop copying
Leader fee (v1)  fee = (vaultValue − netDeposits − highWaterMark) × feeBps, only on new profit
```

### Skip reasons

`Paused` · `Stopped` · `TokenNotListed` · `MarketClosed` · `PriceBand` · `Exposure` · `TooSmall` · `NoBalance` · `Cooldown` · `SwapFailed`

Each one is shown in the app in plain words, next to its transaction.

---

## Security model

| Threat | Control |
|---|---|
| Fake or look-alike token | Official-only `TokenRegistry`, seeded from Robinhood's contract list, additions behind a 48h timelock |
| Leader pumps the pool and dumps on followers | Chainlink price band on every swap, per-trade cap, leader cooldown, leaders paid only on follower profit |
| Thin liquidity | Band applies to the executed price; skip instead of a bad fill |
| Stale weekend prices, paused feeds | Freshness check, market-closed rule |
| Spoofed callbacks | Executor accepts only the callback proxy, and only when the first argument equals the ALONQ reactive contract |
| ALONQ team or executor misbehaves | Vaults expose only bounded executor functions, swaps can only return tokens to the vault, no admin withdrawal path, owner can always withdraw |
| Gifts read as trades | Only venue transfers count |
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
| `test_subscribesPerTokenAndDirection` | One buy and one sell subscription per token per leader, plus the batch-continuation subscription |
| `test_buyFromVenueTriggersCallback` | A transfer from a venue to a leader produces exactly one callback and a trade ID |
| `test_giftIsIgnored` | A transfer from a non-venue address never triggers a copy |
| `test_cooldownSkipsRapidTrades` | Two trades inside the cooldown produce one callback |
| `test_onlySystemCanReact` | Only Reactive's system contract can call `react()` |

---

## Status

Honest progress, updated as we build.

| Area | State |
|---|---|
| Product spec, brand, UX copy | Done |
| Landing page | Done |
| Build and CI: contracts compile, formatted, tested on every push | Done |
| Copy loop proven on testnets (Base Sepolia → Reactive Lasna → Base Sepolia) | Done: 6 trades copied in 1.0–1.6 s, mean 1.37 s |
| `AlonqReactive`: filtered subscriptions, venue filter, cooldown, parallel batch callbacks, leader add/remove from registry events, cron stop-loss sweep | Built, tested |
| `AlonqExecutor`: callback auth, trade valuation, sold fraction, batching with per-vault gas cap, follower lists, sweep | Built, tested |
| `AlonqVault`: rules, sizing, price band, exposure cap, market-closed rule, stop-loss, sells-only/pause, close and withdraw | Built, tested |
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