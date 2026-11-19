// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Script, console } from "forge-std/Script.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { MockVenue } from "../src/dev/MockVenue.sol";
import { MockSwap } from "../src/dev/MockSwap.sol";
import { MockFeed } from "../src/dev/MockFeed.sol";

/// @notice Dev actions on Base Sepolia, after DeployDev and DevSetup.
///
///   ACTION=buy  forge script script/DevTrade.s.sol --rpc-url $BASE_SEPOLIA_RPC --broadcast
///
/// ACTION:
///   buy     the leader buys USD (default 300, in dollars) of TOKEN (nvda|tsla, default nvda) on the venue
///   sell    the leader sells SELL_BPS (default 5000 = half) of their TOKEN on the venue
///   pump    push the vaults' pool price PUMP_BPS (default 80 = 0.8%) above the feed: vault A (band 1%)
///           copies, vault B (band 0.5%) skips with PriceBand
///   calm    put the pool price back on the feed
///   refresh mark both feeds as updated now (mock feeds don't tick by themselves)
contract DevTrade is Script {
    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        uint256 leaderPk = vm.envOr("LEADER_PRIVATE_KEY", pk);
        string memory action = vm.envOr("ACTION", string("buy"));
        string memory sym = vm.envOr("TOKEN", string("nvda"));
        string memory json = vm.readFile("./deployments/dev-base-sepolia-lasna.json");
        address token = vm.parseJsonAddress(json, string.concat(".", sym));
        MockFeed feed = MockFeed(vm.parseJsonAddress(json, string.concat(".", sym, "Feed")));
        MockVenue venue = MockVenue(vm.parseJsonAddress(json, ".venue"));
        MockSwap swap = MockSwap(vm.parseJsonAddress(json, ".swap"));
        IERC20 usdg = IERC20(vm.parseJsonAddress(json, ".usdg"));
        uint256 refPrice = uint256(feed.answer()) / 100; // 8 → 6 decimals

        bytes32 a = keccak256(bytes(action));
        if (a == keccak256("buy")) {
            uint256 usd = vm.envOr("USD", uint256(300)) * 1e6;
            vm.startBroadcast(leaderPk);
            usdg.approve(address(venue), usd);
            uint256 out = venue.buy(token, usd);
            vm.stopBroadcast();
            console.log("leader bought (token wei):", out);
        } else if (a == keccak256("sell")) {
            uint256 bal = IERC20(token).balanceOf(vm.addr(leaderPk));
            uint256 amount = bal * vm.envOr("SELL_BPS", uint256(5000)) / 10_000;
            vm.startBroadcast(leaderPk);
            IERC20(token).approve(address(venue), amount);
            uint256 out = venue.sell(token, amount);
            vm.stopBroadcast();
            console.log("leader sold (token wei):", amount, "for USDG:", out);
        } else if (a == keccak256("pump")) {
            uint256 bps = vm.envOr("PUMP_BPS", uint256(80));
            vm.startBroadcast(pk);
            swap.setPoolPrice(token, refPrice * (10_000 + bps) / 10_000);
            vm.stopBroadcast();
            console.log("pool pushed above the feed by bps:", bps);
        } else if (a == keccak256("calm")) {
            vm.startBroadcast(pk);
            swap.setPoolPrice(token, refPrice);
            vm.stopBroadcast();
            console.log("pool back on the feed price");
        } else if (a == keccak256("refresh")) {
            vm.startBroadcast(pk);
            feed.set(feed.answer());
            vm.stopBroadcast();
            console.log("feed marked fresh");
        } else {
            revert("ACTION must be buy, sell, pump, calm or refresh");
        }
    }
}
