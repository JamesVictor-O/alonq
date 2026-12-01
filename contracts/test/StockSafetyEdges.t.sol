// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Vm } from "forge-std/Test.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { AlonqVault } from "../src/AlonqVault.sol";
import { TokenRegistry } from "../src/TokenRegistry.sol";
import {
    Rules,
    Outcome,
    SkipReason,
    LeaderTrade,
    AssetStatus,
    RestrictionSource
} from "../src/libraries/AlonqTypes.sol";
import { DeployRobinhood } from "../script/DeployRobinhood.s.sol";
import { Fixture } from "./utils/Fixture.sol";

/// @dev Exposes the mainnet deploy's monitor check.
contract DeployRobinhoodHarness is DeployRobinhood {
    function monitorKey() external view returns (address) {
        return _monitorKey();
    }

    function listedPools()
        external
        returns (
            TokenRegistry.Seed[] memory seeds,
            bytes32[] memory ids,
            address[] memory toks,
            bool[] memory is0
        )
    {
        seeds = _seeds();
        (ids, toks, is0) = _pools(seeds);
    }
}

/// @notice Regression tests from the stock-safety security review: multiplier timing, every vault sale path
/// (copied, stop-loss, sweep, close) under blocked conditions, owed-sell retries across tokens, the trade-0 skip
/// events, monitor key rotation and ownership.
contract StockSafetyEdgesTest is Fixture {
    uint256 internal constant ONE = 1e18;
    address internal monitorKey = makeAddr("monitor");
    AlonqVault internal v;
    address internal owner;

    struct Skip {
        uint256 tradeId;
        address token;
        SkipReason reason;
        bytes32 originTx;
    }

    function setUp() public override {
        super.setUp();
        registry.setMonitor(monitorKey);
        _beat();
        v = _newVault("f", 2000e6, _wide(0));
        owner = makeAddr("f");
    }

    // ------------------------------------------------------------------------------------ helpers

    /// @dev Room for both stocks: copy 10% up to $1,000, no per-stock limit to speak of.
    function _wide(uint128 floor) internal pure returns (Rules memory r) {
        r = _rules();
        r.maxPerTradeUsd = 1000e6;
        r.maxPerStockBps = 10_000;
        r.stopLossFloorUsd = floor;
    }

    function _beat() internal {
        vm.prank(monitorKey);
        registry.heartbeat(uint64(block.timestamp));
    }

    function _copy(address token, bool isBuy, uint256 x, uint256 id) internal returns (Outcome o) {
        LeaderTrade memory t = _trade(token, isBuy, 20 * ONE, id);
        vm.prank(address(executor));
        o = v.copy(t, x);
    }

    /// @dev NVDA ($362.80) then TSLA ($206.05) bought, so held = [NVDA, TSLA]; then a failed half sell of each,
    /// so both are owed.
    function _owedInBoth() internal {
        _copy(address(nvda), true, 3628e6, 1);
        _copy(address(tsla), true, 2060.5e6, 2);
        adapter.setBroken(true);
        _copy(address(nvda), false, ONE / 2, 3);
        _copy(address(tsla), false, ONE / 2, 4);
        adapter.setBroken(false);
        assertGt(v.owed(address(nvda)), 0);
        assertGt(v.owed(address(tsla)), 0);
    }

    function _sweep() internal {
        _cronTick();
        _relayAll();
    }

    function _skips(Vm.Log[] memory logs) internal view returns (Skip[] memory out) {
        uint256 n;
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].emitter == address(v) && logs[i].topics[0] == AlonqVault.Skipped.selector) n++;
        }
        out = new Skip[](n);
        n = 0;
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].emitter != address(v) || logs[i].topics[0] != AlonqVault.Skipped.selector) continue;
            (, uint8 r,,,, bytes32 origin) =
                abi.decode(logs[i].data, (bool, uint8, uint8, uint256, uint256, bytes32));
            out[n++] = Skip(
                uint256(logs[i].topics[1]),
                address(uint160(uint256(logs[i].topics[3]))),
                SkipReason(r),
                origin
            );
        }
    }

    function _assertSaleSkip(Skip memory s, address token, SkipReason why) internal pure {
        assertEq(s.tradeId, 0, "a vault sale, not a copy: trade 0");
        assertEq(s.originTx, bytes32(0), "no leader transaction");
        assertEq(s.token, token);
        assertEq(uint8(s.reason), uint8(why));
    }

    // ======================================================================= multiplier timing (L1)

    function test_aFeedRoundStampedInTheSameSecondAsTheChangeDoesntClearTheGuard() public {
        uint256 at = block.timestamp + 1 hours;
        nvda.scheduleMultiplier(2e18, at);
        vm.warp(at);
        nvdaFeed.set(nvdaFeed.answer()); // stamped exactly at `at`: may still be the old price
        assertTrue(registry.quote(address(nvda)).multiplierChange, "still blocked");
        vm.warp(at + 1);
        nvdaFeed.set(nvdaFeed.answer() * 2);
        assertFalse(registry.quote(address(nvda)).multiplierChange, "cleared by a later round");
    }

    function test_afterTheChange_aHeldFeedKeepsBlocking_neverStuckOpen() public {
        uint256 at = block.timestamp + 1 hours;
        nvda.scheduleMultiplier(2e18, at);
        vm.warp(at + 100 hours); // the feed never updated
        assertTrue(registry.quote(address(nvda)).multiplierChange);
        nvdaFeed.set(nvdaFeed.answer() * 2);
        assertFalse(registry.quote(address(nvda)).multiplierChange, "clears on the first later round");
    }

    function test_theMultiplierWindowEdges() public {
        nvda.scheduleMultiplier(2e18, block.timestamp + 24 hours);
        assertTrue(registry.quote(address(nvda)).multiplierChange, "exactly 24 h out: blocked");
        nvda.scheduleMultiplier(2e18, block.timestamp + 24 hours + 1);
        assertFalse(registry.quote(address(nvda)).multiplierChange, "24 h + 1 s: allowed");
    }

    function test_aCopiedSellBlockedByAMultiplierChangeIsOwedAndRetried() public {
        _copy(address(nvda), true, 3628e6, 1);
        uint256 held = nvda.balanceOf(address(v));
        nvda.scheduleMultiplier(2e18, block.timestamp + 1 hours);
        assertEq(uint8(_copy(address(nvda), false, ONE / 2, 2)), uint8(Outcome.Skipped));
        assertEq(v.owed(address(nvda)), held / 2, "owed, not lost");
        vm.warp(block.timestamp + 2 hours);
        _beat();
        nvdaFeed.set(nvdaFeed.answer() * 2);
        tslaFeed.set(tslaFeed.answer());
        adapter.setPoolPrice(address(nvda), NVDA_PRICE * 2);
        _sweep();
        assertEq(nvda.balanceOf(address(v)), held - held / 2, "the sweep sold it");
    }

    // ================================================ stop-loss and close under blocked conditions (L4)

    function test_aBlockedStopLossSaleSaysWhy_andIsRetried() public {
        vm.prank(owner);
        v.setRules(_wide(1990e6));
        _copy(address(nvda), true, 3628e6, 1);
        nvda.scheduleMultiplier(2e18, block.timestamp + 1 hours);
        nvdaFeed.set(nvdaFeed.answer() * 90 / 100); // under the floor

        vm.recordLogs();
        vm.prank(address(executor));
        v.checkStop();
        Skip[] memory s = _skips(vm.getRecordedLogs());
        assertTrue(v.stopped(), "the stop-loss fired");
        assertEq(s.length, 1);
        _assertSaleSkip(s[0], address(nvda), SkipReason.MultiplierChange);
        assertGt(nvda.balanceOf(address(v)), 0, "the sale waits");

        vm.warp(block.timestamp + 2 hours);
        nvdaFeed.set(nvdaFeed.answer() * 2);
        tslaFeed.set(tslaFeed.answer());
        adapter.setPoolPrice(address(nvda), NVDA_PRICE * 9 / 5);
        _sweep();
        assertEq(nvda.balanceOf(address(v)), 0, "sold on the next sweep");
    }

    function test_aStopLossSaleRefusedByThePoolSaysPriceGuard() public {
        vm.prank(owner);
        v.setRules(_wide(1990e6));
        _copy(address(nvda), true, 3628e6, 1);
        nvdaFeed.set(nvdaFeed.answer() * 90 / 100);
        adapter.setPoolPrice(address(nvda), NVDA_PRICE * 80 / 100); // the pool far under the feed
        vm.recordLogs();
        vm.prank(address(executor));
        v.checkStop();
        Skip[] memory s = _skips(vm.getRecordedLogs());
        assertEq(s.length, 1);
        _assertSaleSkip(s[0], address(nvda), SkipReason.PriceGuard);
    }

    function test_closeHandsOverTokensItCantSell_andSaysWhy() public {
        _copy(address(nvda), true, 3628e6, 1);
        nvda.scheduleMultiplier(2e18, block.timestamp + 1 hours);
        vm.recordLogs();
        vm.prank(owner);
        v.closeAndWithdraw();
        Skip[] memory s = _skips(vm.getRecordedLogs());
        assertEq(s.length, 1);
        _assertSaleSkip(s[0], address(nvda), SkipReason.MultiplierChange);
        assertGt(nvda.balanceOf(owner), 0, "tokens to the owner instead of a sale");
        assertEq(nvda.balanceOf(address(v)), 0);
    }

    // ================================================================= a paused token at close (M3)

    function test_aPausedTokenDoesntBlockTheRestOfTheClose() public {
        _copy(address(nvda), true, 3628e6, 1);
        _copy(address(tsla), true, 2060.5e6, 2);
        uint256 nvdaHeld = nvda.balanceOf(address(v));
        nvda.setPaused(true);

        vm.expectEmit(address(v));
        emit AlonqVault.WithdrawFailed(address(nvda), nvdaHeld);
        vm.prank(owner);
        v.closeAndWithdraw();

        assertEq(nvda.balanceOf(address(v)), nvdaHeld, "the paused token stays in the vault");
        assertEq(v.positions().length, 1, "and is still tracked");
        assertEq(v.positions()[0], address(nvda));
        assertEq(tsla.balanceOf(address(v)), 0, "the movable stock was sold");
        assertEq(usdg.balanceOf(address(v)), 0, "all USDG withdrawn");
        assertGt(usdg.balanceOf(owner), 0);

        nvda.setPaused(false); // once it can move, the owner takes it out
        vm.prank(owner);
        v.withdraw(IERC20(address(nvda)), nvdaHeld);
        assertEq(nvda.balanceOf(owner), nvdaHeld);
        assertEq(v.positions().length, 0);
    }

    function test_aPausedTokenStillCantBeWithdrawnDirectly() public {
        _copy(address(nvda), true, 3628e6, 1);
        nvda.setPaused(true);
        uint256 bal = nvda.balanceOf(address(v));
        vm.prank(owner);
        vm.expectRevert(); // no path around the token's own transfer restriction
        v.withdraw(IERC20(address(nvda)), bal);
    }

    // =============================================================== owed sells across tokens (M4)

    function test_aTokenBlockedBeforeItsSwapDoesntHoldUpTheOthers() public {
        _owedInBoth();
        uint256 tslaHeld = tsla.balanceOf(address(v));
        uint256 tslaOwed = v.owed(address(tsla));
        nvda.scheduleMultiplier(2e18, block.timestamp + 1 hours); // NVDA, first in line, blocked pre-swap

        vm.recordLogs();
        vm.prank(address(executor));
        v.maintain(); // what the sweep calls for each vault
        Skip[] memory s = _skips(vm.getRecordedLogs());
        assertEq(v.owed(address(tsla)), 0, "TSLA retried in the same sweep");
        assertEq(tsla.balanceOf(address(v)), tslaHeld - tslaOwed);
        assertGt(v.owed(address(nvda)), 0, "NVDA still owed");
        assertEq(s.length, 1);
        _assertSaleSkip(s[0], address(nvda), SkipReason.MultiplierChange);
    }

    function test_aTokenWhoseSwapRanStillEndsTheSweepForThatVault() public {
        _owedInBoth();
        adapter.setPoolPrice(address(nvda), NVDA_PRICE * 9_700 / 10_000); // NVDA's swap runs and is refused
        vm.recordLogs();
        vm.prank(address(executor));
        v.maintain(); // what the sweep calls for each vault
        Skip[] memory s = _skips(vm.getRecordedLogs());
        assertGt(v.owed(address(tsla)), 0, "one swap attempt per vault per sweep");
        assertEq(s.length, 1);
        _assertSaleSkip(s[0], address(nvda), SkipReason.PriceGuard);

        adapter.setPoolPrice(address(nvda), NVDA_PRICE);
        _sweep(); // the next sweep starts after the token whose swap ran: TSLA sells and ends it
        assertEq(v.owed(address(tsla)), 0);
        assertGt(v.owed(address(nvda)), 0, "one swap per sweep");
        _sweep();
        assertEq(v.owed(address(nvda)), 0, "then NVDA: never sold twice, never skipped");
    }

    function test_aSweepNeverSellsMoreThanIsOwed() public {
        _owedInBoth();
        uint256 nvdaHeld = nvda.balanceOf(address(v));
        uint256 nvdaOwed = v.owed(address(nvda));
        for (uint256 i; i < 4; i++) {
            _sweep();
        }
        assertEq(nvda.balanceOf(address(v)), nvdaHeld - nvdaOwed, "sold once, exactly what was owed");
    }

    // =================================================================== rotation and ownership (L5, L6)

    function test_rotationRevokesTheOldKeyAtOnce() public {
        vm.prank(monitorKey);
        registry.monitorRestrict(address(nvda), AssetStatus.Halted, "TRADING_HALT");
        address fresh = makeAddr("fresh");
        registry.setMonitor(fresh);
        vm.warp(block.timestamp + 10);
        vm.startPrank(monitorKey);
        vm.expectRevert(TokenRegistry.NotMonitor.selector);
        registry.heartbeat(uint64(block.timestamp));
        vm.expectRevert(TokenRegistry.NotMonitor.selector);
        registry.monitorRestrict(address(tsla), AssetStatus.Halted, "X");
        vm.expectRevert(TokenRegistry.NotMonitor.selector);
        registry.monitorClear(address(nvda), "X");
        vm.stopPrank();
        vm.prank(fresh);
        registry.heartbeat(uint64(block.timestamp));
    }

    function test_rotationKeepsTheLastReport_soANewKeyMustReportInTime() public {
        registry.setMonitor(makeAddr("fresh"));
        assertFalse(registry.monitorStale());
        vm.warp(block.timestamp + 1 hours + 1);
        assertTrue(registry.monitorStale());
    }

    /// The documented owner override: rotate to a key the owner holds, then clear. Both steps are on the record.
    function test_theOwnersOverrideByRotationIsAuditable() public {
        vm.prank(monitorKey);
        registry.monitorRestrict(address(nvda), AssetStatus.Halted, "ASSET_STATUS_INACTIVE");
        vm.expectEmit(address(registry));
        emit TokenRegistry.MonitorChanged(monitorKey, address(this));
        registry.setMonitor(address(this));
        vm.expectEmit(address(registry));
        emit TokenRegistry.RestrictionCleared(
            address(nvda), RestrictionSource.Monitor, "OWNER_OVERRIDE", address(this)
        );
        registry.monitorClear(address(nvda), "OWNER_OVERRIDE");
    }

    function test_ownershipCantBeRenounced_butCanBeTransferred() public {
        vm.expectRevert(TokenRegistry.CannotRenounce.selector);
        registry.renounceOwnership();
        address next = makeAddr("next owner");
        registry.transferOwnership(next);
        assertEq(registry.owner(), next);
        vm.prank(next);
        registry.setMonitor(makeAddr("fresh")); // rotation still works for the new owner
        vm.prank(next);
        vm.expectRevert(TokenRegistry.CannotRenounce.selector);
        registry.renounceOwnership(); // not by the new owner either
        vm.prank(monitorKey);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, monitorKey));
        registry.transferOwnership(monitorKey);
    }

    // ========================================================================== mainnet deploy (L7)

    function test_theMainnetDeployRegistersEveryPoolOfEachListedToken_andNoOthers() public {
        DeployRobinhoodHarness h = new DeployRobinhoodHarness();
        (TokenRegistry.Seed[] memory seeds, bytes32[] memory ids, address[] memory toks,) = h.listedPools();
        assertGt(seeds.length, 0);
        assertGe(ids.length, seeds.length, "at least one pool per listed token");
        for (uint256 i; i < toks.length; i++) {
            bool listed;
            for (uint256 j; j < seeds.length; j++) {
                if (seeds[j].token == toks[i]) listed = true;
            }
            assertTrue(listed, "only listed tokens' pools");
            assertTrue(ids[i] != bytes32(0));
        }
        for (uint256 j; j < seeds.length; j++) {
            bool has;
            for (uint256 i; i < toks.length; i++) {
                if (toks[i] == seeds[j].token) has = true;
            }
            assertTrue(has, "every listed token has its pools");
        }
    }

    function test_theMainnetDeployRefusesAZeroMonitor() public {
        DeployRobinhoodHarness h = new DeployRobinhoodHarness();
        vm.setEnv("MONITOR", "0x0000000000000000000000000000000000000000");
        vm.expectRevert(bytes("MONITOR must be set to the stock-safety monitor's key (non-zero)"));
        h.monitorKey();
        vm.setEnv("MONITOR", vm.toString(monitorKey));
        assertEq(h.monitorKey(), monitorKey);
    }
}
