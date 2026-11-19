// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { DeployBase } from "./DeployBase.s.sol";
import { TokenRegistry } from "../src/TokenRegistry.sol";
import { MockERC20 } from "../src/dev/MockERC20.sol";
import { MockStockToken } from "../src/dev/MockStockToken.sol";
import { MockFeed } from "../src/dev/MockFeed.sol";
import { MockVenue } from "../src/dev/MockVenue.sol";
import { MockSwap } from "../src/dev/MockSwap.sol";

/// @notice The full ALONQ system for development: Base Sepolia (destination) + Reactive Lasna.
/// Robinhood Chain's testnet isn't a Reactive origin, so dev runs on Base Sepolia with mock USDG,
/// mock NVDA/TSLA, mock Chainlink feeds, a mock venue for the leader to trade on, and MockSwap as the
/// vaults' swap adapter (the real Uniswap v4 adapter is fork-tested against Robinhood mainnet).
///
///   forge script script/DeployDev.s.sol --multi --broadcast
///
/// Env: PRIVATE_KEY; EXECUTOR_FUNDING (Base Sepolia wei, default 0.002 ether);
/// REACTIVE_FUNDING (lREACT wei, default 1 ether); CRON_TOPIC (default 0 = no stop-loss sweep; every
/// cron tick is billed, so enable it only when testing stop-loss).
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
        MockStockToken nvda = new MockStockToken("NVIDIA Stock Token (ALONQ dev mock)", "NVDA");
        MockStockToken tsla = new MockStockToken("Tesla Stock Token (ALONQ dev mock)", "TSLA");
        MockFeed nvdaFeed = new MockFeed(8, 154.13e8);
        MockFeed tslaFeed = new MockFeed(8, 412.1e8);

        // Where the leader trades (its transfers are what AlonqReactive watches).
        MockVenue venue = new MockVenue(usdg);
        venue.setPrice(address(nvda), 154.13e6);
        venue.setPrice(address(tsla), 412.1e6);
        // What the vaults trade through. Its pool price can be pushed away from the feed to show skips.
        MockSwap swap = new MockSwap(IERC20Metadata(address(usdg)));
        swap.setPoolPrice(address(nvda), 154.13e6);
        swap.setPoolPrice(address(tsla), 412.1e6);
        for (uint256 i; i < 2; i++) {
            MockStockToken t = i == 0 ? nvda : tsla;
            t.mint(address(venue), 1_000_000e18);
            t.mint(address(swap), 1_000_000e18);
        }
        usdg.mint(address(venue), 100_000_000e6);
        usdg.mint(address(swap), 100_000_000e6);
        vm.stopBroadcast();

        Config memory c;
        c.destFork = "base_sepolia";
        c.reactiveFork = "lasna";
        c.destChainId = 84_532;
        c.reactiveChainId = 5_318_007;
        c.callbackProxy = CALLBACK_PROXY;
        c.usdg = address(usdg);
        c.swap = address(swap);
        c.seeds = new TokenRegistry.Seed[](2);
        // Mock feeds don't tick on their own: a week before "market closed" (refresh with MockFeed.set).
        c.seeds[0] = TokenRegistry.Seed(address(nvda), nvdaFeed, 7 days, "", "");
        c.seeds[1] = TokenRegistry.Seed(address(tsla), tslaFeed, 7 days, "", "");
        c.venues = new address[](2);
        (c.venues[0], c.venues[1]) = (address(venue), address(swap));
        c.cronTopic = vm.envOr("CRON_TOPIC", uint256(0));
        c.cronSource = c.cronTopic == 0 ? address(0) : CRON_SOURCE;
        c.minTrade = 1e6;
        c.executorFunding = vm.envOr("EXECUTOR_FUNDING", uint256(0.002 ether));
        c.reactiveFunding = vm.envOr("REACTIVE_FUNDING", uint256(1 ether));

        Core memory k = _deployCore(pk, c, destFork, rnkFork);

        vm.serializeAddress(KEY, "nvda", address(nvda));
        vm.serializeAddress(KEY, "tsla", address(tsla));
        vm.serializeAddress(KEY, "nvdaFeed", address(nvdaFeed));
        vm.serializeAddress(KEY, "tslaFeed", address(tslaFeed));
        vm.serializeAddress(KEY, "venue", address(venue));
        _write(k, c, "./deployments/dev-base-sepolia-lasna.json");
    }
}
