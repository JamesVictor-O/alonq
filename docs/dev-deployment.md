# Dev deployment runbook (Base Sepolia + Reactive Lasna)

The full ALONQ system on testnets, with mock tokens. Robinhood Chain's testnet isn't a Reactive origin, so
dev runs on Base Sepolia; the real Uniswap v4 adapter is fork-tested against Robinhood mainnet instead
(`test/fork/`).

| Chain | Contracts |
|---|---|
| Base Sepolia (84532) | `TokenRegistry` (mock NVDA and TSLA seeded, active immediately), `AlonqConfig` (fee, sequencer feed, max held age), `EligibilityRegistry`, `LeaderRegistry`, `AlonqExecutor`, `AlonqVaultFactory` + vault implementation; dev mocks: USDG, NVDA, TSLA (with `uiMultiplier`/`balanceOfUI`/`oraclePaused`), two Chainlink-style feeds, a sequencer uptime feed, `MockVenue` (where the leader trades), `MockAdapter` (the vaults' swap adapter, with a settable pool price) |
| Reactive Lasna (5318007) | `AlonqReactive`: two any-contract `Transfer` subscriptions per followed leader (added on the first follower, removed after the last), plus the executor's events |

All commands run from `contracts/` with `contracts/.env` loaded (`set -a; source .env; set +a`).

## Cost and funding

Measured on the 1 Dec 2026 deploy:
- **Lasna deploy gas:** about 0.4 lREACT at 100 gwei. Forge's estimate doubles the gas price, so pass `--legacy` to use the real one.
- **Base Sepolia deploy gas:** about 0.0001 ETH.
- **Running costs:**
  - Every `react()` run costs `AlonqReactive` about 0.018 lREACT. A leader's trade is about three runs (their USDG transfer, the stock transfer and the pool `Swap`), and each cron tick is one.
  - A copy callback costs `AlonqExecutor` about 0.0000055 ETH.
- **Funding:** give `AlonqReactive` at least 0.5 lREACT for a demo session (`REACTIVE_FUNDING`). If it runs dry it goes into debt, and Reactive drops every event until `coverDebt()`. The trades made meanwhile are lost, not queued; resync with `AlonqExecutor.syncLeader`. 0.0005 ETH is plenty for `AlonqExecutor` (`EXECUTOR_FUNDING`). Check both tanks any
time with `pnpm check-funding` from the repo root (any debt stops all execution). Get lREACT from Reactive's
faucet contract on Base Sepolia (1 ETH → 100 lREACT, never more than 5 ETH per transaction):

```bash
cast send 0x2afaFD298b23b62760711756088F75B7409f5967 "request(address)" $(cast wallet address --private-key $PRIVATE_KEY) \
  --value 0.01ether --rpc-url $BASE_SEPOLIA_RPC --private-key $PRIVATE_KEY
```

Spare fees can be recovered later: `AlonqReactive.withdrawFees` (owner) and `AlonqExecutor.withdrawFees`
(deployer).

## 1. Deploy

```bash
forge script script/DeployDev.s.sol --multi --broadcast --legacy --slow
```

Writes `deployments/dev-base-sepolia-lasna.json` (addresses, chain IDs and start blocks for the indexer).
The reactive contract's address is predicted from the deployer's Lasna nonce; if the script stops with
"reactive address != prediction", run it again. Optional: `CRON_TOPIC=0xd214e1d84db704ed42d37f538ea9bf71e44ba28bc1cc088b2f5deca654677a56`
(Cron10000, ~3 h) turns on the stop-loss sweep. Every tick is billed, so it's off by default.

## 2. Leader and followers

```bash
forge script script/DevSetup.s.sol --rpc-url $BASE_SEPOLIA_RPC --broadcast
```

The leader lists in `LeaderRegistry`. The follower signs an eligibility attestation (EIP-712, checked by the
factory) and creates two vaults with $100 each; the first vault's `FollowerCountChanged` makes Reactive
subscribe to the leader's transfers.

- **Vault A:** Balanced (copy 10% up to $25, 1% weekday / 2% off-hours price check, 40% per stock, $5 minimum).
- **Vault B:** the same with a 0.5% weekday check.

Give Reactive ~10 seconds to process the follower counts before trading.

## 3. Trade

```bash
T="forge script script/DevTrade.s.sol --rpc-url $BASE_SEPOLIA_RPC --broadcast"
ACTION=buy USD=300 $T                       # both vaults copy $25 (LIVE)
ACTION=sell SELL_BPS=5000 $T                # both sell half
ACTION=pump PUMP_BPS=80 $T; ACTION=buy $T   # A copies, B skips: PRICE_GUARD, 0.79% vs its 0.5%
ACTION=calm $T                              # pool back on the feed
ACTION=weekend TOKEN=tsla HOURS=30 $T       # TSLA's feed looks 30 h old: HELD mode, the 2% off-hours check
ACTION=pump TOKEN=tsla PUMP_BPS=150 $T; ACTION=buy TOKEN=tsla $T   # both copy in HELD mode
ACTION=pump TOKEN=tsla PUMP_BPS=310 $T; ACTION=buy TOKEN=tsla $T   # both skip: PRICE_GUARD, HELD, ~3% vs 2%
ACTION=split TOKEN=nvda $T                  # a 2-for-1 split: uiMultiplier x2, feed halves, raw balances unchanged
ACTION=refresh TOKEN=tsla $T                # mark the feed live again
```

Mock feeds don't tick by themselves: after an hour without `refresh` they're HELD, after 72 hours stale.

## 4. Check

Each vault logs `Copied(…, feedPrice, guardMode, latencyBlocks, originTx)` or
`Skipped(…, reason, guardMode, guardBps, deviationBps, originTx)`. Base Sepolia's public RPC only answers log
queries over **200 blocks or fewer**, so query from the leader's trade block:

```bash
V=$(jq -r .vaultA deployments/dev-vaults.json)
cast logs --address $V --from-block <block> --to-block <block+199> \
  "Skipped(uint256,address,address,bool,uint8,uint8,uint256,uint256,bytes32)" --rpc-url $BASE_SEPOLIA_RPC
```

Plain transfers by the leader are logged on Lasna as `AlonqReactive.TransferIgnored`.
