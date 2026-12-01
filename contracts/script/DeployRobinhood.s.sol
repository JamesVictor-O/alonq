// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { console } from "forge-std/Script.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { AlonqGas } from "../src/libraries/AlonqGas.sol";
import { DeployBase } from "./DeployBase.s.sol";
import { TokenRegistry } from "../src/TokenRegistry.sol";
import { UniswapV4Adapter } from "../src/UniswapV4Adapter.sol";
import { IPoolManagerV4 } from "../src/interfaces/IPoolManagerV4.sol";
import { IAggregatorV3 } from "../src/interfaces/IAggregatorV3.sol";

/// @notice Production: Robinhood Chain (destination and origin) + Reactive mainnet.
///
///   forge script script/DeployRobinhood.s.sol --multi --broadcast
///
/// Every address marked TODO must be filled from its official source before this runs; the script refuses to
/// broadcast while any is zero. Sources:
///   - Stock Token addresses: Robinhood Chain docs, "Token Contracts" (docs.robinhood.com/chain/contracts).
///   - Chainlink feeds: Chainlink's Robinhood tokenized equities page (config/robinhood-feeds.json).
///   - Uniswap v4 PoolManager: docs.uniswap.org/contracts/v4/deployments.
///   - Stock Token pools: config/robinhood-pools.json (`pnpm stock-pools`, from the indexer's market sync).
///   - Callback proxy: dev.reactive.network (Robinhood Chain destination).
/// Env: PRIVATE_KEY, MONITOR (required, non-zero: the stock-safety monitor's key), FEE_RECIPIENT (optional),
/// EXECUTOR_FUNDING, REACTIVE_FUNDING, CRON_TOPIC.
contract DeployRobinhood is DeployBase {
    // Verified: fork-tested in test/fork/UniswapV4Adapter.fork.t.sol and apps/indexer/lib/chain.ts.
    address internal constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    address internal constant POOL_MANAGER = 0x8366a39CC670B4001A1121B8F6A443A643e40951;
    // From the Reactive docs (Robinhood Chain callback proxy); re-check before deploying.
    address internal constant CALLBACK_PROXY = 0x476F44b11F5C942c58f4c8E3d0300E5710743585;

    /// @notice No L2 Sequencer Uptime Feed for Robinhood Chain on Chainlink's list yet (checked 2026-11-25: it covers
    /// Arbitrum One, Base, Celo, Mantle, MegaETH, Metis, OP, Scroll, Soneium, X Layer and zkSync). address(0) makes
    /// AlonqConfig skip the check; prices are still bounded by each feed's age. When Chainlink publishes one,
    /// the owner sets it with AlonqConfig.setSequencer(feed, 1 hours): no redeploy. Never use another chain's feed.
    address internal constant SEQUENCER_FEED = address(0);

    // Stock Tokens, their Chainlink Standard Proxy feeds and measured live windows: config/robinhood-feeds.json
    // (verified onchain by `pnpm check-feeds`). Their buy and sell routes: config/routes/<SYMBOL>.json (picked
    // with Uniswap's V4Quoter by `pnpm find-routes`). Listed: tokens with a route within LIST_MAX_BPS of Chainlink.

    /// @dev One config entry; fields in alphabetical order, as vm.parseJson returns them.
    struct FeedEntry {
        address feed;
        uint256 liveStaleness;
        string symbol;
        address token;
    }

    function run() external {
        address monitor = _monitorKey(); // first: nothing is deployed without the stock-safety monitor
        TokenRegistry.Seed[] memory seeds = _seeds();

        uint256 pk = vm.envUint("PRIVATE_KEY");
        uint256 destFork = vm.createFork("robinhood");
        uint256 rnkFork = vm.createFork("reactive");

        vm.selectFork(destFork);
        vm.startBroadcast(pk);
        UniswapV4Adapter adapter =
            new UniswapV4Adapter(vm.addr(pk), IPoolManagerV4(POOL_MANAGER), IERC20(USDG));
        for (uint256 i; i < seeds.length; i++) {
            (bytes memory buyRoute, bytes memory sellRoute) = _routes(_symbol(i));
            adapter.setRoute(seeds[i].token, buyRoute, sellRoute);
        }
        vm.stopBroadcast();

        Config memory c;
        c.destChainId = 4663;
        c.reactiveChainId = 1597;
        c.callbackProxy = CALLBACK_PROXY;
        c.usdg = USDG;
        c.adapter = address(adapter);
        c.seeds = seeds;
        // Trades are proved by Uniswap v4 Swap events, which only the PoolManager emits: it is the one venue. Routers
        // (Universal Router or others) need no listing: the leader's transfer plus the pool's swap identifies them.
        c.venues = new address[](1);
        c.venues[0] = POOL_MANAGER;
        c.poolSource = POOL_MANAGER;
        (c.poolIds, c.poolTokens, c.poolTokenIs0) = _pools(seeds);
        c.sequencerFeed = SEQUENCER_FEED;
        c.maxHeldAge = 72 hours;
        c.monitor = monitor;
        c.feeRecipient = vm.envOr("FEE_RECIPIENT", address(0));
        c.feePerCopyUsd = 0; // set later with AlonqConfig.setFee (at most $0.50)
        c.batchSize = AlonqGas.MAX_COPY_BATCH; // the verified callback size (src/libraries/AlonqGas.sol)
        c.termsVersion = 1;
        c.blockedCountries = _blocked();
        c.cronTopic = vm.envOr("CRON_TOPIC", uint256(0));
        c.cronSource = c.cronTopic == 0 ? address(0) : 0x0000000000000000000000000000000000fffFfF;
        c.executorFunding = vm.envOr("EXECUTOR_FUNDING", uint256(0.01 ether));
        c.reactiveFunding = vm.envOr("REACTIVE_FUNDING", uint256(5 ether));

        Core memory k = _deployCore(pk, c, destFork, rnkFork);
        _write(k, c, "./deployments/robinhood-reactive.json");
    }

    /// @dev MONITOR, required on mainnet: unset or zero would deploy vaults with no monitor gate.
    function _monitorKey() internal view returns (address monitor) {
        monitor = vm.envOr("MONITOR", address(0));
        require(monitor != address(0), "MONITOR must be set to the stock-safety monitor's key (non-zero)");
    }

    string[] internal symbols; // of the listed seeds, in order

    /// @dev config/robinhood-feeds.json as registry seeds: every token with a measured live window and a working
    /// buy and sell route. Tokens without a route are left out, so followers never see failed copies for them.
    function _seeds() internal returns (TokenRegistry.Seed[] memory seeds) {
        FeedEntry[] memory entries =
            abi.decode(vm.parseJson(vm.readFile("./config/robinhood-feeds.json"), ".feeds"), (FeedEntry[]));
        uint256 n;
        for (uint256 i; i < entries.length; i++) {
            if (_routable(entries[i].symbol)) n++;
        }
        seeds = new TokenRegistry.Seed[](n);
        uint256 j;
        for (uint256 i; i < entries.length; i++) {
            if (!_routable(entries[i].symbol)) {
                console.log("not listed (no route):", entries[i].symbol);
                continue;
            }
            symbols.push(entries[i].symbol);
            require(
                entries[i].liveStaleness > 0,
                string.concat("run `pnpm check-feeds --write` for ", entries[i].symbol)
            );
            // casting to 'uint32' is safe because check-feeds caps liveStaleness at one day
            // forge-lint: disable-next-line(unsafe-typecast)
            seeds[j++] = TokenRegistry.Seed(
                entries[i].token, IAggregatorV3(entries[i].feed), uint32(entries[i].liveStaleness)
            );
        }
    }

    function _symbol(uint256 i) internal view returns (string memory) {
        return symbols[i];
    }

    function _routeFile(string memory symbol) internal pure returns (string memory) {
        return string.concat("./config/routes/", symbol, ".json");
    }

    /// @dev Listed only if its route exists and both legs are within LIST_MAX_BPS (default 100 = 1%) of Chainlink:
    /// wider, and the default 1% weekday guard would refuse its copies (most often the sells, in 1%-fee pools),
    /// leaving followers able to buy but not to follow the leader out.
    function _routable(string memory symbol) internal view returns (bool) {
        if (!vm.exists(_routeFile(symbol))) return false;
        string memory r = vm.readFile(_routeFile(symbol));
        if (!vm.keyExistsJson(r, ".buyBps") || vm.parseJsonBytes(r, ".sellRoute").length == 0) return false;
        // casting to 'int256' is safe because a basis-point threshold is tiny
        // forge-lint: disable-next-line(unsafe-typecast)
        int256 max = int256(vm.envOr("LIST_MAX_BPS", uint256(100)));
        int256 b = vm.parseJsonInt(r, ".buyBps");
        int256 s = vm.parseJsonInt(r, ".sellBps");
        return b <= max && b >= -max && s <= max && s >= -max;
    }

    /// @dev One config entry of config/robinhood-pools.json (`pnpm stock-pools`); fields in alphabetical order.
    struct PoolEntry {
        bytes32 id;
        string symbol;
        address token;
        bool tokenIs0;
    }

    /// @dev Every v4 pool of the listed tokens: whichever pool a leader trades, the swap proves it.
    function _pools(TokenRegistry.Seed[] memory seeds)
        internal
        view
        returns (bytes32[] memory ids, address[] memory toks, bool[] memory is0)
    {
        PoolEntry[] memory all = abi.decode(
            vm.parseJson(vm.readFile("./config/robinhood-pools.json"), ".pools"), (PoolEntry[])
        );
        uint256 n;
        for (uint256 i; i < all.length; i++) {
            if (_listed(seeds, all[i].token)) n++;
        }
        (ids, toks, is0) = (new bytes32[](n), new address[](n), new bool[](n));
        uint256 j;
        for (uint256 i; i < all.length; i++) {
            if (!_listed(seeds, all[i].token)) continue;
            (ids[j], toks[j], is0[j]) = (all[i].id, all[i].token, all[i].tokenIs0);
            j++;
        }
    }

    function _listed(TokenRegistry.Seed[] memory seeds, address token) internal pure returns (bool) {
        for (uint256 i; i < seeds.length; i++) {
            if (seeds[i].token == token) return true;
        }
        return false;
    }

    function _routes(string memory symbol) internal view returns (bytes memory, bytes memory) {
        string memory r = vm.readFile(_routeFile(symbol));
        return (vm.parseJsonBytes(r, ".buyRoute"), vm.parseJsonBytes(r, ".sellRoute"));
    }
}
