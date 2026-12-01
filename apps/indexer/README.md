# ALONQ indexer

Real Robinhood Chain traders for the app's Discover page, profiles and stock boards. Built with
[Ponder](https://ponder.sh).

## What it indexes

- **Markets** (`lib/markets.json`, from `pnpm sync-markets`): the official Stock Token list from Robinhood's
  public API (`api.robinhood.com/rhj/assets`), and every Uniswap v4 pool pairing one of them with native ETH or
  USDG at the standard fee tiers, plus ETH/USDG pools to price ETH. Pools are found by computing their IDs
  and reading their state, not from a hand-written list.
- **Trades:** every `Swap` in those pools. The trader is the transaction's sender (the swap's `sender` is the
  router). Each trade is valued in USD and stores the pool's mid price and next-block price for the copy
  replay.

  **Known gap:** `tx.from` is usually not the trader. In a November 2026 replay of 120 real stock swaps, no
  Stock Token moved to or from `tx.from` in 102. Contracts traded from their own balance, routers paid another
  wallet, and bundlers submitted for smart accounts. Another 17 were arbitrage loops where nobody's holdings
  changed, and they're still recorded as trades. The copy engine now identifies trades this way (and is checked on
  real transactions in `contracts/test/TradeReplay.t.sol`). The planned fix here is to take the trader as the wallet whose
  Stock Token balance changes in the transaction, using the same rule as the copy engine. See
  [Trade identification](../../README.md#trade-identification) in the main README.
- **New pools:** Stock Token pools created after the sync are recorded and listed at `/markets/health`; run
  `pnpm sync-markets` to start indexing them.

## API (`src/api`)

The web app's `IndexerSource` calls these; the bodies are the `TraderSource` types from
`apps/web/src/lib/traders`, computed with the same stats code as the web app.

| Route | Returns |
|---|---|
| `GET /meta` | data time, chain, tickers, counts |
| `GET /traders?period&sort&ticker&style&minHistory&claimed&cursor&limit` | ranked traders |
| `GET /traders/:address?period` | a profile (any address; unindexed ones come back empty) |
| `GET /stocks/:symbol?period` | traders ranked by PnL on one stock |
| `GET /search?q`, `GET /suggestions?count&minHistoryDays` | search and "Start here" |
| `GET /markets/health` | data lag and untracked pools |
| `GET /health/execution` | the copy engine's last trade and sweep callbacks, batches still pending, failed copies in 24 h, duplicates ignored, and how current the data is (`indexedThrough`) |
| `/graphql` | the raw tables |

## Run

```bash
cp .env.example .env.local     # set a dedicated RPC if you have one
pnpm --filter indexer dev      # API on http://localhost:42069
```

The web app reads it at `INDEXER_URL` (default `http://localhost:42069`). Re-sync markets now and then:
`pnpm --filter indexer sync-markets`.

**Backfill time:** about 5,000 Stock Token swaps happen every 100,000 blocks (~3 hours), and each block with a
swap is fetched once to learn who traded. On the public RPC, 30 days takes most of a day; a dedicated RPC takes
hours. After that it follows the chain live.

## Stock-safety monitor

`scripts/stock-monitor.ts` mirrors Robinhood's asset API into `TokenRegistry`'s monitor restrictions and posts a
heartbeat after every full cycle (policy in `lib/monitor-policy.ts`). Run it beside the indexer:

```bash
TOKEN_REGISTRY=0x… pnpm --filter indexer stock-monitor                   # dry run: prints the plan
TOKEN_REGISTRY=0x… MONITOR_PRIVATE_KEY=0x… pnpm --filter indexer stock-monitor --send
```

Keep `INTERVAL` (default 300 s) well under the registry's `maxMonitorAge` (default 1 hour). If it stops, vaults
refuse new buys once its last report is older than that; sells carry on. Each heartbeat is dated from the API
response's `Date` header (required: a missing or malformed one fails the cycle) less any `Age`; a cached
response it can't date, or data older than `MAX_DATA_AGE`
(default 600 s, must be under `maxMonitorAge`), fails the cycle with no heartbeat. Duplicate, malformed or missing
tokens are restricted (`CLOSING_ONLY`); a mostly malformed response fails the cycle.

Each cycle logs the response's `x-cache`, `Age`, `Date` and `Cache-Control`. In November 2026 every request was a
CloudFront miss (18 of 18, with and without compression) with a `Date` matching the request and no `Age` or
`Cache-Control`: the endpoint isn't being cached, so data is dated to the request. Cache hits have never been
observed, so how the CDN dates them is untested against the real service; the monitor refuses a hit it can't date.
**Required before mainnet:** run the monitor in dry-run mode for at least 48 hours across a weekend and a market open, and
confirm from its logs that every response is a miss, or a hit with an `Age`; that `Date` stays within a few
seconds of the monitor's clock (keep the host on NTP); and that no cycle failed unexpectedly. Then alert on any
cycle without a heartbeat and on `monitorAsOf` older than half of `maxMonitorAge`.

**Blocked vault sales.** The sweep retries a blocked sale every few hours. Every try is stored in
`vault_sale_attempt`; the activity list shows one `unsold` row per vault, token and reason (`attempts`, the last
try), resolved as `sold`, `withdrawn` (none left after a withdrawal) or `reason_changed`. The rule is one pure
function (lib/unsold.ts `step`): each vault/token pair remembers the last event applied (`sale_state`), so a
replayed or older event can't add a try, reopen an episode or resolve a newer one. Its key can only restrict tokens, clear
its own restrictions and post heartbeats, so keep it separate from the deployer key.

## Deploy

Any Node host with Postgres (Railway, Render, Fly): set `DATABASE_URL`, the RPC and `SWAPS_FROM_DAYS`, then run
`pnpm --filter indexer start --schema alonq`. Point the web app's `INDEXER_URL` at it.
