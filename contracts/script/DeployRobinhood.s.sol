// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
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
///   - Uniswap v4 PoolManager / Universal Router: docs.uniswap.org/contracts/v4/deployments.
///   - Rialto settlement contract: Rialto's documentation.
///   - Callback proxy: dev.reactive.network (Robinhood Chain destination).
/// Env: PRIVATE_KEY, FEE_RECIPIENT (optional), EXECUTOR_FUNDING, REACTIVE_FUNDING, CRON_TOPIC.
contract DeployRobinhood is DeployBase {
    // Verified: fork-tested in test/fork/UniswapV4Adapter.fork.t.sol and apps/indexer/lib/chain.ts.
    address internal constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    address internal constant POOL_MANAGER = 0x8366a39CC670B4001A1121B8F6A443A643e40951;
    address internal constant NVDA = 0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC;
    // From the Reactive docs (Robinhood Chain callback proxy); re-check before deploying.
    address internal constant CALLBACK_PROXY = 0x476F44b11F5C942c58f4c8E3d0300E5710743585;

    // TODO(mainnet): Uniswap Universal Router on Robinhood Chain (Uniswap v4 deployments page).
    address internal constant UNIVERSAL_ROUTER = address(0);
    // TODO(mainnet): Rialto's settlement contract (Rialto docs).
    address internal constant RIALTO = address(0);
    /// @notice No L2 Sequencer Uptime Feed for Robinhood Chain on Chainlink's list yet (checked 2026-11-25: it covers
    /// Arbitrum One, Base, Celo, Mantle, MegaETH, Metis, OP, Scroll, Soneium, X Layer and zkSync). address(0) makes
    /// AlonqConfig skip the check; prices are still bounded by each feed's age. When Chainlink publishes one,
    /// the owner sets it with AlonqConfig.setSequencer(feed, 1 hours): no redeploy. Never use another chain's feed.
    address internal constant SEQUENCER_FEED = address(0);

    // Stock Tokens, their Chainlink Standard Proxy feeds and measured live windows: config/robinhood-feeds.json
    // (verified onchain by `pnpm check-feeds`). Routes: only NVDA's is set below (fork-tested).
    // TODO(mainnet): a buy and sell route for every other token in the config, from quotes on a fork.

    /// @dev One config entry; fields in alphabetical order, as vm.parseJson returns them.
    struct FeedEntry {
        address feed;
        uint256 liveStaleness;
        string symbol;
        address token;
    }

    function run() external {
        require(UNIVERSAL_ROUTER != address(0), "TODO: Universal Router address");
        TokenRegistry.Seed[] memory seeds = _seeds();

        uint256 pk = vm.envUint("PRIVATE_KEY");
        uint256 destFork = vm.createFork("robinhood");
        uint256 rnkFork = vm.createFork("reactive");

        vm.selectFork(destFork);
        vm.startBroadcast(pk);
        UniswapV4Adapter adapter =
            new UniswapV4Adapter(vm.addr(pk), IPoolManagerV4(POOL_MANAGER), IERC20(USDG));
        // NVDA's deepest route: USDG → ETH (0.05%) → NVDA (0.05%), fork-tested.
        IPoolManagerV4.PoolKey memory usdgEth = IPoolManagerV4.PoolKey(address(0), USDG, 500, 10, address(0));
        IPoolManagerV4.PoolKey memory ethNvda = IPoolManagerV4.PoolKey(address(0), NVDA, 500, 10, address(0));
        IPoolManagerV4.PoolKey[] memory path = new IPoolManagerV4.PoolKey[](2);
        (path[0], path[1]) = (usdgEth, ethNvda);
        bytes memory buyRoute = abi.encode(path);
        (path[0], path[1]) = (ethNvda, usdgEth);
        adapter.setRoute(NVDA, buyRoute, abi.encode(path));
        vm.stopBroadcast();

        Config memory c;
        c.destChainId = 4663;
        c.reactiveChainId = 1597;
        c.callbackProxy = CALLBACK_PROXY;
        c.usdg = USDG;
        c.adapter = address(adapter);
        c.seeds = seeds;
        c.venues = new address[](RIALTO == address(0) ? 2 : 3);
        (c.venues[0], c.venues[1]) = (POOL_MANAGER, UNIVERSAL_ROUTER);
        if (RIALTO != address(0)) c.venues[2] = RIALTO;
        c.sequencerFeed = SEQUENCER_FEED;
        c.maxHeldAge = 72 hours;
        c.feeRecipient = vm.envOr("FEE_RECIPIENT", address(0));
        c.feePerCopyUsd = 0; // set later with AlonqConfig.setFee (at most $0.50)
        c.batchSize = 10;
        c.termsVersion = 1;
        c.blockedCountries = _blocked();
        c.cronTopic = vm.envOr("CRON_TOPIC", uint256(0));
        c.cronSource = c.cronTopic == 0 ? address(0) : 0x0000000000000000000000000000000000fffFfF;
        c.executorFunding = vm.envOr("EXECUTOR_FUNDING", uint256(0.01 ether));
        c.reactiveFunding = vm.envOr("REACTIVE_FUNDING", uint256(5 ether));

        Core memory k = _deployCore(pk, c, destFork, rnkFork);
        _write(k, c, "./deployments/robinhood-reactive.json");
    }

    /// @dev config/robinhood-feeds.json as registry seeds. Every entry must have a measured live window.
    function _seeds() internal view returns (TokenRegistry.Seed[] memory seeds) {
        FeedEntry[] memory entries =
            abi.decode(vm.parseJson(vm.readFile("./config/robinhood-feeds.json"), ".feeds"), (FeedEntry[]));
        seeds = new TokenRegistry.Seed[](entries.length);
        for (uint256 i; i < entries.length; i++) {
            require(
                entries[i].liveStaleness > 0,
                string.concat("run `pnpm check-feeds --write` for ", entries[i].symbol)
            );
            // casting to 'uint32' is safe because check-feeds caps liveStaleness at one day
            // forge-lint: disable-next-line(unsafe-typecast)
            seeds[i] = TokenRegistry.Seed(
                entries[i].token, IAggregatorV3(entries[i].feed), uint32(entries[i].liveStaleness)
            );
        }
    }
}
