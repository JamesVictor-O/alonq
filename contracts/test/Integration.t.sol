// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { AlonqVault } from "../src/AlonqVault.sol";
import { Rules } from "../src/libraries/AlonqTypes.sol";
import { Fixture } from "./utils/Fixture.sol";

/// @notice The whole loop on one chain: the leader trades, Reactive reacts, callbacks are relayed through
/// the proxy, the executor walks the followers, each vault applies its own rules.
contract IntegrationTest is Fixture {
    function test_leaderBuyThenSellIsCopiedByEveryFollower() public {
        AlonqVault[] memory v = _vaults(3);

        _leaderBuys(address(nvda), 2e18); // $362.80; 10% = $36.28, capped at $25
        assertEq(_relayAll(), 1);
        uint256 bought = 25e6 * 1e18 / NVDA_PRICE;
        for (uint256 i; i < v.length; i++) {
            assertEq(nvda.balanceOf(address(v[i])), bought, "each vault copied the buy");
            assertEq(usdg.balanceOf(address(v[i])), 75e6);
        }

        vm.warp(block.timestamp + rc.COOLDOWN());
        _leaderSells(address(nvda), 1e18); // half of their 2 NVDA
        assertEq(_relayAll(), 1);
        for (uint256 i; i < v.length; i++) {
            assertEq(nvda.balanceOf(address(v[i])), bought - bought / 2, "each vault sold half");
        }
    }

    function test_twentyFollowersAreAllCopiedInOneRoundTrip() public {
        AlonqVault[] memory v = _vaults(20);
        _leaderBuys(address(nvda), 1e18);
        assertEq(sys.callbacks(), 3, "three parallel callbacks requested at once");
        assertEq(_relayAll(), 3, "and no continuation needed");
        for (uint256 i; i < v.length; i++) {
            assertGt(nvda.balanceOf(address(v[i])), 0);
        }
    }

    function test_followersWhoJoinMidTradeAreReachedByContinuation() public {
        AlonqVault[] memory first = _vaults(8);
        _leaderBuys(address(nvda), 1e18); // planned for 8
        AlonqVault late1 = _newVault(makeAddr("late1"), 100e6, _rules());
        AlonqVault late2 = _newVault(makeAddr("late2"), 100e6, _rules());

        assertEq(_relayAll(), 2, "the planned batch, then one BatchPending continuation");
        assertGt(nvda.balanceOf(address(first[7])), 0);
        assertGt(nvda.balanceOf(address(late1)), 0);
        assertGt(nvda.balanceOf(address(late2)), 0);
    }

    function test_aPumpedPoolIsRefusedAndExplained() public {
        AlonqVault[] memory v = _vaults(2);
        swap.setPoolPrice(address(nvda), NVDA_PRICE * 10_300 / 10_000); // leader pushed the pool 3% up
        _leaderBuys(address(nvda), 1e18);
        _relayAll();
        for (uint256 i; i < v.length; i++) {
            assertEq(nvda.balanceOf(address(v[i])), 0, "followers didn't buy the top");
            assertEq(usdg.balanceOf(address(v[i])), 100e6);
        }
    }

    function test_cronSweepTriggersAStopLossWithoutAnyTrade() public {
        Rules memory r = _rules();
        r.stopFloor = 95e6;
        AlonqVault vault = _newVault(makeAddr("careful"), 100e6, r);
        _leaderBuys(address(nvda), 2e18);
        _relayAll(); // $25 of NVDA

        // NVDA falls 40% and the leader goes quiet. The cron sweep still catches it.
        nvdaFeed.set(108.84e8);
        swap.setPoolPrice(address(nvda), 108.84e6);
        _cronTick();
        assertEq(_relayAll(), 1);
        assertTrue(vault.stopped());
        assertEq(nvda.balanceOf(address(vault)), 0, "sold to USDG");
    }

    function test_aFullBatchFitsTheCallbackGas() public {
        // Eight vaults, each buying: the relay asserts the callback succeeds within its gas limit,
        // and every vault (each capped at VAULT_GAS) must have copied rather than run out of gas.
        AlonqVault[] memory v = _vaults(8);
        _leaderBuys(address(nvda), 1e18);
        uint256 before = gasleft();
        _relayAll();
        uint256 used = before - gasleft();
        emit log_named_uint("gas for one full batch of 8 buys (incl. test overhead)", used);
        for (uint256 i; i < v.length; i++) {
            assertGt(nvda.balanceOf(address(v[i])), 0);
        }
        assertLt(used, rc.TRADE_CALLBACK_GAS());
    }
}
