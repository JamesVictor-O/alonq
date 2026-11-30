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

**Trade identification.** `AlonqReactive` treats a Stock Token `Transfer` between a followed leader and an
allowlisted venue (v4 PoolManager, Universal Router) as a trade. A replay of real Robinhood Chain transactions
found gaps:
- liquidity changes look like trades;
- routers outside the allowlist are missed;
- a refunding router over-sizes the copy;
- the executor doesn't stop an origin log being copied twice.

The planned fix and the measurements are in [Trade identification](../README.md#trade-identification) in the
main README.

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
