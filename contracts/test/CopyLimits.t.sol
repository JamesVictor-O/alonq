// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Vm } from "forge-std/Test.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { AlonqVault } from "../src/AlonqVault.sol";
import { Rules, Mode, SkipReason, LeaderTrade } from "../src/libraries/AlonqTypes.sol";
import { Fixture } from "./utils/Fixture.sol";

/// @notice The vault's rolling 24-hour limits against a compromised callback path: every trade below is forged and
/// delivered through the executor's real entry point, each with a fresh origin log so the executor's once-per-vault
/// record can't stop it. Only the vault's own limits stand in the way.
///
/// Vault: $2,000, copy 10% up to $100 a trade, 40% per stock; default limits $500 of buys and 20 copies a day.
contract CopyLimitsTest is Fixture {
    uint256 internal constant ONE = 1e18;
    AlonqVault internal v;
    address internal owner;
    uint256 internal forged;

    function setUp() public override {
        super.setUp();
        v = _vault("owner");
        owner = makeAddr("owner");
    }

    function _vault(string memory name) internal returns (AlonqVault) {
        Rules memory r = _rules();
        r.maxPerTradeUsd = 100e6;
        return _newVault(name, 2000e6, r);
    }

    /// @dev A forged trade through the executor, as the callback proxy would deliver it. `usd`: the leader's buy
    /// in dollars (the follower copies 10%), or for a sell the fraction sold.
    function _forge(address token, bool isBuy, uint256 usdOrFraction) internal returns (SkipReason why) {
        uint256 price = token == address(nvda) ? NVDA_PRICE : TSLA_PRICE;
        uint256 amount = isBuy ? usdOrFraction * 1e18 / price : ONE;
        LeaderTrade memory t = LeaderTrade({
            tradeId: ++forged,
            leader: leader,
            token: token,
            isBuy: isBuy,
            amount: amount,
            originTx: keccak256(abi.encode("forged", forged)),
            originBlock: block.number,
            fraction: isBuy ? 0 : usdOrFraction,
            originLogIndex: forged
        });
        vm.recordLogs();
        vm.prank(PROXY);
        executor.onLeaderTrade(address(rc), t, 0, 4, 4);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        why = SkipReason.None;
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].emitter == address(v) && logs[i].topics[0] == AlonqVault.Skipped.selector) {
                (, uint8 r,,,,) = abi.decode(logs[i].data, (bool, uint8, uint8, uint256, uint256, bytes32));
                why = SkipReason(r);
            }
        }
    }

    function _spent(uint256 cashBefore) internal view returns (uint256) {
        return cashBefore - usdg.balanceOf(address(v));
    }

    function _left() internal view returns (uint256 buyLeft, uint256 copiesLeft) {
        (, buyLeft, copiesLeft) = v.limits();
    }

    // ----------------------------------------------------------- 1, 2. forged trades in volume

    function test_manyUniqueForgedBuys_spendAtMostTheDailyLimit() public {
        uint256 cash = usdg.balanceOf(address(v));
        for (uint256 i; i < 40; i++) {
            _forge(i % 2 == 0 ? address(nvda) : address(tsla), true, 100_000e6); // each claims a huge leader buy
        }
        assertEq(_spent(cash), 500e6, "exactly the $500 daily buy limit, across both tokens");
        (uint256 buyLeft,) = _left();
        assertEq(buyLeft, 0);
    }

    function test_manySmallForgedBuys_cantSlipUnderTheLimits() public {
        uint256 cash = usdg.balanceOf(address(v));
        for (uint256 i; i < 60; i++) {
            _forge(address(nvda), true, 100e6); // $10 copies
        }
        // (A forged trade states token units: dollars to units and back at the feed price rounds to the micro-dollar.)
        assertApproxEqAbs(_spent(cash), 200e6, 100, "the 20-copy limit binds first: 20 x $10");

        vm.prank(owner);
        v.setLimits(500e6, 1000); // allow many copies: now the dollar limit binds
        vm.warp(block.timestamp + 1 days);
        cash = usdg.balanceOf(address(v));
        for (uint256 i; i < 80; i++) {
            _forge(i % 2 == 0 ? address(nvda) : address(tsla), true, 100e6);
        }
        assertApproxEqAbs(_spent(cash), 500e6, 100, "50 x $10, then nothing");
    }

    function test_feesAreBoundedByTheCopyLimit() public {
        config.setFee(0.5e6, makeAddr("fee recipient"));
        for (uint256 i; i < 60; i++) {
            _forge(address(nvda), true, 100e6);
        }
        assertEq(usdg.balanceOf(makeAddr("fee recipient")), 20 * 0.5e6, "20 copies' fees, at most, per day");
    }

    // ------------------------------------------------------------------- 3. per-token exposure

    function test_forgedBuysCantPushOneStockPastItsShareOfTheVault() public {
        vm.prank(owner);
        v.setLimits(10_000e6, 1000); // out of the way: the per-stock limit (40%) must hold on its own
        for (uint256 i; i < 30; i++) {
            _forge(address(nvda), true, 100_000e6);
        }
        uint256 inNvda = nvda.balanceOf(address(v)) * NVDA_PRICE / ONE;
        assertLe(inNvda, v.vaultValue() * 4000 / 10_000 + 1e6, "at most 40% of the vault in NVDA");
        assertEq(uint8(_forge(address(nvda), true, 100_000e6)), uint8(SkipReason.StockLimit));
    }

    // ---------------------------------------------------- 4, 10. the rate limit and its refill

    function test_aCopyWhileRateLimited_isRefused_untilTheBucketRefills() public {
        for (uint256 i; i < 20; i++) {
            assertEq(uint8(_forge(address(nvda), true, 60e6)), uint8(SkipReason.None)); // $6 each
        }
        assertEq(uint8(_forge(address(nvda), true, 60e6)), uint8(SkipReason.DailyLimit), "the 21st");
        vm.warp(block.timestamp + 1 days / 20 - 1); // one second short of a copy's worth of refill
        assertEq(uint8(_forge(address(nvda), true, 60e6)), uint8(SkipReason.DailyLimit));
        vm.warp(block.timestamp + 1); // exactly 4,320 s: one copy back
        assertEq(uint8(_forge(address(nvda), true, 60e6)), uint8(SkipReason.None));
        assertEq(uint8(_forge(address(nvda), true, 60e6)), uint8(SkipReason.DailyLimit));
    }

    function test_afterAFullDay_aLegitimateTradeWorksAgain() public {
        for (uint256 i; i < 10; i++) {
            _forge(address(nvda), true, 100_000e6);
        }
        assertEq(uint8(_forge(address(tsla), true, 100_000e6)), uint8(SkipReason.DailyLimit));
        vm.warp(block.timestamp + 1 days);
        _warp(0, true); // fresh prices
        (uint256 buyLeft, uint256 copiesLeft) = _left();
        assertEq(buyLeft, 500e6, "fully refilled");
        assertEq(copiesLeft, 20);
        _leaderBuys(address(tsla), 2 * ONE); // a real trade, through Reactive
        _relayAll();
        assertGt(tsla.balanceOf(address(v)), 0);
    }

    // ---------------------------------------------------------------------------- boundaries

    function test_aBuyExactlyAtWhatsLeft_andJustOver() public {
        vm.prank(owner);
        v.setLimits(205e6, 100);
        assertEq(uint8(_forge(address(nvda), true, 1000e6)), uint8(SkipReason.None)); // $100
        assertEq(uint8(_forge(address(tsla), true, 1000e6)), uint8(SkipReason.None)); // $100: $5 left
        uint256 cash = usdg.balanceOf(address(v));
        (uint256 buyLeft,) = _left();
        assertApproxEqAbs(buyLeft, 5e6, 100, "about $5 left: the minimum");
        assertEq(uint8(_forge(address(nvda), true, 1000e6)), uint8(SkipReason.None), "bought");
        assertEq(_spent(cash), buyLeft, "shrunk to exactly what was left");
        assertEq(uint8(_forge(address(nvda), true, 1000e6)), uint8(SkipReason.DailyLimit), "nothing left");
    }

    function test_lessThanTheMinimumLeft_isASkip() public {
        vm.prank(owner);
        v.setLimits(104e6, 100);
        _forge(address(nvda), true, 1000e6); // $100: $4 left, under the $5 minimum
        uint256 cash = usdg.balanceOf(address(v));
        assertEq(uint8(_forge(address(tsla), true, 1000e6)), uint8(SkipReason.DailyLimit));
        assertEq(_spent(cash), 0);
    }

    /// Changing limits never erases what's been used: lowering then raising again gives no extra room, however often.
    function test_changingLimitsKeepsUsage_noExtraRoomFromToggling() public {
        for (uint256 i; i < 3; i++) {
            _forge(address(nvda), true, 1000e6); // ~$300 used of $500
        }
        (uint256 leftBefore,) = _left();
        vm.startPrank(owner);
        v.setLimits(100e6, 20); // lower: nothing left
        (uint256 l,) = _left();
        assertEq(l, 0);
        for (uint256 i; i < 5; i++) {
            v.setLimits(100e6, 20);
            v.setLimits(500e6, 20);
        }
        vm.stopPrank();
        (uint256 leftAfter,) = _left();
        assertEq(leftAfter, leftBefore, "the same room as before the changes");
    }

    function test_newVaultsGetTheDefaultLimits() public view {
        (AlonqVault.Limits memory set, uint256 buyLeft, uint256 copiesLeft) = v.limits();
        assertEq(set.dailyBuyUsd, 5 * 100e6, "five maximum-size buys");
        assertEq(set.dailyCopies, 20);
        assertEq(buyLeft, 500e6);
        assertEq(copiesLeft, 20);
    }

    function test_onlyTheOwnerSetsLimits_andTheyCantBeZero() public {
        vm.prank(address(executor));
        vm.expectRevert(AlonqVault.NotOwner.selector);
        v.setLimits(1e30, 1e6);
        vm.startPrank(owner);
        vm.expectRevert(AlonqVault.InvalidLimits.selector);
        v.setLimits(0, 10);
        vm.expectRevert(AlonqVault.InvalidLimits.selector);
        v.setLimits(10e6, 0);
        vm.stopPrank();
    }

    // -------------------------------------------------------------- 5, 6. failures, sells, retries

    function test_aFailedSwapUsesNoLimit() public {
        (uint256 buyBefore, uint256 copiesBefore) = _left();
        adapter.setBroken(true);
        assertEq(uint8(_forge(address(nvda), true, 1000e6)), uint8(SkipReason.ExecutionFailed));
        adapter.setBroken(false);
        adapter.setPoolPrice(address(nvda), NVDA_PRICE * 10_300 / 10_000);
        assertEq(uint8(_forge(address(nvda), true, 1000e6)), uint8(SkipReason.PriceGuard));
        (uint256 buyAfter, uint256 copiesAfter) = _left();
        assertEq(buyAfter, buyBefore);
        assertEq(copiesAfter, copiesBefore);
    }

    function test_sellsCountAsCopies_aBlockedSellStaysOwed_andTheSweepSellsItWithoutUsingTheLimit() public {
        vm.prank(owner);
        v.setLimits(500e6, 3);
        _forge(address(nvda), true, 1000e6); // copy 1: $100 of NVDA
        _forge(address(nvda), false, ONE / 4); // copy 2: sells a quarter
        _forge(address(nvda), false, ONE / 4); // copy 3
        uint256 held = nvda.balanceOf(address(v));
        assertEq(uint8(_forge(address(nvda), false, ONE / 2)), uint8(SkipReason.DailyLimit), "the 4th copy");
        assertEq(nvda.balanceOf(address(v)), held, "not sold yet");
        assertEq(v.owed(address(nvda)), held / 2, "but owed: the leader's sell isn't lost");
        _cronTick(); // the sweep sells what's owed: it can't open a position, so it uses no limit
        _relayAll();
        assertEq(nvda.balanceOf(address(v)), held - held / 2);
        (, uint256 copiesLeft) = _left();
        assertEq(copiesLeft, 0, "unchanged by the sweep");
    }

    // ---------------------------------------------------------- 7, 8. the owner's stop and exit

    function test_theOwnersPauseStopsEveryCopy_andTheyWithdrawEverything() public {
        _forge(address(nvda), true, 1000e6);
        vm.prank(owner);
        v.setMode(Mode.Paused);
        (uint256 buyLeft, uint256 copiesLeft) = _left();
        for (uint256 i; i < 5; i++) {
            assertEq(uint8(_forge(address(tsla), true, 1000e6)), uint8(SkipReason.Paused));
            assertEq(uint8(_forge(address(nvda), false, ONE)), uint8(SkipReason.Paused));
        }
        (uint256 buyLeft2, uint256 copiesLeft2) = _left();
        assertEq(buyLeft2, buyLeft);
        assertEq(copiesLeft2, copiesLeft);
        uint256 n = nvda.balanceOf(address(v));
        uint256 cash = usdg.balanceOf(address(v));
        vm.startPrank(owner);
        v.withdraw(IERC20(address(nvda)), n);
        v.withdraw(IERC20(address(usdg)), cash);
        vm.stopPrank();
        assertEq(nvda.balanceOf(owner), n);
        assertEq(usdg.balanceOf(owner), cash);
    }

    function test_theExecutorCantWithdraw_atAnyLimit() public {
        for (uint256 i; i < 30; i++) {
            _forge(address(nvda), true, 100_000e6);
        }
        uint256 cash = usdg.balanceOf(address(v));
        vm.prank(address(executor));
        vm.expectRevert(AlonqVault.NotOwner.selector);
        v.withdraw(IERC20(address(usdg)), cash);
        assertEq(usdg.balanceOf(address(executor)), 0);
    }

    // --------------------------------------------------------------- 9. other vaults

    function test_oneVaultAtItsLimit_doesntStopAnother() public {
        AlonqVault w = _vault("other");
        vm.prank(owner);
        v.setLimits(100e6, 100); // v: one $100 buy a day
        uint256 wCash = usdg.balanceOf(address(w));
        for (uint256 i; i < 3; i++) {
            _forge(address(nvda), true, 1000e6);
        }
        assertApproxEqAbs(2000e6 - usdg.balanceOf(address(v)), 100e6, 100, "v stopped at its own limit");
        assertApproxEqAbs(wCash - usdg.balanceOf(address(w)), 300e6, 300, "w carried on: three $100 buys");
    }
}
