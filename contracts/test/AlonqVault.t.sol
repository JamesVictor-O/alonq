// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Vm } from "forge-std/Vm.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { AlonqVault } from "../src/AlonqVault.sol";
import { AlonqConfig } from "../src/AlonqConfig.sol";
import {
    Rules,
    RulesLib,
    Mode,
    Outcome,
    SkipReason,
    GuardMode,
    LeaderTrade
} from "../src/libraries/AlonqTypes.sol";
import { PriceGuard } from "../src/libraries/PriceGuard.sol";
import { Fixture } from "./utils/Fixture.sol";

contract AlonqVaultTest is Fixture {
    AlonqVault vault;
    address owner;

    function setUp() public override {
        super.setUp();
        vault = _newVault("owner", 100e6, _rules());
        owner = vault.owner();
    }

    function _buy(uint256 leaderUsd) internal returns (Outcome) {
        return _buyToken(address(nvda), leaderUsd);
    }

    function _buyToken(address token, uint256 leaderUsd) internal returns (Outcome) {
        LeaderTrade memory t = _trade(token, true, 0, 1);
        vm.prank(address(executor));
        return vault.copy(t, leaderUsd);
    }

    function _sell(uint256 fractionWad) internal returns (Outcome) {
        LeaderTrade memory t = _trade(address(nvda), false, 0, 2);
        vm.prank(address(executor));
        return vault.copy(t, fractionWad);
    }

    function _expectSkip(bool isBuy, SkipReason reason) internal {
        vm.expectEmit(true, true, true, false, address(vault));
        emit AlonqVault.Skipped(
            isBuy ? 1 : 2, leader, address(nvda), isBuy, reason, GuardMode.Live, 0, 0, ORIGIN_TX
        );
    }

    function _setRules(Rules memory r) internal {
        vm.prank(owner);
        vault.setRules(r);
    }

    // ================================================================================== sizing

    function test_buyCopiesTheShareOfTheLeadersUsdAtTheFeedPrice() public {
        uint256 out = 20e6 * 1e18 / NVDA_PRICE;
        vm.expectEmit(address(vault));
        emit AlonqVault.Copied(
            1, leader, address(nvda), true, 20e6, out, NVDA_PRICE, GuardMode.Live, 0, ORIGIN_TX
        );
        assertEq(uint8(_buy(200e6)), uint8(Outcome.Copied)); // 10% of $200
        assertEq(usdg.balanceOf(address(vault)), 80e6);
        assertEq(nvda.balanceOf(address(vault)), out);
    }

    function test_capsPerTrade() public {
        _buy(1_000e6); // 10% = $100 → $25
        assertEq(usdg.balanceOf(address(vault)), 75e6);
    }

    function test_tooSmall() public {
        _expectSkip(true, SkipReason.TooSmall);
        _buy(40e6); // 10% = $4 < $5
    }

    function test_leaderTradeFilterSkipsSmallLeaderBuys() public {
        Rules memory r = _rules();
        r.minLeaderTradeUsd = 50e6; // only copy leader buys of $50 or more
        _setRules(r);
        _expectSkip(true, SkipReason.LeaderTradeSmall);
        _buy(49.99e6);
        assertEq(usdg.balanceOf(address(vault)), 100e6, "nothing spent");
        assertEq(uint8(_buy(50e6)), uint8(Outcome.Copied), "at the filter: copied ($5)");
    }

    function test_leaderTradeFilterOffByDefault_andNeverBlocksSells() public {
        assertEq(uint8(_buy(60e6)), uint8(Outcome.Copied), "filter 0: a $60 leader buy copies ($6)");
        Rules memory r = _rules();
        r.minLeaderTradeUsd = 1_000e6;
        _setRules(r);
        assertEq(uint8(_sell(1e18)), uint8(Outcome.Copied), "the leader's exit is followed whatever its size");
    }

    function test_perTradeCapUnderTheMinimum() public {
        Rules memory r = _rules();
        r.maxPerTradeUsd = 3e6; // a cap below the $5 minimum
        _setRules(r);
        _expectSkip(true, SkipReason.PerTradeCap);
        _buy(200e6);
    }

    function test_stockLimitShrinksTheBuy_thenSkips() public {
        Rules memory r = _rules();
        r.maxPerStockBps = 3000; // $30 of NVDA at most
        r.maxPerTradeUsd = 100e6;
        _setRules(r);
        _buy(250e6); // wants $25: fits
        _buy(250e6); // wants $25, room ~$5: shrinks to the room
        assertApproxEqAbs(PriceGuard.value(nvda.balanceOf(address(vault)), NVDA_PRICE, 18), 30e6, 2);
        _expectSkip(true, SkipReason.StockLimit);
        _buy(250e6); // no room left
    }

    function test_noCash() public {
        vm.prank(owner);
        vault.withdraw(IERC20(address(usdg)), 97e6); // $3 left
        _expectSkip(true, SkipReason.NoCash);
        _buy(200e6);
    }

    function test_cashShrinksTheBuyButAboveTheMinimumItStillCopies() public {
        Rules memory r = _rules();
        r.maxPerStockBps = 10_000; // only cash binds here
        _setRules(r);
        vm.prank(owner);
        vault.withdraw(IERC20(address(usdg)), 90e6); // $10 left
        assertEq(uint8(_buy(1_000e6)), uint8(Outcome.Copied));
        assertEq(usdg.balanceOf(address(vault)), 0);
    }

    // ================================================================================== price guard

    function test_guardRejectsAPoolPushed80BpsWhenTheGuardIs50() public {
        Rules memory r = _rules();
        r.weekdayGuardBps = 50;
        _setRules(r);
        adapter.setPoolPrice(address(nvda), NVDA_PRICE * 10_080 / 10_000);
        vm.recordLogs();
        assertEq(uint8(_buy(200e6)), uint8(Outcome.Skipped));
        (SkipReason why, GuardMode m, uint256 guard, uint256 dev) = _skippedFields();
        assertEq(uint8(why), uint8(SkipReason.PriceGuard));
        assertEq(uint8(m), uint8(GuardMode.Live));
        assertEq(guard, 50);
        assertApproxEqAbs(dev, 79, 1, "about 0.8% from the real price");
        assertEq(usdg.balanceOf(address(vault)), 100e6, "funds stayed put");
    }

    function test_guardAcceptsThe80BpsPoolWhenTheGuardIs100() public {
        adapter.setPoolPrice(address(nvda), NVDA_PRICE * 10_080 / 10_000);
        assertEq(uint8(_buy(200e6)), uint8(Outcome.Copied));
    }

    function test_liveHeldAndStaleModes() public {
        // LIVE: the feed updated just now. The weekday guard (1%) applies.
        adapter.setPoolPrice(address(nvda), NVDA_PRICE * 10_150 / 10_000); // 1.5% above
        assertEq(uint8(_buy(200e6)), uint8(Outcome.Skipped), "live: 1.5% > 1%");

        // HELD: 30 h without an update (a weekend). The off-hours guard (2%) applies to the same pool.
        _warp(30 hours, false);
        sequencer.setAt(0, block.timestamp - 2 days);
        vm.recordLogs();
        assertEq(uint8(_buy(200e6)), uint8(Outcome.Copied), "held: 1.5% <= 2%");
        (GuardMode m) = _copiedMode();
        assertEq(uint8(m), uint8(GuardMode.Held));

        // STALE: older than maxHeldAge (72 h).
        _warp(43 hours, false);
        sequencer.setAt(0, block.timestamp - 2 days);
        _expectSkip(true, SkipReason.StalePrice);
        _buy(200e6);
    }

    function test_onTheWeekendAFreshPriceIsHeld_soTheOffHoursGuardApplies() public {
        vm.warp(1_795_280_400); // a Saturday, noon in New York
        nvdaFeed.set(nvdaFeed.answer()); // updated a minute ago: fresh, but the session is closed
        sequencer.setAt(0, block.timestamp - 2 days);
        adapter.setPoolPrice(address(nvda), NVDA_PRICE * 10_150 / 10_000); // 1.5% off: over 1%, within 2%
        vm.recordLogs();
        assertEq(uint8(_buy(200e6)), uint8(Outcome.Copied));
        assertEq(uint8(_copiedMode()), uint8(GuardMode.Held));
    }

    function test_onAWeekdayAFreshPriceIsLive() public {
        vm.warp(1_795_021_200); // a Wednesday, noon in New York
        nvdaFeed.set(nvdaFeed.answer());
        sequencer.setAt(0, block.timestamp - 2 days);
        adapter.setPoolPrice(address(nvda), NVDA_PRICE * 10_150 / 10_000);
        _expectSkip(true, SkipReason.PriceGuard);
        _buy(200e6);
    }

    function test_aWeekendSpikeOf4_5xIsRejectedInHeldMode() public {
        _warp(30 hours, false);
        sequencer.setAt(0, block.timestamp - 2 days);
        adapter.setPoolPrice(address(nvda), NVDA_PRICE * 45 / 10); // the pool goes 4.5x on Saturday
        vm.recordLogs();
        assertEq(uint8(_buy(200e6)), uint8(Outcome.Skipped));
        (SkipReason why, GuardMode m, uint256 guard,) = _skippedFields();
        assertEq(uint8(why), uint8(SkipReason.PriceGuard));
        assertEq(uint8(m), uint8(GuardMode.Held));
        assertEq(guard, 200);
    }

    function test_sequencerDownAndGracePeriod() public {
        sequencer.setAt(1, block.timestamp - 10 minutes); // down
        _expectSkip(true, SkipReason.SequencerDown);
        _buy(200e6);
        sequencer.setAt(0, block.timestamp - 10 minutes); // back up, but inside the 1 h grace
        _expectSkip(true, SkipReason.SequencerDown);
        _buy(200e6);
        sequencer.setAt(0, block.timestamp - 2 hours);
        assertEq(uint8(_buy(200e6)), uint8(Outcome.Copied));
    }

    function test_corporateActionPausesCopies() public {
        nvda.setOraclePaused(true);
        _expectSkip(true, SkipReason.CorporateAction);
        _buy(200e6);
    }

    function test_badPrice() public {
        nvdaFeed.set(0);
        _expectSkip(true, SkipReason.BadPrice);
        _buy(200e6);
        nvdaFeed.set(-1);
        _expectSkip(true, SkipReason.BadPrice);
        _buy(200e6);
    }

    function test_offTheOfficialList() public {
        registry.deactivate(address(nvda));
        _expectSkip(true, SkipReason.NotListed);
        _buy(200e6);
    }

    function test_guardsAreCappedAt5Percent() public {
        Rules memory r = _rules();
        r.offHoursGuardBps = 501;
        vm.prank(owner);
        vm.expectRevert(RulesLib.InvalidRules.selector);
        vault.setRules(r);
        r.offHoursGuardBps = 500;
        r.weekdayGuardBps = 600;
        vm.prank(owner);
        vm.expectRevert(RulesLib.InvalidRules.selector);
        vault.setRules(r);
    }

    function test_aSwapThatFailsOtherwiseIsExecutionFailed() public {
        adapter.setBroken(true);
        _expectSkip(true, SkipReason.ExecutionFailed);
        _buy(200e6);
    }

    // ================================================================================== sells

    function test_sellsTheLeadersFraction_rawMathUnaffectedByASplit() public {
        _buy(1_000e6); // $25 of NVDA
        uint256 held = nvda.balanceOf(address(vault));
        // A 2-for-1 split: the multiplier doubles, the feed halves, raw balances don't move.
        nvda.setUIMultiplier(2e18);
        nvdaFeed.set(90.7e8);
        adapter.setPoolPrice(address(nvda), NVDA_PRICE / 2);
        assertEq(nvda.balanceOf(address(vault)), held, "raw balance unchanged");
        assertEq(nvda.balanceOfUI(address(vault)), held * 2, "shares shown doubled");
        _sell(0.5e18);
        assertEq(nvda.balanceOf(address(vault)), held - held / 2, "sold half the raw position");
    }

    function test_sellLeavingDustSellsEverything() public {
        _buy(1_000e6); // $25
        _sell(0.9e18); // would leave $2.50 < $5
        assertEq(nvda.balanceOf(address(vault)), 0);
        assertEq(vault.positions().length, 0);
    }

    function test_aTinySellIsTooSmall() public {
        _buy(1_000e6); // $25
        _expectSkip(false, SkipReason.TooSmall);
        _sell(0.1e18); // $2.50, leaving $22.50
    }

    function test_sellOfSomethingNotHeld() public {
        _expectSkip(false, SkipReason.NotHeld);
        _sell(0.5e18);
    }

    function test_sellsCanBeTurnedOff() public {
        _buy(1_000e6);
        Rules memory r = _rules();
        r.followSells = false;
        _setRules(r);
        _expectSkip(false, SkipReason.SellsOff);
        _sell(0.5e18);
    }

    function test_pauseStopsBuysButFollowsSells() public {
        _buy(1_000e6);
        vm.prank(owner);
        vault.setMode(Mode.SellsOnly);
        _expectSkip(true, SkipReason.Paused);
        _buy(1_000e6);
        assertEq(uint8(_sell(1e18)), uint8(Outcome.Copied));
    }

    // ================================================================================== stop-loss

    function test_stopLossFiresAfterATrade() public {
        Rules memory r = _rules();
        r.stopLossFloorUsd = 95e6;
        _setRules(r);
        _buy(1_000e6); // $25 of NVDA
        nvdaFeed.set(90.7e8); // NVDA halves: the vault is worth ~$87.50
        adapter.setPoolPrice(address(nvda), NVDA_PRICE / 2);
        vm.expectEmit(false, false, false, false, address(vault));
        emit AlonqVault.StopLossTriggered(0, 95e6);
        _buyToken(address(tsla), 10e6); // any copy (here a skip) runs the check
        assertTrue(vault.stopped());
        assertEq(nvda.balanceOf(address(vault)), 0, "sold to USDG");
        _expectSkip(true, SkipReason.Stopped);
        _buy(1_000e6);
    }

    function test_checkStopLossByAnyoneWithoutATrade() public {
        Rules memory r = _rules();
        r.stopLossFloorUsd = 95e6;
        _setRules(r);
        _buy(1_000e6);
        vm.prank(stranger);
        assertFalse(executor.checkStopLoss(address(vault)), "above the floor: nothing happens");
        assertGt(nvda.balanceOf(address(vault)), 0);

        nvdaFeed.set(90.7e8);
        adapter.setPoolPrice(address(nvda), NVDA_PRICE / 2);
        uint256 usdgBefore = usdg.balanceOf(address(vault));
        vm.prank(stranger);
        assertTrue(executor.checkStopLoss(address(vault)));
        assertTrue(vault.stopped());
        assertEq(nvda.balanceOf(address(vault)), 0);
        assertGt(usdg.balanceOf(address(vault)), usdgBefore, "the proceeds stayed in the vault");
        assertEq(usdg.balanceOf(stranger), 0);
    }

    // ================================================================================== fee

    function test_feeIsChargedOnCopiesOnly() public {
        address treasury = makeAddr("treasury");
        config.setFee(0.25e6, treasury);
        _buy(200e6); // $20 copy
        assertEq(usdg.balanceOf(treasury), 0.25e6);
        assertEq(usdg.balanceOf(address(vault)), 100e6 - 20e6 - 0.25e6);
        adapter.setPoolPrice(address(nvda), NVDA_PRICE * 2); // way off: a skip
        _buy(200e6);
        assertEq(usdg.balanceOf(treasury), 0.25e6, "skips are free");
    }

    function test_feeHasAHardCap() public {
        vm.expectRevert(AlonqConfig.FeeTooHigh.selector);
        config.setFee(0.51e6, makeAddr("treasury"));
    }

    // ================================================================================== access

    function test_onlyTheExecutorTrades() public {
        LeaderTrade memory t = _trade(address(nvda), true, 0, 1);
        vm.prank(stranger);
        vm.expectRevert(AlonqVault.NotExecutor.selector);
        vault.copy(t, 200e6);
        vm.prank(owner);
        vm.expectRevert(AlonqVault.NotExecutor.selector);
        vault.copy(t, 200e6);
        vm.prank(stranger);
        vm.expectRevert(AlonqVault.NotExecutor.selector);
        vault.checkStop();
    }

    function test_onlyTheOwnerWithdraws() public {
        vm.startPrank(stranger);
        vm.expectRevert(AlonqVault.NotOwner.selector);
        vault.withdraw(IERC20(address(usdg)), 1);
        vm.expectRevert(AlonqVault.NotOwner.selector);
        vault.closeAndWithdraw();
        vm.expectRevert(AlonqVault.NotOwner.selector);
        vault.setRules(_rules());
        vm.expectRevert(AlonqVault.NotOwner.selector);
        vault.setMode(Mode.Paused);
        vm.stopPrank();
        vm.prank(owner);
        vault.withdraw(IERC20(address(usdg)), 40e6);
        assertEq(usdg.balanceOf(owner), 40e6);
    }

    function test_aCopyLeavesNoAllowanceAndNoFundsOutsideTheVault() public {
        uint256 adapterUsdg = usdg.balanceOf(address(adapter));
        _buy(200e6);
        assertEq(usdg.allowance(address(vault), address(adapter)), 0);
        assertEq(nvda.allowance(address(vault), address(adapter)), 0);
        // Value moved only between the vault and the venue: USDG in = NVDA out at the pool price.
        assertEq(usdg.balanceOf(address(adapter)) - adapterUsdg, 20e6);
        assertApproxEqAbs(vault.vaultValue(), 100e6, 1);
    }

    function test_closeAndWithdrawSellsEverythingToTheOwner() public {
        _buy(1_000e6);
        vm.prank(owner);
        vault.closeAndWithdraw();
        assertEq(nvda.balanceOf(address(vault)), 0);
        assertEq(usdg.balanceOf(address(vault)), 0);
        assertApproxEqAbs(usdg.balanceOf(owner), 100e6, 1);
        assertEq(vault.leader(), address(0));
    }

    function test_vaultsCannotBeReinitialized() public {
        vm.expectRevert(AlonqVault.NotFactory.selector);
        vault.initialize(stranger, leader, _rules(), 0);
    }

    // ================================================================================== helpers

    bytes32 constant SKIPPED =
        keccak256("Skipped(uint256,address,address,bool,uint8,uint8,uint256,uint256,bytes32)");
    bytes32 constant COPIED =
        keccak256("Copied(uint256,address,address,bool,uint256,uint256,uint256,uint8,uint256,bytes32)");

    function _skippedFields() internal returns (SkipReason why, GuardMode m, uint256 guard, uint256 dev) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i = logs.length; i > 0; i--) {
            if (logs[i - 1].emitter == address(vault) && logs[i - 1].topics[0] == SKIPPED) {
                (, uint8 w, uint8 mm, uint256 g, uint256 d,) =
                    abi.decode(logs[i - 1].data, (bool, uint8, uint8, uint256, uint256, bytes32));
                return (SkipReason(w), GuardMode(mm), g, d);
            }
        }
        revert("no Skipped event");
    }

    function _copiedMode() internal returns (GuardMode) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i = logs.length; i > 0; i--) {
            if (logs[i - 1].emitter == address(vault) && logs[i - 1].topics[0] == COPIED) {
                (,,,, uint8 mm,,) =
                    abi.decode(logs[i - 1].data, (bool, uint256, uint256, uint256, uint8, uint256, bytes32));
                return GuardMode(mm);
            }
        }
        revert("no Copied event");
    }
}
