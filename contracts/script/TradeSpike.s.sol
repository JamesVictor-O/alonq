// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Script, console } from "forge-std/Script.sol";
import { MockERC20 } from "../src/dev/MockERC20.sol";
import { MockVenue } from "../src/dev/MockVenue.sol";

/// @notice Phase 1.1: the leader buys mock NVDA on the venue on Base Sepolia. If the loop works, a
/// react() appears on Lasna and a SpikeCopied event on the receiver about a block or two later.
///
///   forge script script/TradeSpike.s.sol --rpc-url base_sepolia --broadcast
///
/// Env: LEADER_PRIVATE_KEY (default: PRIVATE_KEY), BUY_USDG in USDG units (default 50e6 = $50).
contract TradeSpike is Script {
    function run() external {
        uint256 pk = vm.envOr("LEADER_PRIVATE_KEY", vm.envUint("PRIVATE_KEY"));
        uint256 buyUsdg = vm.envOr("BUY_USDG", uint256(50e6));

        string memory json = vm.readFile("./deployments/spike-lasna-base-sepolia.json");
        MockERC20 usdg = MockERC20(vm.parseJsonAddress(json, ".usdg"));
        address nvda = vm.parseJsonAddress(json, ".nvda");
        MockVenue venue = MockVenue(vm.parseJsonAddress(json, ".venue"));
        require(vm.addr(pk) == vm.parseJsonAddress(json, ".leader"), "this key is not the subscribed leader");

        vm.startBroadcast(pk);
        usdg.approve(address(venue), buyUsdg);
        uint256 out = venue.buy(nvda, buyUsdg);
        vm.stopBroadcast();

        console.log("Leader bought NVDA (wei):", out);
        console.log("Now watch the receiver for SpikeCopied:", vm.parseJsonAddress(json, ".receiver"));
    }
}
