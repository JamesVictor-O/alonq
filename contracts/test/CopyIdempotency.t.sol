// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Vm, console } from "forge-std/Test.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { ISystemContract } from "reactive-lib/interfaces/ISystemContract.sol";
import { IReactive } from "reactive-lib/interfaces/IReactive.sol";
import { AlonqVault } from "../src/AlonqVault.sol";
import { AlonqExecutor } from "../src/AlonqExecutor.sol";
import { LeaderTrade } from "../src/libraries/AlonqTypes.sol";
import { Fixture } from "./utils/Fixture.sol";
import { Relay } from "./utils/MockSystem.sol";

/// @dev Stands in for a vault that reverts.
contract Failing {
    fallback() external {
        revert("broken");
    }
}

/// @dev Stands in for a vault that does nothing and reports a copy: isolates the executor's own cost per vault.
contract Noop {
    fallback() external {
        assembly {
            mstore(0, 0)
            return(0, 32)
        }
    }
}

/// @dev Stands in for a vault that, while being called, checks whether the executor already recorded the copy and
/// tries to re-enter the executor.
contract Snooper {
    AlonqExecutor immutable EXECUTOR;
    bool public sawRecord;
    bool public reentryRefused;

    constructor(AlonqExecutor e) {
        EXECUTOR = e;
    }

    fallback() external {
        (LeaderTrade memory t,) = abi.decode(msg.data[4:], (LeaderTrade, uint256));
        sawRecord = EXECUTOR.copied(keccak256(abi.encode(t.originTx, t.originLogIndex)), address(this));
        try EXECUTOR.onLeaderTrade(address(0), t, 0, 4, 4) {
            reentryRefused = false;
        } catch {
            reentryRefused = true;
        }
        assembly {
            mstore(0, 0)
            return(0, 32)
        }
    }
}

/// @notice Each leader trade is copied at most once per follower vault, whatever the delivery: duplicated
/// callbacks, the same origin log reported twice, batches out of order, followers moving in the list. A failed
/// copy isn't recorded, so it can be retried; a vault's own decision (a Skipped) counts as done.
contract CopyIdempotencyTest is Fixture {
    uint256 internal constant ONE = 1e18;

    function _deliver(uint256 index) internal returns (Vm.Log[] memory logs) {
        ISystemContract.CallbackConfiguration_V_1_0 memory c = sys.callbackAt(index);
        vm.recordLogs();
        vm.prank(PROXY);
        (bool ok, bytes memory ret) =
            c.recipient.call{ gas: c.gasLimit }(Relay.inject(c.payload, address(rc)));
        assertTrue(ok, string(ret));
        logs = vm.getRecordedLogs();
        _forwardLogs(address(executor));
    }

    function _count(Vm.Log[] memory logs, bytes32 topic, address vault) internal pure returns (uint256 n) {
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].topics[0] == topic && address(uint160(uint256(logs[i].topics[1]))) == vault) n++;
        }
    }

    function _held(AlonqVault v) internal view returns (uint256) {
        return nvda.balanceOf(address(v));
    }

    // -------------------------------------------------------------------------- duplicate deliveries

    function test_theSameCallbackDeliveredTwice_copiesOnce() public {
        AlonqVault[] memory v = _vaults(2);
        _leaderBuys(address(nvda), 20 * ONE);
        _deliver(0);
        uint256 a = _held(v[0]);
        uint256 cash = usdg.balanceOf(address(v[0]));
        assertGt(a, 0);

        Vm.Log[] memory again = _deliver(0);
        assertEq(_held(v[0]), a, "no second buy");
        assertEq(usdg.balanceOf(address(v[0])), cash, "no second spend, no second fee");
        assertEq(
            _count(again, AlonqExecutor.CopyAlreadyProcessed.selector, address(v[0])),
            1,
            "reported as a duplicate"
        );
        assertEq(_count(again, AlonqExecutor.CopyAlreadyProcessed.selector, address(v[1])), 1);
        assertEq(_count(again, AlonqVault.Copied.selector, address(v[0])), 0);
    }

    function test_theSameOriginLogReportedTwice_copiesOnce() public {
        AlonqVault[] memory v = _vaults(1);
        _newTx();
        nvda.mint(leader, 20 * ONE);
        _react(_swapLog(address(nvda), int256(20 * ONE)));
        IReactive.LogRecord memory l = _transferLog(address(nvda), poolManager, leader, 20 * ONE);
        _react(l);
        _react(l); // Reactive delivers the same origin log again
        assertEq(sys.callbacks(), 1, "the reactive contract applies each origin log once");
        assertEq(rc.positionOf(leader, address(nvda)), 20 * ONE, "and doesn't count it twice in the position");
        _deliver(0);
        uint256 once = _held(v[0]);
        assertGt(once, 0);
        _deliver(0); // and the executor's record holds if the callback itself repeats
        assertEq(_held(v[0]), once);
    }

    function test_twoTokensInOneTransactionAreTwoTrades() public {
        AlonqVault[] memory v = _vaults(1);
        _newTx();
        nvda.mint(leader, 20 * ONE);
        tsla.mint(leader, 5 * ONE);
        _react(_swapLog(address(nvda), int256(20 * ONE)));
        _react(_transferLog(address(nvda), poolManager, leader, 20 * ONE));
        _react(_swapLog(address(tsla), int256(5 * ONE)));
        _react(_transferLog(address(tsla), poolManager, leader, 5 * ONE));
        _relayAll();
        LeaderTrade memory t1 = rc.trade(1);
        LeaderTrade memory t2 = rc.trade(2);
        assertEq(t1.originTx, t2.originTx, "one transaction");
        assertTrue(executor.tradeKey(t1) != executor.tradeKey(t2), "two trades");
        assertTrue(executor.copied(executor.tradeKey(t1), address(v[0])));
        assertTrue(executor.copied(executor.tradeKey(t2), address(v[0])));
    }

    // ------------------------------------------------------------------ batches and follower moves

    function test_separateBatchesOutOfOrder_eachVaultCopiesOnce() public {
        AlonqVault[] memory v = _vaults(6); // batches [0,4) and [4,6)
        _leaderBuys(address(nvda), 20 * ONE);
        assertEq(sys.callbacks(), 2);
        _deliver(1); // the second batch first
        _deliver(0);
        uint256 each = _held(v[0]);
        for (uint256 i; i < 6; i++) {
            assertEq(_held(v[i]), each, "every follower once");
        }
        _deliver(1); // and both again
        _deliver(0);
        for (uint256 i; i < 6; i++) {
            assertEq(_held(v[i]), each, "still once");
        }
    }

    function test_anUnfollowDuringATrade_movesNobody_skipsNobody_copiesNobodyTwice() public {
        AlonqVault[] memory v = _vaults(6); // [v0 v1 v2 v3 | v4 v5]
        _leaderBuys(address(nvda), 20 * ONE);
        _deliver(1); // v4 and v5 copy
        uint256 each = _held(v[5]);
        assertGt(each, 0);

        vm.recordLogs();
        vm.prank(makeAddr("follower1"));
        v[1].unfollow(); // its slot is emptied; nobody moves into it
        _forwardLogs(address(executor));
        assertEq(executor.followersOf(leader, 1, 2)[0], address(0), "an empty slot");
        assertEq(executor.followersOf(leader, 5, 6)[0], address(v[5]), "v5 stays where it was");
        assertEq(executor.followerCount(leader), 5);
        assertEq(executor.followerSlots(leader), 6);

        _deliver(0); // [v0 _ v2 v3]
        for (uint256 i; i < 6; i++) {
            assertEq(_held(v[i]), i == 1 ? 0 : each, "every follower once, the leaver none");
        }
    }

    function test_aFollowerWhoJoinsDuringATrade_doesntGetThatTrade() public {
        AlonqVault[] memory v = _vaults(4); // one full batch, then a fifth follower's batch
        _leaderBuys(address(nvda), 20 * ONE);
        _deliver(0);
        vm.roll(block.number + 1); // later
        AlonqVault late = _newVault("late", 100e6, _rules()); // slot 4
        // The trade's continuation (or a re-delivery covering the new slot) reaches the newcomer: not copied.
        ISystemContract.CallbackConfiguration_V_1_0 memory c = sys.callbackAt(0);
        (bool ok,) = _deliverAt(c, 4);
        assertTrue(ok);
        assertEq(_held(late), 0, "joined after the trade");
        assertGt(_held(v[0]), 0);
        // Its next trade is copied normally.
        _leaderBuys(address(nvda), 20 * ONE);
        _relayAll();
        assertGt(_held(late), 0);
    }

    function test_aNewFollowerFillsAnEmptySlot_andTheLastLeaverResetsTheList() public {
        AlonqVault[] memory v = _vaults(3);
        vm.recordLogs();
        vm.prank(makeAddr("follower1"));
        v[1].unfollow();
        _forwardLogs(address(executor));
        AlonqVault next = _newVault("next", 100e6, _rules());
        assertEq(executor.followersOf(leader, 1, 2)[0], address(next), "reuses the empty slot");
        assertEq(executor.followerSlots(leader), 3);
        for (uint256 i; i < 3; i++) {
            address owner = i == 1 ? makeAddr("next") : makeAddr(string.concat("follower", vm.toString(i)));
            AlonqVault x = i == 1 ? next : v[i];
            vm.recordLogs();
            vm.prank(owner);
            x.unfollow();
            _forwardLogs(address(executor));
        }
        assertEq(executor.followerCount(leader), 0);
        assertEq(executor.followerSlots(leader), 0, "a clean list");
        assertEq(rc.followerCount(leader), 0, "and the reactive contract unsubscribed");
    }

    /// @dev Deliver a copy callback's trade for the batch starting at `cursor`, as a continuation would.
    function _deliverAt(ISystemContract.CallbackConfiguration_V_1_0 memory c, uint256 cursor)
        internal
        returns (bool ok, bytes memory ret)
    {
        bytes memory args = new bytes(c.payload.length - 4);
        for (uint256 i; i < args.length; i++) {
            args[i] = c.payload[i + 4];
        }
        (, LeaderTrade memory t,,,) = abi.decode(args, (address, LeaderTrade, uint256, uint256, uint256));
        vm.prank(PROXY);
        (ok, ret) = address(executor)
            .call(abi.encodeCall(AlonqExecutor.onLeaderTrade, (address(rc), t, cursor, 4, cursor + 4)));
    }

    function test_aLostContinuationCanBeRequestedAgain_andReachesOnlyWhoItMissed() public {
        rc.setBatchSize(1); // 8 parallel batches of 1, then a continuation
        AlonqVault[] memory v = _vaults(10);
        _leaderBuys(address(nvda), 20 * ONE);
        assertEq(sys.callbacks(), 8);
        for (uint256 i; i < 8; i++) {
            ISystemContract.CallbackConfiguration_V_1_0 memory c = sys.callbackAt(i);
            vm.prank(PROXY);
            (bool ok,) = c.recipient.call{ gas: c.gasLimit }(Relay.inject(c.payload, address(rc)));
            assertTrue(ok);
        }
        // The last batch asked for followers 8-9 (BatchPending), and that request was lost: never forwarded.
        assertEq(_held(v[8]), 0);
        assertEq(_held(v[9]), 0);
        uint256 each = _held(v[0]);

        vm.prank(stranger);
        vm.expectRevert(AlonqExecutor.OnlyDeployer.selector);
        executor.requestBatch(1, leader, 8);

        vm.recordLogs();
        executor.requestBatch(1, leader, 8); // the operator, after the health view showed it pending
        _forwardLogs(address(executor));
        delivered = 8;
        _relayAll(); // the batch from 8, and its own continuation from 9
        assertEq(_held(v[8]), each);
        assertEq(_held(v[9]), each);

        vm.recordLogs();
        executor.requestBatch(1, leader, 0); // asking for an already-delivered batch again is harmless
        _forwardLogs(address(executor));
        _relayAll();
        for (uint256 i; i < 10; i++) {
            assertEq(_held(v[i]), each, "nobody copied twice");
        }
    }

    function test_recoveryRequests_repeated_concurrent_orLate_neverCopyAnyoneTwice() public {
        AlonqVault[] memory v = _vaults(10); // batches [0,4) [4,8) [8,10)
        _leaderBuys(address(nvda), 20 * ONE);
        assertEq(sys.callbacks(), 3);
        // The operator asks for the second batch twice while the original is still pending.
        vm.recordLogs();
        executor.requestBatch(1, leader, 4);
        executor.requestBatch(1, leader, 4);
        _forwardLogs(address(executor));
        assertEq(sys.callbacks(), 5);
        // Delivered newest first: the two re-requests, then the originals in reverse order.
        for (uint256 i = sys.callbacks(); i > 0; i--) {
            _deliver(i - 1);
        }
        delivered = sys.callbacks();
        _relayAll(); // and anything those asked for
        uint256 each = _held(v[0]);
        for (uint256 i; i < 10; i++) {
            assertEq(_held(v[i]), each, "every follower exactly once");
        }
    }

    function test_recoveryOfAnUnknownTrade_copiesNothing() public {
        AlonqVault[] memory v = _vaults(2);
        vm.recordLogs();
        executor.requestBatch(999, leader, 0); // a trade the reactive contract never saw
        _forwardLogs(address(executor));
        _relayAll();
        assertEq(_held(v[0]), 0);
        assertEq(_held(v[1]), 0);
    }

    function test_recoveryOfABatchThatCantExist_isRefused() public {
        _vaults(2);
        vm.expectRevert(AlonqExecutor.NoSuchBatch.selector);
        executor.requestBatch(1, leader, 2); // past the last follower
        vm.expectRevert(AlonqExecutor.NoSuchBatch.selector);
        executor.requestBatch(1, stranger, 0); // a leader nobody follows
        executor.requestBatch(1, leader, 1); // a real slot: fine
    }

    // ---------------------------------------------------------------------- failure and retry

    function test_aFailedCopyIsNotRecorded_andALaterDeliveryRetriesIt() public {
        AlonqVault[] memory v = _vaults(2);
        bytes memory code = address(v[0]).code;
        vm.etch(address(v[0]), address(new Failing()).code); // v0 fails this time
        _leaderBuys(address(nvda), 20 * ONE);
        Vm.Log[] memory first = _deliver(0);
        bytes32 key = executor.tradeKey(rc.trade(1));
        assertEq(_count(first, AlonqExecutor.CopyFailed.selector, address(v[0])), 1);
        assertFalse(executor.copied(key, address(v[0])), "a failure is never recorded as done");
        assertTrue(executor.copied(key, address(v[1])), "the other vault isn't affected");
        uint256 b = _held(v[1]);

        vm.etch(address(v[0]), code); // fixed
        Vm.Log[] memory retry = _deliver(0);
        assertGt(_held(v[0]), 0, "the retry copies");
        assertTrue(executor.copied(key, address(v[0])));
        assertEq(_count(retry, AlonqExecutor.CopyAlreadyProcessed.selector, address(v[1])), 1);
        assertEq(_held(v[1]), b, "the one that succeeded isn't copied again");
    }

    function test_aVaultsOwnSkipCountsAsDone() public {
        AlonqVault[] memory v = _vaults(1);
        adapter.setPoolPrice(address(nvda), NVDA_PRICE * 10_300 / 10_000); // the guard refuses the buy
        _leaderBuys(address(nvda), 20 * ONE);
        Vm.Log[] memory first = _deliver(0);
        bool skipped;
        for (uint256 i; i < first.length; i++) {
            if (first[i].emitter == address(v[0]) && first[i].topics[0] == AlonqVault.Skipped.selector) {
                skipped = true;
            }
        }
        assertTrue(skipped, "the vault's own decision: a Skipped");
        assertEq(_held(v[0]), 0);
        assertTrue(executor.copied(executor.tradeKey(rc.trade(1)), address(v[0])), "the vault decided: done");

        adapter.setPoolPrice(address(nvda), NVDA_PRICE);
        _deliver(0); // a duplicate after the price moved back doesn't buy late
        assertEq(_held(v[0]), 0);
    }

    function test_theRecordIsSetBeforeTheVaultIsCalled_andReentryIsRefused() public {
        AlonqVault[] memory v = _vaults(1);
        vm.etch(address(v[0]), address(new Snooper(executor)).code);
        _leaderBuys(address(nvda), 20 * ONE);
        _deliver(0);
        assertTrue(Snooper(payable(address(v[0]))).sawRecord(), "already recorded during the call");
        assertTrue(Snooper(payable(address(v[0]))).reentryRefused(), "only the callback proxy can deliver");
    }

    // ------------------------------------------------------------------------------- the cost

    /// The executor's own cost per vault from cold state: the record (a cold write) plus the call, measured with
    /// vaults that do nothing; and a duplicate, which only reads.
    function test_measure_copyRecordCost() public {
        AlonqVault[] memory v = _vaults(4);
        for (uint256 i; i < 4; i++) {
            vm.etch(address(v[i]), address(new Noop()).code);
        }
        _leaderBuys(address(nvda), 20 * ONE);
        ISystemContract.CallbackConfiguration_V_1_0 memory c = sys.callbackAt(0);
        vm.cool(address(executor));
        for (uint256 i; i < 4; i++) {
            vm.cool(address(v[i]));
        }
        vm.prank(PROXY);
        uint256 g = gasleft();
        (bool ok,) = c.recipient.call{ gas: c.gasLimit }(Relay.inject(c.payload, address(rc)));
        uint256 first = g - gasleft();
        assertTrue(ok);
        vm.cool(address(executor));
        for (uint256 i; i < 4; i++) {
            vm.cool(address(v[i]));
        }
        vm.prank(PROXY);
        g = gasleft();
        (ok,) = c.recipient.call{ gas: c.gasLimit }(Relay.inject(c.payload, address(rc)));
        uint256 dup = g - gasleft();
        assertTrue(ok);
        console.log("4 do-nothing vaults, first delivery (cold)", first);
        console.log("  the same callback again (duplicates only)", dup);
        console.log("  per vault, first delivery", first / 4);
        console.log("  per vault, the record's write over a duplicate's read", (first - dup) / 4);
        assertLt((first - dup) / 4, 30_000, "a cold write, well within the overhead budget");
    }
}
