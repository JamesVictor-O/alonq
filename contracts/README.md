# ALONQ contracts

Foundry workspace. Solidity 0.8.30.

| Contract | Chain | Role |
|---|---|---|
| `AlonqReactive` | Reactive Network (1597) | Watches leaders' Stock Token transfers, asks for callbacks |
| `AlonqExecutor` | Robinhood Chain (4663) | Authenticated callback recipient, walks follower vaults in batches |
| `AlonqVault` | Robinhood Chain | One per follower; holds funds, enforces the follower's rules |
| `TokenRegistry` | Robinhood Chain | Official Stock Tokens and their Chainlink feeds, behind a timelock |
| `LeaderRegistry` | Robinhood Chain | Leader opt-in, fee, listing |

```bash
./setup.sh          # first time only: installs forge-std, reactive-lib-omni, OpenZeppelin
forge build
forge test -vvv
```

Fork tests against Robinhood mainnet run when `ROBINHOOD_RPC` is set:
`ROBINHOOD_RPC=https://rpc.mainnet.chain.robinhood.com forge test --match-path "test/fork/*" -vv`.

**Trade identification.** `AlonqReactive` counts a followed leader's Stock Token transfer as a trade only when the
same transaction swapped that token, in the same direction, in a registered Uniswap v4 pool (`setPools`; the deploy
registers every pool of each listed token from `config/robinhood-pools.json`, made by `pnpm stock-pools`). The amount is
capped at what the pools swapped, per transaction, token and direction, so leaders sharing one transaction share
that cap; each origin log is applied once. `test/TradeIdentification.t.sol` covers buys,
sells, routers, refunds, gifts, liquidity, unregistered pools and duplicates; the rules and limits are in
[Trade identification](../README.md#trade-identification) in the main README.

**Followers.** `AlonqExecutor` keeps each leader's followers in fixed slots (an unfollow empties its slot) and records
the block each vault followed in, so a trade's batches never skip or repeat a follower and never reach one who joined
after the trade.

**Sell copies.** A sell's fraction (`amount / leaderPositionBefore`) is fixed in `AlonqReactive` when the
trade is detected, from its record of the leader's position. The executor seeds that record with
`LeaderPosition` events when a leader gets their first follower, and `syncLeader` resyncs it. Each vault
carries `owed[token]`, the sells it couldn't complete yet, and `maintain()` (the cron sweep) retries them.
`test/SellDivergence.t.sol` covers the divergent histories.

**Trade Guard and stock safety.** `TokenRegistry` keeps each asset's restrictions (`CLOSING_ONLY`, `HALTED`) per
source: the owner (`restrict` / `clearRestriction`) and a restrict-only monitor key (`monitorRestrict` /
`monitorClear` / `heartbeat`). `quote()` adds the token's own pause and multiplier state and the monitor's
freshness. `AlonqVault._price` applies them in a fixed order; restrictions and a stale monitor block buys only.
Deploys set the key with `MONITOR` (required and non-zero in `DeployRobinhood`). The owner can rotate the key
(and so clear monitor restrictions, logged as `MonitorChanged` then `RestrictionCleared`) but can't remove it or
renounce ownership. `test/StockSafety.t.sol` and `test/StockSafetyEdges.t.sol` cover it.

**Gas budgets** live in `src/libraries/AlonqGas.sol`, compiled into both `AlonqReactive` and `AlonqExecutor`:
1.5M per vault and 4 vaults per copy callback (6.35M with 350k overhead); 1.5M per vault and 4 vaults per 7M sweep
callback. `test/CopyGas.t.sol` and `test/MaintainGas.t.sol` check the arithmetic and measure the worst cases from cold
state; `test/fork/CopyGas.fork.t.sol` measures real copied buys. The maximum callback gas Reactive delivers isn't
documented: confirm 6.35M and 7M callbacks on testnet before mainnet.

**Rolling limits.** Each vault caps copied buys (`dailyBuyUsd`, default 5 × `maxPerTradeUsd`) and copies (`dailyCopies`,
default 20) over a 24-hour window that refills continuously; only successful copies count, and sweep and stop-loss
sales don't. The owner sets them with `setLimits`. They bound what a compromised callback path can do:
`test/CopyLimits.t.sol`. Real Robinhood Chain transactions replay through the trade rule in `test/TradeReplay.t.sol`
(fixtures: `pnpm trade-fixtures`). A lost batch continuation is re-requested with `AlonqExecutor.requestBatch` (deployer only; a cursor past the
leader's followers reverts `NoSuchBatch`). Repeated, concurrent or out-of-order recoveries copy each follower at most
once (`test/CopyIdempotency.t.sol`). There's no maximum trade age: a late recovery or redelivery can copy a trade long
after the leader made it, at the then-current price and within the vault's price guards and limits. A recovery for a
trade id that doesn't exist copies nothing but still costs a callback.

