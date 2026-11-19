# Dev deployment runbook (Base Sepolia + Reactive Lasna)

The full ALONQ system on testnets, with mock tokens. Robinhood Chain's testnet isn't a Reactive origin, so
dev runs on Base Sepolia; the real Uniswap v4 adapter is fork-tested against Robinhood mainnet instead
(`test/fork/`).

| Chain | Contracts |
|---|---|
| Base Sepolia (84532) | `TokenRegistry` (mock NVDA and TSLA seeded, active immediately), `LeaderRegistry`, `AlonqExecutor`, `AlonqVaultFactory` + vault implementation; dev mocks: USDG, NVDA, TSLA, two Chainlink-style feeds, `MockVenue` (where the leader trades), `MockSwap` (the vaults' swap adapter) |
| Reactive Lasna (5318007) | `AlonqReactive`: watches the leader registry, the executor and the leaders' NVDA/TSLA transfers |

All commands run from `contracts/` with `contracts/.env` loaded (`set -a; source .env; set +a`).

## Cost and funding

Dry-run estimate: about 0.44 lREACT of gas on Lasna plus 1 lREACT funding for `AlonqReactive`, and about
0.0002 ETH of gas on Base Sepolia plus 0.002 ETH funding for `AlonqExecutor`. Get lREACT from Reactive's
faucet contract on Base Sepolia (1 ETH → 100 lREACT, never more than 5 ETH per transaction):

```bash
cast send 0x2afaFD298b23b62760711756088F75B7409f5967 "request(address)" $(cast wallet address --private-key $PRIVATE_KEY) \
  --value 0.01ether --rpc-url $BASE_SEPOLIA_RPC --private-key $PRIVATE_KEY
```

Spare fees can be recovered later: `AlonqReactive.withdrawFees` (owner) and `AlonqExecutor.withdrawFees`
(deployer).

## 1. Deploy

```bash
forge script script/DeployDev.s.sol --multi --broadcast
```

Writes `deployments/dev-base-sepolia-lasna.json` (addresses, chain IDs and start blocks for the indexer).
The reactive contract's address is predicted from the deployer's Lasna nonce; if the script stops with
"reactive address != prediction", run it again. Optional: `CRON_TOPIC=0xd214e1d84db704ed42d37f538ea9bf71e44ba28bc1cc088b2f5deca654677a56`
(Cron10000, ~3 h) turns on the stop-loss sweep. Every tick is billed, so it's off by default.

## 2. Leader and followers

```bash
forge script script/DevSetup.s.sol --rpc-url $BASE_SEPOLIA_RPC --broadcast
```

The leader lists in `LeaderRegistry`; Reactive sees `LeaderListed` and subscribes to their NVDA and TSLA
transfers by itself. The follower creates two vaults with $100 each:

- **Vault A:** the PRD defaults (copy 10% up to $25, band 1%, 40% per stock, skip when the market is closed).
- **Vault B:** the same with a 0.5% band.

Give Reactive ~10 seconds to process the listing and the follower counts before trading.

## 3. Trade

```bash
ACTION=buy  USD=300 forge script script/DevTrade.s.sol --rpc-url $BASE_SEPOLIA_RPC --broadcast  # both vaults copy $25
ACTION=sell SELL_BPS=5000 forge script script/DevTrade.s.sol --rpc-url $BASE_SEPOLIA_RPC --broadcast  # both sell half
ACTION=pump PUMP_BPS=80 forge script script/DevTrade.s.sol --rpc-url $BASE_SEPOLIA_RPC --broadcast  # pool 0.8% above the feed
ACTION=buy  forge script script/DevTrade.s.sol --rpc-url $BASE_SEPOLIA_RPC --broadcast  # A copies, B skips: PriceBand
ACTION=calm forge script script/DevTrade.s.sol --rpc-url $BASE_SEPOLIA_RPC --broadcast  # pool back on the feed
```

Wait at least 3 seconds between leader trades (the cooldown). Mock feeds count as fresh for 7 days;
`ACTION=refresh` (with `TOKEN=nvda|tsla`) resets that.

## 4. Check

```bash
D=deployments/dev-base-sepolia-lasna.json
cast logs --address $(jq -r .reactive $D) "TradeDetected(uint256,address,address,bool,uint256)" \
  --from-block $(( $(cast block-number --rpc-url $LASNA_RPC) - 500 )) --rpc-url $LASNA_RPC
```

Each vault logs `CopyExecuted` or `CopySkipped(reason)`. Base Sepolia's public RPC only answers log queries
over **200 blocks or fewer**, so query from the leader's trade block (`--from-block <block> --to-block <block+199>`).
