// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Vm } from "forge-std/Test.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { AlonqVault } from "../src/AlonqVault.sol";
import { AlonqExecutor } from "../src/AlonqExecutor.sol";
import { TokenRegistry } from "../src/TokenRegistry.sol";
import { IAggregatorV3 } from "../src/interfaces/IAggregatorV3.sol";
import {
    Rules,
    Mode,
    Outcome,
    SkipReason,
    LeaderTrade,
    AssetStatus,
    RestrictionSource
} from "../src/libraries/AlonqTypes.sol";
import { Fixture } from "./utils/Fixture.sol";

/// @notice The stock-safety monitor and the Trade Guard's asset-state checks.
///
/// The monitor key can restrict a listed token (CLOSING_ONLY, HALTED), clear its own restriction and post a
/// heartbeat. Nothing else. Restrictions block new copy buys only: sells still pass every other check, and
/// nothing is liquidated because an asset became restricted.
contract StockSafetyTest is Fixture {
    uint256 internal constant ONE = 1e18;
    uint256 internal constant LEADER_BUY_USD = 3628e6; // 20 NVDA at $181.40
    bytes32 internal constant INACTIVE = "ASSET_STATUS_INACTIVE";
    bytes32 internal constant HALT = "TRADING_HALT";
    bytes32 internal constant BACK = "ASSET_STATUS_ACTIVE";

    address internal monitorKey = makeAddr("monitor");
    AlonqVault internal v;
    address internal owner;

    event RestrictionSet(
        address indexed token,
        RestrictionSource indexed source,
        AssetStatus status,
        bytes32 reason,
        address by
    );
    event RestrictionCleared(
        address indexed token, RestrictionSource indexed source, bytes32 reason, address by
    );
    event MonitorHeartbeat(uint64 asOf);

    function setUp() public override {
        super.setUp();
        registry.setMonitor(monitorKey);
        _beat();
        Rules memory r = _rules();
        r.maxPerTradeUsd = 1000e6;
        v = _newVault("f", 2000e6, r);
        owner = makeAddr("f");
    }

    // ------------------------------------------------------------------------------------ helpers

    function _beat() internal {
        vm.prank(monitorKey);
        registry.heartbeat(uint64(block.timestamp));
    }

    function _monitorRestrict(AssetStatus s, bytes32 why) internal {
        vm.prank(monitorKey);
        registry.monitorRestrict(address(nvda), s, why);
    }

    function _monitorClear() internal {
        vm.prank(monitorKey);
        registry.monitorClear(address(nvda), BACK);
    }

    /// @dev One copy straight from the executor, returning the outcome and the skip reason (None if copied).
    function _copy(bool isBuy, uint256 valueOrFraction) internal returns (Outcome o, SkipReason why) {
        LeaderTrade memory t = _trade(address(nvda), isBuy, 20 * ONE, 1);
        vm.recordLogs();
        vm.prank(address(executor));
        o = v.copy(t, valueOrFraction);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].emitter == address(v) && logs[i].topics[0] == AlonqVault.Skipped.selector) {
                (, uint8 reason,,,,) =
                    abi.decode(logs[i].data, (bool, uint8, uint8, uint256, uint256, bytes32));
                why = SkipReason(reason);
            }
        }
    }

    function _buy() internal returns (Outcome o, SkipReason why) {
        return _copy(true, LEADER_BUY_USD);
    }

    function _sellHalf() internal returns (Outcome o, SkipReason why) {
        return _copy(false, ONE / 2);
    }

    function _assertSkipped(Outcome o, SkipReason why, SkipReason expected) internal pure {
        assertEq(uint8(o), uint8(Outcome.Skipped), "skipped");
        assertEq(uint8(why), uint8(expected), "reason");
    }

    function _assertCopied(Outcome o) internal pure {
        assertEq(uint8(o), uint8(Outcome.Copied), "copied");
    }

    function _held() internal view returns (uint256) {
        return nvda.balanceOf(address(v));
    }

    // ===================================================== 1. what a compromised monitor key can do

    function test_monitorKeyCantListChangeOrRemoveTokens() public {
        bytes memory notOwner =
            abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, monitorKey);
        vm.startPrank(monitorKey);
        vm.expectRevert(notOwner);
        registry.propose(makeAddr("fake token"), IAggregatorV3(address(nvdaFeed)), 0);
        vm.expectRevert(notOwner);
        registry.activate(address(nvda));
        vm.expectRevert(notOwner);
        registry.deactivate(address(nvda));
        vm.expectRevert(notOwner);
        registry.transferOwnership(monitorKey);
        vm.stopPrank();
    }

    function test_monitorKeyCantTouchTheOwnersRestrictionsOrItsOwnLimits() public {
        bytes memory notOwner =
            abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, monitorKey);
        vm.startPrank(monitorKey);
        vm.expectRevert(notOwner);
        registry.restrict(address(nvda), AssetStatus.Halted, HALT);
        vm.expectRevert(notOwner);
        registry.clearRestriction(address(nvda), BACK);
        vm.expectRevert(notOwner);
        registry.setMonitor(makeAddr("another key"));
        vm.expectRevert(notOwner);
        registry.setMaxMonitorAge(1 days);
        vm.stopPrank();
    }

    function test_monitorKeyCantTradeWithdrawOrChangeAVault() public {
        LeaderTrade memory t = _trade(address(nvda), true, 20 * ONE, 1);
        Rules memory r = _rules();
        vm.startPrank(monitorKey);
        vm.expectRevert(AlonqVault.NotExecutor.selector);
        v.copy(t, LEADER_BUY_USD);
        vm.expectRevert(AlonqVault.NotExecutor.selector);
        v.maintain();
        vm.expectRevert(AlonqVault.NotExecutor.selector);
        v.checkStop();
        vm.expectRevert(AlonqVault.NotOwner.selector);
        v.withdraw(IERC20(address(usdg)), 1);
        vm.expectRevert(AlonqVault.NotOwner.selector);
        v.closeAndWithdraw();
        vm.expectRevert(AlonqVault.NotOwner.selector);
        v.setRules(r);
        vm.expectRevert(AlonqVault.NotOwner.selector);
        v.setMode(Mode.Paused);
        vm.expectRevert(AlonqVault.NotOwner.selector);
        v.follow(stranger);
        vm.expectRevert(AlonqVault.NotOwner.selector);
        v.unfollow();
        vm.stopPrank();
        assertEq(v.owner(), owner, "vaults have no ownership transfer at all");
    }

    function test_monitorKeyCantDriveTheExecutorOrConfig() public {
        LeaderTrade memory t = _trade(address(nvda), true, 20 * ONE, 1);
        address[] memory tokens = new address[](0);
        vm.startPrank(monitorKey);
        vm.expectRevert(); // only the callback proxy, carrying the reactive contract
        executor.onLeaderTrade(address(rc), t, 0, 10, 10);
        vm.expectRevert(); // likewise for sweeps
        executor.onCronSweep(address(rc), 0);
        vm.expectRevert(AlonqExecutor.OnlyDeployer.selector);
        executor.syncLeader(leader, tokens);
        vm.expectRevert(AlonqExecutor.OnlyDeployer.selector);
        executor.withdrawFees(payable(monitorKey), 1);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, monitorKey));
        config.setFee(1, monitorKey);
        vm.stopPrank();
    }

    function test_monitorCanOnlyRestrictListedTokens_andOnlyToARestriction() public {
        vm.startPrank(monitorKey);
        vm.expectRevert(TokenRegistry.InvalidToken.selector);
        registry.monitorRestrict(makeAddr("not listed"), AssetStatus.Halted, HALT);
        vm.expectRevert(TokenRegistry.InvalidStatus.selector);
        registry.monitorRestrict(address(nvda), AssetStatus.Active, BACK);
        vm.expectRevert(TokenRegistry.InvalidStatus.selector); // nothing of its own to clear
        registry.monitorClear(address(nvda), BACK);
        vm.stopPrank();
    }

    function test_nobodyButTheMonitorKeyCanUseTheMonitorFunctions() public {
        vm.startPrank(stranger);
        vm.expectRevert(TokenRegistry.NotMonitor.selector);
        registry.monitorRestrict(address(nvda), AssetStatus.Halted, HALT);
        vm.expectRevert(TokenRegistry.NotMonitor.selector);
        registry.monitorClear(address(nvda), BACK);
        vm.expectRevert(TokenRegistry.NotMonitor.selector);
        registry.heartbeat(uint64(block.timestamp));
        vm.stopPrank();
        vm.expectRevert(TokenRegistry.NotMonitor.selector); // not even the owner
        registry.heartbeat(uint64(block.timestamp));
    }

    function test_theWorstAMonitorCanDoIsStopNewBuys() public {
        _buy(); // the vault holds NVDA
        uint256 held = _held();
        uint256 cash = usdg.balanceOf(address(v));
        _monitorRestrict(AssetStatus.Halted, HALT);

        (Outcome o, SkipReason why) = _buy();
        _assertSkipped(o, why, SkipReason.Halted);
        assertEq(_held(), held, "nothing sold or moved");
        assertEq(usdg.balanceOf(address(v)), cash);

        (o,) = _sellHalf();
        _assertCopied(o); // the follower still follows the leader out
        vm.prank(owner);
        v.withdraw(IERC20(address(usdg)), 1e6); // and the owner still has their money
    }

    function test_theMonitorCantBeRemoved_onlyRotated_andTheNewKeyClearsTheOldKeysRestrictions() public {
        vm.expectRevert(TokenRegistry.InvalidMonitor.selector);
        registry.setMonitor(address(0));

        _monitorRestrict(AssetStatus.Halted, HALT); // say the old key was compromised
        address fresh = makeAddr("new monitor");
        registry.setMonitor(fresh);

        vm.prank(monitorKey);
        vm.expectRevert(TokenRegistry.NotMonitor.selector);
        registry.monitorClear(address(nvda), BACK);

        vm.prank(fresh);
        registry.monitorClear(address(nvda), BACK);
        assertEq(uint8(registry.statusOf(address(nvda))), uint8(AssetStatus.Active));
    }

    // ================================================================ 2. a stale or missing monitor

    function test_aStaleMonitorStopsNewBuys_sellsCarryOn() public {
        _buy();
        _warp(1 hours + 1, true); // the feeds keep updating; the monitor doesn't
        assertTrue(registry.monitorStale());

        (Outcome o, SkipReason why) = _buy();
        _assertSkipped(o, why, SkipReason.MonitorStale);
        (o,) = _sellHalf();
        _assertCopied(o);

        _beat(); // it reports again
        (o,) = _buy();
        _assertCopied(o);
    }

    function test_theStalenessWindowIsTheOwnersWithinBounds() public {
        vm.expectRevert(TokenRegistry.InvalidAge.selector);
        registry.setMaxMonitorAge(4 minutes);
        vm.expectRevert(TokenRegistry.InvalidAge.selector);
        registry.setMaxMonitorAge(1 days + 1);
        registry.setMaxMonitorAge(15 minutes);
        _warp(15 minutes + 1, true);
        (Outcome o, SkipReason why) = _buy();
        _assertSkipped(o, why, SkipReason.MonitorStale);
    }

    function test_heartbeatsOnlyMoveForward_andNeverAheadOfTheChain() public {
        vm.startPrank(monitorKey);
        vm.expectRevert(TokenRegistry.InvalidHeartbeat.selector);
        registry.heartbeat(uint64(block.timestamp)); // not newer than the last one
        vm.expectRevert(TokenRegistry.InvalidHeartbeat.selector);
        registry.heartbeat(uint64(block.timestamp + 1 hours)); // a future report can't buy time
        vm.warp(block.timestamp + 60);
        vm.expectEmit(address(registry));
        emit MonitorHeartbeat(uint64(block.timestamp - 30));
        registry.heartbeat(uint64(block.timestamp - 30)); // data from 30 s ago: fine
        vm.stopPrank();
        assertEq(registry.monitorAsOf(), block.timestamp - 30);
    }

    function test_staleness_isMeasuredFromTheDataTime_notTheTransaction() public {
        vm.warp(block.timestamp + 50 minutes);
        vm.prank(monitorKey);
        registry.heartbeat(uint64(block.timestamp - 45 minutes)); // posted now, data 45 min old
        _warp(16 minutes, true);
        assertTrue(registry.monitorStale(), "61 minutes since the data");
    }

    // ================================================================ 3. precedence and independence

    function test_theMostRestrictiveSourceWins() public {
        _monitorRestrict(AssetStatus.ClosingOnly, INACTIVE);
        registry.restrict(address(nvda), AssetStatus.Halted, HALT);
        assertEq(uint8(registry.statusOf(address(nvda))), uint8(AssetStatus.Halted));
        (Outcome o, SkipReason why) = _buy();
        _assertSkipped(o, why, SkipReason.Halted);
    }

    function test_theMonitorClearingItsRestrictionLeavesTheOwners() public {
        registry.restrict(address(nvda), AssetStatus.ClosingOnly, "MANUAL_REVIEW");
        _monitorRestrict(AssetStatus.Halted, HALT);
        _monitorClear();
        assertEq(uint8(registry.statusOf(address(nvda))), uint8(AssetStatus.ClosingOnly), "manual stays");
        (Outcome o, SkipReason why) = _buy();
        _assertSkipped(o, why, SkipReason.ClosingOnly);
    }

    function test_theOwnerClearingTheirRestrictionLeavesTheMonitors() public {
        registry.restrict(address(nvda), AssetStatus.Halted, "MANUAL_REVIEW");
        _monitorRestrict(AssetStatus.ClosingOnly, INACTIVE);
        registry.clearRestriction(address(nvda), BACK);
        assertEq(uint8(registry.statusOf(address(nvda))), uint8(AssetStatus.ClosingOnly), "monitor's stays");
        assertEq(
            uint8(registry.restriction(address(nvda), RestrictionSource.Monitor).status),
            uint8(AssetStatus.ClosingOnly)
        );
    }

    function test_noKeyCanClearAnOraclePause() public {
        nvda.setOraclePaused(true);
        _monitorRestrict(AssetStatus.Halted, HALT);
        _monitorClear();
        (Outcome o, SkipReason why) = _buy();
        _assertSkipped(o, why, SkipReason.CorporateAction);
    }

    function test_noKeyCanClearATokenPause() public {
        nvda.setPaused(true);
        registry.restrict(address(nvda), AssetStatus.Halted, HALT);
        registry.clearRestriction(address(nvda), BACK);
        (Outcome o, SkipReason why) = _buy();
        _assertSkipped(o, why, SkipReason.TokenPaused);
    }

    function test_theGuardRunsInItsFixedOrder() public {
        // Everything wrong at once: the first failing check names the skip.
        registry.deactivate(address(nvda));
        nvda.setOraclePaused(true);
        _monitorRestrict(AssetStatus.Halted, HALT);
        (Outcome o, SkipReason why) = _buy();
        _assertSkipped(o, why, SkipReason.NotListed); // 1. identity comes first
    }

    function test_assetStateComesBeforeTheReferencePrice() public {
        nvda.setOraclePaused(true);
        _monitorRestrict(AssetStatus.ClosingOnly, INACTIVE);
        (Outcome o, SkipReason why) = _buy();
        _assertSkipped(o, why, SkipReason.ClosingOnly); // 2. asset state before 3. reference price
    }

    // ===================================================================== 4. sells are independent

    function test_closingOnly_blocksBuys_followsSells() public {
        _buy();
        uint256 held = _held();
        _monitorRestrict(AssetStatus.ClosingOnly, INACTIVE);
        (Outcome o, SkipReason why) = _buy();
        _assertSkipped(o, why, SkipReason.ClosingOnly);
        (o,) = _sellHalf();
        _assertCopied(o);
        assertEq(_held(), held / 2);
    }

    function test_halted_sellsStillFaceEveryOtherCheck() public {
        _buy();
        registry.restrict(address(nvda), AssetStatus.Halted, HALT);
        nvda.setOraclePaused(true);
        (Outcome o, SkipReason why) = _sellHalf();
        _assertSkipped(o, why, SkipReason.CorporateAction); // the restriction didn't block it; the oracle did
        nvda.setOraclePaused(false);
        adapter.setPoolPrice(address(nvda), NVDA_PRICE * 9_700 / 10_000);
        (o, why) = _sellHalf();
        _assertSkipped(o, why, SkipReason.PriceGuard);
        adapter.setPoolPrice(address(nvda), NVDA_PRICE);
        (o,) = _sellHalf();
        _assertCopied(o);
    }

    function test_aPausedTokenCantBeSoldEither_untilItMovesAgain() public {
        _buy();
        nvda.setPaused(true);
        (Outcome o, SkipReason why) = _sellHalf();
        _assertSkipped(o, why, SkipReason.TokenPaused);
        nvda.setPaused(false);
        (o,) = _sellHalf();
        _assertCopied(o);
    }

    function test_aStaleMonitorDoesntBlockAnOwnersExit() public {
        _buy();
        registry.restrict(address(nvda), AssetStatus.Halted, HALT);
        _warp(2 hours, true);
        vm.prank(owner);
        v.closeAndWithdraw();
        assertEq(_held(), 0, "sold on the owner's say-so");
        assertGt(usdg.balanceOf(owner), 0);
    }

    function test_aRestrictionNeverLiquidates() public {
        _buy();
        uint256 held = _held();
        _monitorRestrict(AssetStatus.Halted, INACTIVE);
        registry.restrict(address(nvda), AssetStatus.Halted, HALT);
        _cronTick(); // the sweep runs over every vault
        _relayAll();
        assertEq(_held(), held, "positions are preserved");
        assertEq(v.owed(address(nvda)), 0, "and nothing is queued to sell");
    }

    // ================================================================== 5. the token's own conditions

    function test_aMultiplierChangeBlocksCopiesAroundIt() public {
        _buy();
        uint256 at = block.timestamp + 2 days;
        nvda.scheduleMultiplier(2e18, at);
        (Outcome o,) = _buy();
        _assertCopied(o); // two days out: outside the window

        _warp(1 days + 1, true); // inside the 24 h window
        _beat();
        (Outcome o2, SkipReason why) = _sellHalf();
        _assertSkipped(o2, why, SkipReason.MultiplierChange); // both sides: the price can't be trusted

        vm.warp(at + 1 hours); // effective, but the feed predates it
        _beat();
        (o2, why) = _buy();
        _assertSkipped(o2, why, SkipReason.MultiplierChange);

        nvdaFeed.set(nvdaFeed.answer() * 2); // the feed catches up (price includes the multiplier)
        tslaFeed.set(tslaFeed.answer());
        adapter.setPoolPrice(address(nvda), NVDA_PRICE * 2);
        (o2,) = _sellHalf();
        _assertCopied(o2); // copies resume
    }

    function test_aScheduledButUnchangedMultiplierIsIgnored() public {
        nvda.scheduleMultiplier(1e18, block.timestamp + 1 hours); // same value
        (Outcome o,) = _buy();
        _assertCopied(o);
    }

    // ======================================================================== 6. a visible trail

    function test_everyRestrictionAndClearanceIsLoggedWithSourceReasonAndSender() public {
        vm.expectEmit(address(registry));
        emit RestrictionSet(address(nvda), RestrictionSource.Monitor, AssetStatus.Halted, HALT, monitorKey);
        _monitorRestrict(AssetStatus.Halted, HALT);

        vm.expectEmit(address(registry));
        emit RestrictionSet(
            address(nvda), RestrictionSource.Manual, AssetStatus.ClosingOnly, INACTIVE, address(this)
        );
        registry.restrict(address(nvda), AssetStatus.ClosingOnly, INACTIVE);

        vm.expectEmit(address(registry));
        emit RestrictionCleared(address(nvda), RestrictionSource.Monitor, BACK, monitorKey);
        _monitorClear();

        vm.expectEmit(address(registry));
        emit RestrictionCleared(address(nvda), RestrictionSource.Manual, BACK, address(this));
        registry.clearRestriction(address(nvda), BACK);

        TokenRegistry.Restriction memory r = registry.restriction(address(nvda), RestrictionSource.Monitor);
        assertEq(uint8(r.status), uint8(AssetStatus.Active));
    }

    function test_quoteReportsEveryConditionInOneRead() public {
        nvda.setOraclePaused(true);
        _monitorRestrict(AssetStatus.ClosingOnly, INACTIVE);
        _warp(2 hours, true);
        TokenRegistry.Quote memory q = registry.quote(address(nvda));
        assertTrue(q.active);
        assertTrue(q.oraclePaused);
        assertFalse(q.tokenPaused);
        assertFalse(q.multiplierChange);
        assertTrue(q.monitorStale);
        assertEq(uint8(q.status), uint8(AssetStatus.ClosingOnly));
        assertGt(q.price, 0);
    }
}
