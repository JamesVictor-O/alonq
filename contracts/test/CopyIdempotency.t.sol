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
        nvda.mint(leader, 20 * ONE);
        IReactive.LogRecord memory l = _transferLog(address(nvda), poolManager, leader, 20 * ONE);
        _react(l);
        _react(l); // Reactive delivers the same origin log again: a new tradeId, the same trade
        assertEq(sys.callbacks(), 2);
        _relayAll();
        LeaderTrade memory t1 = rc.trade(1);
        LeaderTrade memory t2 = rc.trade(2);
        assertTrue(t1.tradeId != t2.tradeId);
        assertEq(executor.tradeKey(t1), executor.tradeKey(t2), "keyed by the origin log, not the tradeId");
        uint256 one = _held(v[0]);

        AlonqVault[] memory fresh = _vaults(1); // the same trade, copied just once
        assertEq(_held(fresh[0]), 0);
        assertGt(one, 0);
        assertTrue(executor.copied(executor.tradeKey(t1), address(v[0])));
    }

    function test_differentTradesInOneTransactionAreBothCopied() public {
        AlonqVault[] memory v = _vaults(1);
        _leaderBuys(address(nvda), 20 * ONE);
        _leaderBuys(address(nvda), 20 * ONE); // same transaction hash, next log index
        _relayAll();
        LeaderTrade memory t1 = rc.trade(1);
        LeaderTrade memory t2 = rc.trade(2);
        assertEq(t1.originTx, t2.originTx);
        assertTrue(executor.tradeKey(t1) != executor.tradeKey(t2));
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

    function test_aFollowerMovedByAnUnfollow_isNotCopiedTwice() public {
        AlonqVault[] memory v = _vaults(6); // [v0 v1 v2 v3 | v4 v5]
        _leaderBuys(address(nvda), 20 * ONE);
        _deliver(1); // v4 and v5 copy
        uint256 each = _held(v[5]);
        assertGt(each, 0);

        vm.recordLogs();
        vm.prank(makeAddr("follower1"));
        v[1].unfollow(); // swap-and-pop: v5 moves into index 1, inside the first batch's range
        _forwardLogs(address(executor));
        assertEq(executor.followersOf(leader, 1, 2)[0], address(v[5]));

        Vm.Log[] memory logs = _deliver(0); // covers [v0 v5 v2 v3]
        assertEq(_count(logs, AlonqExecutor.CopyAlreadyProcessed.selector, address(v[5])), 1);
        assertEq(_held(v[5]), each, "v5 not copied twice");
        assertEq(_held(v[0]), each);
        assertEq(_held(v[1]), 0, "the follower who left");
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
