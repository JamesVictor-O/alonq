// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { ISystemContract } from "reactive-lib/interfaces/ISystemContract.sol";
import { AlonqVault } from "../src/AlonqVault.sol";
import { AlonqExecutor } from "../src/AlonqExecutor.sol";
import { Rules, Mode } from "../src/libraries/AlonqTypes.sol";
import { Fixture } from "./utils/Fixture.sol";
import { Relay } from "./utils/MockSystem.sol";

/// @notice Sell copies against histories where the follower's position doesn't match the leader's.
///
/// Policy: after a leader sell, the follower holds the same share of its position that the leader kept of
/// theirs. Two pieces make that hold:
/// - AlonqReactive fixes each sell's fraction at detection, `amount / leaderPositionBefore`, from its own
///   record of the leader's position (the executor's snapshot plus every transfer since). Later sells,
///   buy-backs, wallet moves and slow batches can't change it.
/// - Each vault keeps `owed[token]`: what earlier sells couldn't sell (guard, stale price, under the
///   minimum). A sell adds its share of the rest; the next sell or the cron sweep sells the backlog.
///
/// Numbers: NVDA $181.40. Followers copy 10% up to $1,000 from $2,000 vaults, so a leader buy of 20 NVDA
/// ($3,628) gives each follower exactly 2 NVDA, and every slice below stays above the $5 minimum.
contract SellDivergenceTest is Fixture {
    uint256 internal constant ONE = 1e18;

    function _rich() internal pure returns (Rules memory r) {
        r = _rules();
        r.maxPerTradeUsd = 1000e6;
    }

    function _follower(string memory name) internal returns (AlonqVault) {
        return _newVault(name, 2000e6, _rich());
    }

    function _held(AlonqVault v) internal view returns (uint256) {
        return nvda.balanceOf(address(v));
    }

    /// @dev Relay just the next queued callback (one batch), as a slow relayer might.
    function _relayOne() internal {
        ISystemContract.CallbackConfiguration_V_1_0 memory c = sys.callbackAt(delivered++);
        vm.recordLogs();
        vm.prank(PROXY);
        (bool ok, bytes memory ret) =
            c.recipient.call{ gas: c.gasLimit }(Relay.inject(c.payload, address(rc)));
        assertTrue(ok, string(ret));
        _forwardLogs(address(executor));
    }

    // ------------------------------------------------------------------------------- baseline

    function test_baseline_aHalfSellIsCopiedAsHalf() public {
        AlonqVault v = _follower("f");
        _leaderBuys(address(nvda), 20 * ONE);
        _relayAll();
        assertEq(_held(v), 2 * ONE, "copied 10% of 20 NVDA");
        _leaderSells(address(nvda), 10 * ONE);
        _relayAll();
        assertEq(_held(v), ONE, "the leader kept half, so does the follower");
    }

    // ------------------------------------------------------- 1. the follower missed the leader's buy

    function test_missedTheLeadersBuy_nothingToSell_skippedNotHeld() public {
        _leaderBuys(address(nvda), 20 * ONE); // nobody follows yet: nothing is copied
        AlonqVault v = _follower("late");
        uint256 cash = usdg.balanceOf(address(v));
        _leaderSells(address(nvda), 10 * ONE);
        _relayAll();
        assertEq(_held(v), 0);
        assertEq(usdg.balanceOf(address(v)), cash, "no swap, no fee");
    }

    function test_missedTheFirstBuy_sellsItsShareOfWhatItCopied() public {
        _leaderBuys(address(nvda), 20 * ONE); // before the follower joined
        AlonqVault v = _follower("late");
        _leaderBuys(address(nvda), 20 * ONE); // copied: 2 NVDA
        _relayAll();
        _leaderSells(address(nvda), 20 * ONE); // half of the leader's 40
        _relayAll();
        assertEq(_held(v), ONE, "half of its own position, not 'the 2 NVDA from the second buy'");
    }

    // --------------------------------------------- 2. the follower's buy was refused by the price guard

    function test_guardRefusedTheBuy_theSellFindsNothing() public {
        AlonqVault v = _follower("f");
        adapter.setPoolPrice(address(nvda), NVDA_PRICE * 10_300 / 10_000); // pool 3% above the feed
        _leaderBuys(address(nvda), 20 * ONE);
        _relayAll();
        assertEq(_held(v), 0, "refused the buy");
        adapter.setPoolPrice(address(nvda), NVDA_PRICE);
        _leaderSells(address(nvda), 10 * ONE);
        _relayAll();
        assertEq(_held(v), 0);
    }

    function test_guardRefusedOneOfTwoBuys_theSellHalvesWhatItHas() public {
        AlonqVault v = _follower("f");
        adapter.setPoolPrice(address(nvda), NVDA_PRICE * 10_300 / 10_000);
        _leaderBuys(address(nvda), 20 * ONE); // refused
        _relayAll();
        adapter.setPoolPrice(address(nvda), NVDA_PRICE);
        _leaderBuys(address(nvda), 20 * ONE); // copied: 2 NVDA
        _relayAll();
        _leaderSells(address(nvda), 20 * ONE); // half of 40
        _relayAll();
        assertEq(_held(v), ONE);
    }

    // ------------------------------------------------- 3. the follower has already sold part of it

    function test_alreadySoldPart_eachSellTakesItsShareOfWhatsLeft() public {
        AlonqVault v = _follower("f");
        _leaderBuys(address(nvda), 20 * ONE);
        _relayAll();
        _leaderSells(address(nvda), 10 * ONE); // leader 20 → 10
        _relayAll();
        _leaderSells(address(nvda), 5 * ONE); // leader 10 → 5: kept 25% overall
        _relayAll();
        assertEq(_held(v), ONE / 2, "25% of 2 NVDA");
    }

    // -------------------------------------------- 4. the owner withdrew some of the token by hand

    function test_ownerWithdrewHalf_theSellTakesItsShareOfTheRest() public {
        AlonqVault v = _follower("f");
        _leaderBuys(address(nvda), 20 * ONE);
        _relayAll();
        vm.prank(makeAddr("f"));
        v.withdraw(IERC20(address(nvda)), ONE);
        _leaderSells(address(nvda), 10 * ONE);
        _relayAll();
        assertEq(_held(v), ONE / 2, "half of the 1 NVDA still in the vault");
    }

    function test_ownerWithdrewAll_theSellFindsNothing() public {
        AlonqVault v = _follower("f");
        _leaderBuys(address(nvda), 20 * ONE);
        _relayAll();
        vm.prank(makeAddr("f"));
        v.withdraw(IERC20(address(nvda)), 2 * ONE);
        _leaderSells(address(nvda), 10 * ONE);
        _relayAll();
        assertEq(_held(v), 0);
    }

    // ------------------------------------- 5. several leader moves before the callbacks land

    function test_twoSellsToZeroBeforeTheCallbacks_endsFlatLikeTheLeader() public {
        AlonqVault v = _follower("f");
        _leaderBuys(address(nvda), 20 * ONE);
        _relayAll();
        _leaderSells(address(nvda), 10 * ONE);
        _leaderSells(address(nvda), 10 * ONE); // both queued
        _relayAll();
        assertEq(_held(v), 0);
    }

    function test_twoPartialSellsBeforeTheCallbacks_eachKeepsItsOwnFraction() public {
        AlonqVault v = _follower("f");
        _leaderBuys(address(nvda), 20 * ONE);
        _relayAll();
        _leaderSells(address(nvda), 10 * ONE); // 20 → 10 (50%)
        _leaderSells(address(nvda), 5 * ONE); // 10 → 5 (50%): the leader kept 25%
        assertEq(rc.trade(2).fraction, ONE / 2, "fixed at detection");
        assertEq(rc.trade(3).fraction, ONE / 2);
        _relayAll();
        assertEq(_held(v), ONE / 2, "25%, like the leader (it was 16.7%)");
    }

    function test_sellThenBuyBackBeforeTheCallback_sellsHalfThenBuysBack() public {
        AlonqVault v = _follower("f");
        _leaderBuys(address(nvda), 20 * ONE);
        _relayAll();
        _leaderSells(address(nvda), 10 * ONE); // sold half
        _leaderBuys(address(nvda), 10 * ONE); // and bought it back before the callback ran
        _relayAll();
        assertEq(_held(v), 2 * ONE, "sold 1, bought 1 back (it was 2.33)");
    }

    function test_aTransferOutAfterTheSell_isNotAnExit() public {
        AlonqVault v = _follower("f");
        _leaderBuys(address(nvda), 20 * ONE);
        _relayAll();
        _leaderSells(address(nvda), 10 * ONE); // sold half
        address cold = makeAddr("leader cold wallet");
        vm.prank(leader);
        assertTrue(nvda.transfer(cold, 10 * ONE)); // moved the rest to another wallet: not a trade
        _react(_transferLog(address(nvda), leader, cold, 10 * ONE));
        _relayAll();
        assertEq(_held(v), ONE, "half, as the leader sold (it was a full exit)");
        assertEq(rc.positionOf(leader, address(nvda)), 0, "the move still updates the record");
    }

    function test_parallelBatchesSellTheSameFractionOfTheSameTrade() public {
        AlonqVault[] memory v = new AlonqVault[](25);
        for (uint256 i; i < 25; i++) {
            v[i] = _follower(string.concat("f", vm.toString(i)));
        }
        _leaderBuys(address(nvda), 20 * ONE);
        _relayAll();
        _leaderSells(address(nvda), 10 * ONE); // trade A: 3 callbacks of 10, 10, 5 followers
        _relayOne(); // only followers 0-9 have sold when...
        _leaderSells(address(nvda), 5 * ONE); // ...the leader sells again (trade B)
        _relayAll();
        for (uint256 i; i < 25; i++) {
            assertEq(_held(v[i]), ONE / 2, "every batch: 50% then 50%");
        }
    }

    // --------------------------------------------------------- 6. the follower's sell fails

    function test_aFailedFullExitIsRetriedByTheSweep() public {
        AlonqVault v = _follower("f");
        _leaderBuys(address(nvda), 20 * ONE);
        _relayAll();
        adapter.setPoolPrice(address(nvda), NVDA_PRICE * 9_700 / 10_000); // pool 3% under: guard refuses
        _leaderSells(address(nvda), 20 * ONE); // the leader exits completely
        _relayAll();
        assertEq(_held(v), 2 * ONE, "refused");
        assertEq(v.owed(address(nvda)), 2 * ONE, "and owed");

        _cronTick(); // still refused: stays owed
        _relayAll();
        assertEq(_held(v), 2 * ONE);

        adapter.setPoolPrice(address(nvda), NVDA_PRICE); // the pool recovers
        _cronTick();
        _relayAll();
        assertEq(_held(v), 0, "the sweep sold it (it used to stay forever)");
        assertEq(v.owed(address(nvda)), 0);
        assertEq(v.positions().length, 0);
    }

    function test_aFailedPartialSellIsCaughtUpByTheNextSell() public {
        AlonqVault v = _follower("f");
        _leaderBuys(address(nvda), 20 * ONE);
        _relayAll();
        adapter.setBroken(true); // the swap reverts: ExecutionFailed
        _leaderSells(address(nvda), 10 * ONE); // 20 → 10
        _relayAll();
        assertEq(v.owed(address(nvda)), ONE, "the half sell failed: owed");
        adapter.setBroken(false);
        _leaderSells(address(nvda), 5 * ONE); // 10 → 5: the leader kept 25%
        _relayAll();
        assertEq(_held(v), ONE / 2, "the owed 1 plus half of the other 1");
        assertEq(v.owed(address(nvda)), 0);
    }

    function test_aFailedPartialSellIsCaughtUpByTheSweep() public {
        AlonqVault v = _follower("f");
        _leaderBuys(address(nvda), 20 * ONE);
        _relayAll();
        adapter.setBroken(true);
        _leaderSells(address(nvda), 10 * ONE);
        _relayAll();
        adapter.setBroken(false);
        _cronTick();
        _relayAll();
        assertEq(_held(v), ONE);
        assertEq(v.owed(address(nvda)), 0);
    }

    function test_aBuyDoesntForgiveWhatsOwed() public {
        AlonqVault v = _follower("f");
        _leaderBuys(address(nvda), 20 * ONE);
        _relayAll();
        adapter.setBroken(true);
        _leaderSells(address(nvda), 10 * ONE); // 20 → 10, follower owes 1
        _relayAll();
        adapter.setBroken(false);
        _leaderBuys(address(nvda), 10 * ONE); // back to 20; the follower buys 1 → holds 3, owes 1
        _relayAll();
        _leaderSells(address(nvda), 20 * ONE); // exit
        _relayAll();
        assertEq(_held(v), 0, "flat with the leader");
    }

    function test_smallScaleOutsAddUpUntilTheyClearTheMinimum() public {
        // A $100 vault copying 10% up to $25: the position is $25, so a 10% scale-out is $2.50 < $5 minimum.
        AlonqVault v = _newVault("small", 100e6, _rules());
        _leaderBuys(address(nvda), 2 * ONE);
        _relayAll();
        uint256 bought = _held(v);
        for (uint256 i; i < 4; i++) {
            _leaderSells(address(nvda), ONE / 5); // four 0.2 NVDA sells: the leader keeps 60%
            _relayAll();
        }
        // In step with the leader apart from what's still owed, and that's under one minimum trade.
        uint256 owedNow = v.owed(address(nvda));
        assertApproxEqRel(_held(v) - owedNow, bought * 6 / 10, 1e12, "position less owed = the leader's 60%");
        assertLt(owedNow * NVDA_PRICE / ONE, 5e6, "what's owed is under the $5 minimum");
        assertLt(_held(v), bought * 8 / 10, "it did sell (it used to hold 100%)");
    }

    // ------------------------------------------------------ the owner's moves and the vault's mode

    function test_ownerWithdrawalShrinksWhatsOwedInProportion() public {
        AlonqVault v = _follower("f");
        _leaderBuys(address(nvda), 20 * ONE);
        _relayAll();
        adapter.setBroken(true);
        _leaderSells(address(nvda), 10 * ONE); // owes 1 of 2
        _relayAll();
        vm.prank(makeAddr("f"));
        v.withdraw(IERC20(address(nvda)), ONE); // took half the position
        assertEq(v.owed(address(nvda)), ONE / 2, "half of what was owed");
        adapter.setBroken(false);
        _cronTick();
        _relayAll();
        assertEq(_held(v), ONE / 2, "the leader kept half; so did what the owner left in");
    }

    function test_aPausedVaultIsNotCaughtUp() public {
        AlonqVault v = _follower("f");
        _leaderBuys(address(nvda), 20 * ONE);
        _relayAll();
        adapter.setBroken(true);
        _leaderSells(address(nvda), 10 * ONE);
        _relayAll();
        adapter.setBroken(false);
        vm.prank(makeAddr("f"));
        v.setMode(Mode.Paused);
        _cronTick();
        _relayAll();
        assertEq(_held(v), 2 * ONE, "paused copies nothing, retries included");
    }

    // ------------------------------------------------------------ the leader's recorded position

    function test_theFirstFollowerSnapshotsWhatTheLeaderAlreadyHolds() public {
        nvda.mint(leader, 7 * ONE); // held before anyone followed
        tsla.mint(leader, 3 * ONE);
        assertEq(rc.positionOf(leader, address(nvda)), 0);
        _follower("f");
        assertEq(rc.positionOf(leader, address(nvda)), 7 * ONE);
        assertEq(rc.positionOf(leader, address(tsla)), 3 * ONE);
        _leaderBuys(address(nvda), 3 * ONE);
        assertEq(rc.positionOf(leader, address(nvda)), 10 * ONE, "plus every transfer since");
    }

    function test_aNewSubscriptionForgetsTheOldRecord() public {
        AlonqVault v = _follower("f");
        _leaderBuys(address(nvda), 20 * ONE);
        _relayAll();
        vm.recordLogs();
        vm.prank(makeAddr("f"));
        v.unfollow(); // the last follower: unsubscribed, transfers no longer seen
        _forwardLogs(address(executor));
        vm.prank(leader);
        assertTrue(nvda.transfer(stranger, 15 * ONE)); // unseen
        _follower("g"); // re-subscribes and re-snapshots
        assertEq(rc.positionOf(leader, address(nvda)), 5 * ONE, "the real balance, not the stale 20");
    }

    function test_anUnknownPositionFallsBackToTheBalanceAndResyncs() public {
        AlonqVault v = _follower("f");
        _leaderBuys(address(nvda), 20 * ONE);
        _relayAll();
        nvda.mint(leader, 20 * ONE); // an inflow the record missed (say, a lost log): it thinks 20, really 40
        _leaderSells(address(nvda), 30 * ONE); // more than recorded: the fraction is unknown
        assertEq(rc.trade(2).fraction, 0);
        _relayAll();
        // Executor fallback: 30 / (10 + 30) = 75%, and the record is resynced to the real 10.
        assertEq(_held(v), ONE / 2);
        assertEq(rc.positionOf(leader, address(nvda)), 10 * ONE);
    }

    function test_theOperatorCanResyncALeader() public {
        _follower("f");
        _leaderBuys(address(nvda), 20 * ONE);
        nvda.mint(leader, 5 * ONE); // missed
        address[] memory tokens = new address[](1);
        tokens[0] = address(nvda);
        vm.recordLogs();
        executor.syncLeader(leader, tokens);
        _forwardLogs(address(executor));
        assertEq(rc.positionOf(leader, address(nvda)), 25 * ONE);

        vm.prank(stranger);
        vm.expectRevert(AlonqExecutor.OnlyDeployer.selector);
        executor.syncLeader(leader, tokens);
    }
}
