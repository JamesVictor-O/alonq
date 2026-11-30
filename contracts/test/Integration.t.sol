// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { AlonqVault } from "../src/AlonqVault.sol";
import { Rules } from "../src/libraries/AlonqTypes.sol";
import { Fixture } from "./utils/Fixture.sol";

/// @notice The whole loop on one chain: the leader trades, Reactive reacts, callbacks are relayed through the
/// proxy, the executor walks the followers, each vault applies its own rules.
contract IntegrationTest is Fixture {
    function test_aLeaderBuyThenSellIsCopiedByEveryFollower() public {
        AlonqVault[] memory v = _vaults(3);
        _leaderBuys(address(nvda), 2e18); // $362.80; 10% = $36.28, capped at $25
        assertEq(_relayAll(), 1);
        uint256 bought = 25e6 * 1e18 / NVDA_PRICE;
        for (uint256 i; i < v.length; i++) {
            assertEq(nvda.balanceOf(address(v[i])), bought, "each vault copied the buy");
        }
        _leaderSells(address(nvda), 1e18, universalRouter); // half their 2 NVDA, through the router
        assertEq(_relayAll(), 1);
        for (uint256 i; i < v.length; i++) {
            assertEq(nvda.balanceOf(address(v[i])), bought - bought / 2, "each vault sold half");
        }
    }

    function test_aWethPaidBuyIsSizedInUsd() public {
        AlonqVault[] memory v = _vaults(1);
        // The leader pays 0.06 WETH for 1 NVDA: only the NVDA leg is a trade; it's worth $181.40.
        _react(_transferLog(address(weth), leader, poolManager, 0.06e18));
        _leaderBuys(address(nvda), 1e18);
        _relayAll();
        assertEq(usdg.balanceOf(address(v[0])), 100e6 - 18.14e6, "10% of $181.40");
    }

    function test_twentyFiveFollowersInOneRoundTrip() public {
        AlonqVault[] memory v = _vaults(25);
        _leaderBuys(address(nvda), 1e18);
        assertEq(sys.callbacks(), 7, "seven parallel callbacks of four");
        assertEq(_relayAll(), 7);
        for (uint256 i; i < v.length; i++) {
            assertGt(nvda.balanceOf(address(v[i])), 0);
        }
    }

    function test_aTransferIsNeverCopied() public {
        AlonqVault[] memory v = _vaults(2);
        _react(_transferLog(address(nvda), stranger, leader, 5e18)); // a gift
        assertEq(_relayAll(), 0);
        assertEq(nvda.balanceOf(address(v[0])), 0);
    }

    function test_aPumpedPoolIsRefused() public {
        AlonqVault[] memory v = _vaults(2);
        adapter.setPoolPrice(address(nvda), NVDA_PRICE * 10_300 / 10_000); // 3% up
        _leaderBuys(address(nvda), 1e18);
        _relayAll();
        for (uint256 i; i < v.length; i++) {
            assertEq(nvda.balanceOf(address(v[i])), 0, "followers didn't buy the top");
        }
    }

    function test_cronSweepTriggersAStopLossWithoutAnyTrade() public {
        Rules memory r = _rules();
        r.stopLossFloorUsd = 95e6;
        AlonqVault vault = _newVault("careful", 100e6, r);
        _leaderBuys(address(nvda), 2e18);
        _relayAll();
        nvdaFeed.set(90.7e8); // NVDA halves and the leader goes quiet
        adapter.setPoolPrice(address(nvda), NVDA_PRICE / 2);
        _cronTick();
        assertEq(_relayAll(), 1);
        assertTrue(vault.stopped());
        assertEq(nvda.balanceOf(address(vault)), 0);
    }
}
