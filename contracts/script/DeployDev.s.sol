// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { AlonqGas } from "../src/libraries/AlonqGas.sol";
import { DeployBase } from "./DeployBase.s.sol";
import { TokenRegistry } from "../src/TokenRegistry.sol";
import { MockERC20 } from "../src/dev/MockERC20.sol";
import { MockStockToken } from "../src/dev/MockStockToken.sol";
import { MockFeed } from "../src/dev/MockFeed.sol";
import { MockVenue } from "../src/dev/MockVenue.sol";
import { MockAdapter } from "../src/dev/MockAdapter.sol";

/// @notice The full ALONQ system for development: Base Sepolia (destination and origin) + Reactive Lasna.
/// Robinhood Chain's testnet isn't a Reactive origin, so dev runs on Base Sepolia with mock USDG, mock
/// NVDA/TSLA (with uiMultiplier and oraclePaused), mock Chainlink feeds, a mock sequencer uptime feed, a mock
/// venue for the leader to trade on, and MockAdapter for the vaults (its pool price can be pushed away from
/// the feed to demo the price guard).
///
///   forge script script/DeployDev.s.sol --multi --broadcast
///
/// Env: PRIVATE_KEY; EXECUTOR_FUNDING (Base Sepolia wei, default 0.002 ether); REACTIVE_FUNDING (lREACT wei,
/// default 0.3 ether); CRON_TOPIC (default 0 = no scheduled stop-loss sweep: every tick is billed).
contract DeployDev is DeployBase {
    address internal constant CALLBACK_PROXY = 0x476F44b11F5C942c58f4c8E3d0300E5710743585;
    address internal constant CRON_SOURCE = 0x0000000000000000000000000000000000fffFfF;

    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        uint256 destFork = vm.createFork("base_sepolia");
        uint256 rnkFork = vm.createFork("lasna");

        vm.selectFork(destFork);
        vm.startBroadcast(pk);
        MockERC20 usdg = new MockERC20("USD Global (ALONQ dev mock)", "USDG", 6);
        MockStockToken nvda = new MockStockToken("NVIDIA (ALONQ dev mock)", "NVDA");
        MockStockToken tsla = new MockStockToken("Tesla (ALONQ dev mock)", "TSLA");
        MockFeed nvdaFeed = new MockFeed(8, 181.4e8);
        MockFeed tslaFeed = new MockFeed(8, 412.1e8);
        MockFeed sequencer = new MockFeed(0, 0);
        sequencer.setAt(0, block.timestamp - 1 days); // up, past the grace period

        // Where the leader trades (its transfers are what AlonqReactive watches).
        MockVenue venue = new MockVenue(usdg);
        venue.setPrice(address(nvda), 181.4e6);
        venue.setPrice(address(tsla), 412.1e6);
        // What the vaults trade through. Its pool price can be pushed away from the feed.
        MockAdapter adapter = new MockAdapter(IERC20(address(usdg)));
        adapter.setPoolPrice(address(nvda), 181.4e6);
        adapter.setPoolPrice(address(tsla), 412.1e6);
        for (uint256 i; i < 2; i++) {
            MockStockToken t = i == 0 ? nvda : tsla;
            t.mint(address(venue), 1_000_000e18);
            t.mint(address(adapter), 1_000_000e18);
        }
        usdg.mint(address(venue), 100_000_000e6);
        usdg.mint(address(adapter), 100_000_000e6);
        vm.stopBroadcast();

        Config memory c;
        c.destChainId = 84_532;
        c.reactiveChainId = 5_318_007;
        c.callbackProxy = CALLBACK_PROXY;
        c.usdg = address(usdg);
        c.adapter = address(adapter);
        c.seeds = new TokenRegistry.Seed[](2);
        // Mock feeds don't tick by themselves: after an hour they're "held" (DevTrade ACTION=refresh).
        c.seeds[0] = TokenRegistry.Seed(address(nvda), nvdaFeed, 1 hours);
        c.seeds[1] = TokenRegistry.Seed(address(tsla), tslaFeed, 1 hours);
        c.venues = new address[](1);
        c.venues[0] = address(venue);
        // The mock venue emits Uniswap v4's Swap for its trades; its two pools prove the leader's trades.
        c.poolSource = address(venue);
        c.poolIds = new bytes32[](2);
        c.poolTokens = new address[](2);
        c.poolTokenIs0 = new bool[](2);
        (c.poolIds[0], c.poolIds[1]) = (venue.poolId(address(nvda)), venue.poolId(address(tsla)));
        (c.poolTokens[0], c.poolTokens[1]) = (address(nvda), address(tsla));
        c.sequencerFeed = address(sequencer);
        c.maxHeldAge = 72 hours;
        c.feePerCopyUsd = 0; // testnet: free
        c.monitor = vm.envOr("MONITOR", address(0)); // optional on testnets
        c.batchSize = AlonqGas.MAX_COPY_BATCH; // the verified callback size (src/libraries/AlonqGas.sol)
        c.termsVersion = 1;
        c.blockedCountries = _blocked();
        c.cronTopic = vm.envOr("CRON_TOPIC", uint256(0));
        c.cronSource = c.cronTopic == 0 ? address(0) : CRON_SOURCE;
        c.executorFunding = vm.envOr("EXECUTOR_FUNDING", uint256(0.002 ether));
        c.reactiveFunding = vm.envOr("REACTIVE_FUNDING", uint256(0.3 ether));

        Core memory k = _deployCore(pk, c, destFork, rnkFork);

        vm.serializeAddress(KEY, "nvda", address(nvda));
        vm.serializeAddress(KEY, "tsla", address(tsla));
        vm.serializeAddress(KEY, "nvdaFeed", address(nvdaFeed));
        vm.serializeAddress(KEY, "tslaFeed", address(tslaFeed));
        vm.serializeAddress(KEY, "sequencerFeed", address(sequencer));
        vm.serializeAddress(KEY, "venue", address(venue));
        _write(k, c, "./deployments/dev-base-sepolia-lasna.json");
    }
}
