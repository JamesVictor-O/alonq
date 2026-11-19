// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { AlonqVault } from "../src/AlonqVault.sol";
import { AlonqExecutor } from "../src/AlonqExecutor.sol";
import { Rules, RulesLib, Mode, Outcome, SkipReason } from "../src/libraries/AlonqTypes.sol";
import { Fixture } from "./utils/Fixture.sol";

contract AlonqVaultTest is Fixture {
    AlonqVault vault;
    address owner = makeAddr("owner");

    function setUp() public override {
        super.setUp();
        vault = _newVault(owner, 100e6, _rules());
    }

    function _buy(address token, uint256 notional, uint256 id) internal returns (Outcome) {
        vm.prank(address(executor));
        return vault.copyBuy(token, notional, id);
    }

    function _sell(address token, uint256 fractionWad, uint256 id) internal returns (Outcome) {
        vm.prank(address(executor));
        return vault.copySell(token, fractionWad, id);
    }

    function _expectSkip(uint256 id, address token, bool isBuy, SkipReason reason) internal {
        vm.expectEmit(address(vault));
        emit AlonqVault.CopySkipped(id, token, isBuy, reason);
    }

    // ================================================================================== buys

    function test_buyCopiesTheFollowersShareAtTheReferencePrice() public {
        // Leader buys $200 of NVDA; 10% is $20 (under the $25 cap).
        uint256 expectedOut = 20e6 * 1e18 / NVDA_PRICE;
        vm.expectEmit(address(vault));
        emit AlonqVault.CopyExecuted(1, address(nvda), true, 20e6, expectedOut, NVDA_PRICE);
        assertEq(uint8(_buy(address(nvda), 200e6, 1)), uint8(Outcome.Copied));
        assertEq(usdg.balanceOf(address(vault)), 80e6);
        assertEq(nvda.balanceOf(address(vault)), expectedOut);
        assertEq(vault.positions().length, 1);
        assertApproxEqAbs(vault.vaultValue(), 100e6, 1);
    }

    function test_buyIsCappedAtMaxPerTrade() public {
        _buy(address(nvda), 1_000e6, 1); // 10% = $100, capped at $25
        assertEq(usdg.balanceOf(address(vault)), 75e6);
    }

    function test_skipWhenThePoolIsOutsideTheBand() public {
        swap.setPoolPrice(address(nvda), NVDA_PRICE * 10_160 / 10_000); // pool 1.6% above, band 1%
        _expectSkip(1, address(nvda), true, SkipReason.PriceBand);
        assertEq(uint8(_buy(address(nvda), 200e6, 1)), uint8(Outcome.Skipped));
        assertEq(usdg.balanceOf(address(vault)), 100e6, "funds stayed put");
    }

    function test_buyInsideTheBandIsCopied() public {
        swap.setPoolPrice(address(nvda), NVDA_PRICE * 10_090 / 10_000); // 0.9% above, band 1%
        assertEq(uint8(_buy(address(nvda), 200e6, 1)), uint8(Outcome.Copied));
    }

    function test_skipWhenExposureWouldPassTheLimit() public {
        _buy(address(nvda), 200e6, 1); // 20% in NVDA
        _buy(address(nvda), 200e6, 2); // 40%: at the limit, allowed
        _expectSkip(3, address(nvda), true, SkipReason.Exposure);
        _buy(address(nvda), 200e6, 3); // 60% > 40%
    }

    function test_skipWhenMarketClosedAndRuleIsSkip() public {
        vm.warp(block.timestamp + 16 minutes);
        _expectSkip(1, address(nvda), true, SkipReason.MarketClosed);
        _buy(address(nvda), 200e6, 1);
    }

    function test_skipWhenTheIssuerPausedTheOracle() public {
        nvda.setOraclePaused(true);
        _expectSkip(1, address(nvda), true, SkipReason.MarketClosed);
        _buy(address(nvda), 200e6, 1);
    }

    function test_marketClosedFollowsWithTheTighterBandWhenAllowed() public {
        Rules memory r = _rules();
        (r.closedMode, r.closedBandBps) = (1, 50); // follow, but within 0.5%
        vm.prank(owner);
        vault.setRules(r);
        vm.warp(block.timestamp + 16 minutes);

        swap.setPoolPrice(address(nvda), NVDA_PRICE * 10_080 / 10_000); // 0.8%: fine normally, not now
        _expectSkip(1, address(nvda), true, SkipReason.PriceBand);
        _buy(address(nvda), 200e6, 1);

        swap.setPoolPrice(address(nvda), NVDA_PRICE * 10_030 / 10_000); // 0.3%
        assertEq(uint8(_buy(address(nvda), 200e6, 2)), uint8(Outcome.Copied));
    }

    function test_skipTokensOffTheOfficialList() public {
        registry.deactivate(address(nvda));
        _expectSkip(1, address(nvda), true, SkipReason.TokenNotListed);
        _buy(address(nvda), 200e6, 1);
        _expectSkip(2, makeAddr("fakeNVDA"), true, SkipReason.TokenNotListed);
        _buy(makeAddr("fakeNVDA"), 200e6, 2);
    }

    function test_skipTooSmall() public {
        _expectSkip(1, address(nvda), true, SkipReason.TooSmall);
        _buy(address(nvda), 5e6, 1); // 10% of $5 = $0.50 < $1 minimum
    }

    function test_skipWithNoUsdg() public {
        AlonqVault empty = _newVault(makeAddr("empty"), 0, _rules());
        vm.expectEmit(address(empty));
        emit AlonqVault.CopySkipped(1, address(nvda), true, SkipReason.NoBalance);
        vm.prank(address(executor));
        empty.copyBuy(address(nvda), 200e6, 1);
    }

    function test_skipWhenTheSwapFailsForAnotherReason() public {
        swap.setBroken(true);
        _expectSkip(1, address(nvda), true, SkipReason.SwapFailed);
        _buy(address(nvda), 200e6, 1);
        assertEq(usdg.allowance(address(vault), address(swap)), 0, "approval reset");
    }

    // ================================================================================== sells

    function test_sellMatchesTheLeadersFraction() public {
        _buy(address(nvda), 200e6, 1);
        uint256 held = nvda.balanceOf(address(vault));
        assertEq(uint8(_sell(address(nvda), 0.5e18, 2)), uint8(Outcome.Copied));
        assertEq(nvda.balanceOf(address(vault)), held - held / 2);
        _sell(address(nvda), 1e18, 3); // leader exits fully
        assertEq(nvda.balanceOf(address(vault)), 0);
        assertEq(vault.positions().length, 0);
        assertApproxEqAbs(usdg.balanceOf(address(vault)), 100e6, 2);
    }

    function test_sellWithNothingHeldIsSkipped() public {
        _expectSkip(1, address(nvda), false, SkipReason.NoBalance);
        _sell(address(nvda), 0.5e18, 1);
    }

    function test_sellOutsideTheBandIsSkipped() public {
        _buy(address(nvda), 200e6, 1);
        swap.setPoolPrice(address(nvda), NVDA_PRICE * 9_840 / 10_000); // pool 1.6% below
        _expectSkip(2, address(nvda), false, SkipReason.PriceBand);
        _sell(address(nvda), 1e18, 2);
    }

    // ================================================================================== modes

    function test_sellsOnlyStopsBuysButFollowsExits() public {
        _buy(address(nvda), 200e6, 1);
        vm.prank(owner);
        vault.setMode(Mode.SellsOnly);
        _expectSkip(2, address(nvda), true, SkipReason.Paused);
        _buy(address(nvda), 200e6, 2);
        assertEq(uint8(_sell(address(nvda), 1e18, 3)), uint8(Outcome.Copied));
    }

    function test_pausedCopiesNothing() public {
        _buy(address(nvda), 200e6, 1);
        vm.prank(owner);
        vault.setMode(Mode.Paused);
        _expectSkip(2, address(nvda), true, SkipReason.Paused);
        _buy(address(nvda), 200e6, 2);
        _expectSkip(3, address(nvda), false, SkipReason.Paused);
        _sell(address(nvda), 1e18, 3);
    }

    // ================================================================================== stop-loss

    function test_stopLossSellsEverythingAndStopsCopying() public {
        Rules memory r = _rules();
        r.stopFloor = 95e6;
        vm.prank(owner);
        vault.setRules(r);
        _buy(address(nvda), 200e6, 1); // $20 of NVDA, $80 USDG

        vm.prank(address(executor));
        assertFalse(vault.checkStop(), "above the floor");

        // NVDA halves: vault is worth ~$90 < $95.
        nvdaFeed.set(90.7e8);
        swap.setPoolPrice(address(nvda), NVDA_PRICE / 2);
        vm.prank(address(executor));
        assertTrue(vault.checkStop());
        assertTrue(vault.stopped());
        assertEq(nvda.balanceOf(address(vault)), 0, "everything in USDG");
        assertApproxEqAbs(usdg.balanceOf(address(vault)), 90e6, 2);

        _expectSkip(2, address(nvda), true, SkipReason.Stopped);
        _buy(address(nvda), 200e6, 2);
    }

    function test_followingAgainClearsTheStop() public {
        Rules memory r = _rules();
        r.stopFloor = 1_000e6;
        vm.prank(owner);
        vault.setRules(r);
        vm.prank(address(executor));
        vault.checkStop();
        assertTrue(vault.stopped());

        vm.startPrank(owner);
        vault.unfollow();
        vault.follow(leader);
        vm.stopPrank();
        assertFalse(vault.stopped());
    }

    // ================================================================================== owner

    function test_ownerCanWithdrawAnyTokenAnyTime() public {
        _buy(address(nvda), 200e6, 1);
        uint256 held = nvda.balanceOf(address(vault));
        vm.startPrank(owner);
        vault.withdraw(IERC20(address(nvda)), held);
        vault.withdraw(IERC20(address(usdg)), 80e6);
        vm.stopPrank();
        assertEq(nvda.balanceOf(owner), held);
        assertEq(usdg.balanceOf(owner), 80e6);
        assertEq(vault.positions().length, 0);
    }

    function test_closeAndWithdrawSellsEverythingAndUnfollows() public {
        _buy(address(nvda), 200e6, 1);
        _buy(address(tsla), 200e6, 2);
        vm.prank(owner);
        vault.closeAndWithdraw();
        assertApproxEqAbs(usdg.balanceOf(owner), 100e6, 3);
        assertEq(vault.leader(), address(0));
        assertEq(executor.followerCount(leader), 0);
        assertEq(uint8(vault.mode()), uint8(Mode.Paused));
    }

    function test_closeAndWithdrawHandsOverWhatItCantSell() public {
        _buy(address(nvda), 200e6, 1);
        uint256 held = nvda.balanceOf(address(vault));
        vm.warp(block.timestamp + 16 minutes); // market closed: can't sell within the rules
        vm.prank(owner);
        vault.closeAndWithdraw();
        assertEq(nvda.balanceOf(owner), held, "tokens handed over instead");
        assertEq(usdg.balanceOf(owner), 80e6);
    }

    function test_switchingLeadersMovesTheFollow() public {
        address other = makeAddr("other");
        vm.prank(other);
        leaders.list("Bo", "@bo", 0);
        vm.prank(owner);
        vault.follow(other);
        assertEq(executor.followerCount(leader), 0);
        assertEq(executor.followerCount(other), 1);
        assertEq(executor.leaderOf(address(vault)), other);
    }

    function test_cannotFollowAnUnlistedLeader() public {
        vm.prank(owner);
        vm.expectRevert(AlonqExecutor.LeaderNotListed.selector);
        vault.follow(makeAddr("nobody"));
    }

    function test_rulesAreValidated() public {
        Rules memory r = _rules();
        r.bandBps = 600; // > 5% isn't a price check
        vm.prank(owner);
        vm.expectRevert(RulesLib.InvalidRules.selector);
        vault.setRules(r);

        r = _rules();
        r.copyBps = 0;
        vm.prank(owner);
        vm.expectRevert(RulesLib.InvalidRules.selector);
        vault.setRules(r);

        r = _rules();
        (r.closedMode, r.closedBandBps) = (1, 200); // closed band wider than the normal band
        vm.prank(owner);
        vm.expectRevert(RulesLib.InvalidRules.selector);
        vault.setRules(r);
    }

    // ================================================================================== access

    function test_onlyTheExecutorTrades() public {
        vm.expectRevert(AlonqVault.NotExecutor.selector);
        vault.copyBuy(address(nvda), 200e6, 1);
        vm.expectRevert(AlonqVault.NotExecutor.selector);
        vault.copySell(address(nvda), 1e18, 1);
        vm.expectRevert(AlonqVault.NotExecutor.selector);
        vault.checkStop();
    }

    function test_onlyTheOwnerManagesTheVault() public {
        vm.startPrank(makeAddr("stranger"));
        vm.expectRevert(AlonqVault.NotOwner.selector);
        vault.withdraw(IERC20(address(usdg)), 1);
        vm.expectRevert(AlonqVault.NotOwner.selector);
        vault.closeAndWithdraw();
        vm.expectRevert(AlonqVault.NotOwner.selector);
        vault.setRules(_rules());
        vm.expectRevert(AlonqVault.NotOwner.selector);
        vault.setMode(Mode.Paused);
        vm.expectRevert(AlonqVault.NotOwner.selector);
        vault.follow(leader);
        vm.stopPrank();
    }

    function test_vaultsCannotBeReinitialized() public {
        vm.prank(address(factory));
        vm.expectRevert(AlonqVault.AlreadyInitialized.selector);
        vault.initialize(makeAddr("thief"), leader, _rules(), 0);

        AlonqVault impl = AlonqVault(factory.IMPLEMENTATION());
        vm.prank(address(factory));
        vm.expectRevert(AlonqVault.AlreadyInitialized.selector);
        impl.initialize(makeAddr("thief"), leader, _rules(), 0);

        vm.expectRevert(AlonqVault.NotFactory.selector);
        vault.initialize(makeAddr("thief"), leader, _rules(), 0);
    }
}
