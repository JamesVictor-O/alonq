// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IReactive } from "reactive-lib/interfaces/IReactive.sol";
import { ISystemContract } from "reactive-lib/interfaces/ISystemContract.sol";
import { AlonqReactive } from "../src/AlonqReactive.sol";
import { Fixture } from "./utils/Fixture.sol";

contract AlonqReactiveTest is Fixture {
    function _decodeTrade(bytes memory payload)
        internal
        pure
        returns (
            address leader_,
            address token,
            bool isBuy,
            uint256 amount,
            uint256 id,
            uint256 cursor,
            uint256 planned
        )
    {
        bytes memory args = new bytes(payload.length - 4);
        for (uint256 i; i < args.length; i++) {
            args[i] = payload[i + 4];
        }
        (, leader_, token, isBuy, amount, id, cursor, planned) =
            abi.decode(args, (address, address, address, bool, uint256, uint256, uint256, uint256));
    }

    // ---------------------------------------------------------------------------- subscriptions

    function test_constructorSubscribesToExecutorRegistryAndCron() public view {
        // executor ×3 + leader registry ×2 + cron ×1, then the leader listed in setUp: 2 tokens × 2 sides.
        assertEq(sys.subscriptions(), 6 + 4);
        assertTrue(rc.isLeader(leader));
        assertEq(rc.leaders().length, 1);
    }

    function test_leaderListedTwiceSubscribesOnce() public {
        vm.recordLogs();
        vm.prank(leader);
        leaders.list("Ada", "@ada", 0);
        _forwardLogs(address(leaders));
        assertEq(sys.subscriptions(), 10);
    }

    function test_delistingUnsubscribesEveryTokenAndSide() public {
        vm.recordLogs();
        vm.prank(leader);
        leaders.delist();
        _forwardLogs(address(leaders));
        assertFalse(rc.isLeader(leader));
        assertEq(sys.unsubscriptions(), 4);
        assertEq(rc.leaders().length, 0);
    }

    function test_addTokenSubscribesForEveryLeader() public {
        rc.addToken(makeAddr("AAPL"));
        assertEq(sys.subscriptions(), 12);
    }

    // ---------------------------------------------------------------------------- trade detection

    function test_noFollowersMeansNoCallback() public {
        _react(_transferLog(address(nvda), address(swap), leader, 1e18));
        assertEq(sys.callbacks(), 0, "nobody to copy for");
        assertEq(rc.tradeId(), 0);
    }

    function test_buyFromVenueRequestsOneCallbackForUpToEightFollowers() public {
        _vaults(3);
        _react(_transferLog(address(nvda), address(swap), leader, 5e18));
        assertEq(sys.callbacks(), 1);
        ISystemContract.CallbackConfiguration_V_1_0 memory c = sys.lastCallback();
        assertEq(c.chainId, ORIGIN);
        assertEq(c.recipient, address(executor));
        assertEq(c.gasLimit, rc.TRADE_CALLBACK_GAS());
        (address l, address t, bool isBuy, uint256 amount, uint256 id, uint256 cursor, uint256 planned) =
            _decodeTrade(c.payload);
        assertEq(l, leader);
        assertEq(t, address(nvda));
        assertTrue(isBuy);
        assertEq(amount, 5e18);
        assertEq(id, 1);
        assertEq(cursor, 0);
        assertEq(planned, 8);
    }

    function test_sellToVenueIsASell() public {
        _vaults(1);
        _react(_transferLog(address(nvda), leader, address(swap), 2e18));
        (,, bool isBuy,,,,) = _decodeTrade(sys.lastPayload());
        assertFalse(isBuy);
    }

    function test_giftsAndWalletMovesAreIgnored() public {
        _vaults(1);
        _react(_transferLog(address(nvda), gifter, leader, 1e18)); // gift in
        _react(_transferLog(address(nvda), leader, gifter, 1e18)); // move out
        assertEq(sys.callbacks(), 0);
    }

    function test_cooldownDropsRapidTrades() public {
        _vaults(1);
        _react(_transferLog(address(nvda), address(swap), leader, 1e18));
        _react(_transferLog(address(nvda), leader, address(swap), 1e18));
        assertEq(sys.callbacks(), 1);
        vm.warp(block.timestamp + rc.COOLDOWN());
        _react(_transferLog(address(nvda), leader, address(swap), 1e18));
        assertEq(sys.callbacks(), 2);
    }

    // ---------------------------------------------------------------------------- parallel batches

    function test_twentyFollowersFanOutToThreeParallelCallbacks() public {
        _vaults(20);
        assertEq(rc.followerCount(leader), 20);
        _react(_transferLog(address(nvda), address(swap), leader, 1e18));
        assertEq(sys.callbacks(), 3, "ceil(20/8) callbacks from one react()");
        for (uint256 b; b < 3; b++) {
            (,,,,, uint256 cursor, uint256 planned) = _decodeTrade(sys.callbackAt(b).payload);
            assertEq(cursor, b * 8);
            assertEq(planned, 24);
        }
    }

    function test_fanOutIsCappedAndTheRestContinues() public {
        // Pretend 100 followers without creating them: the count arrives as the executor's event.
        IReactive.LogRecord memory l;
        l.chainId = ORIGIN;
        l.contractAddress = address(executor);
        l.topic0 = uint256(keccak256("FollowerCountChanged(address,uint256)"));
        l.topic1 = uint256(uint160(leader));
        l.data = abi.encode(uint256(100));
        _react(l);
        _react(_transferLog(address(nvda), address(swap), leader, 1e18));
        assertEq(sys.callbacks(), rc.MAX_FANOUT());
        (,,,,,, uint256 planned) = _decodeTrade(sys.lastPayload());
        assertEq(planned, 64);

        // The executor reports more to do; the reactive contract continues from the stored trade.
        l.topic0 = uint256(keccak256("BatchPending(uint256,address,uint256)"));
        l.topic1 = 1; // tradeId
        l.topic2 = uint256(uint160(leader));
        l.data = abi.encode(uint256(64));
        _react(l);
        (
            address who,
            address token,
            bool isBuy,
            uint256 amount,
            uint256 id,
            uint256 cursor,
            uint256 planned2
        ) = _decodeTrade(sys.lastPayload());
        assertEq(who, leader);
        assertEq(token, address(nvda));
        assertTrue(isBuy);
        assertEq(amount, 1e18);
        assertEq(id, 1);
        assertEq(cursor, 64);
        assertEq(planned2, 72);
    }

    // ---------------------------------------------------------------------------- cron and sweeps

    function test_cronTickStartsAStopLossSweep() public {
        _cronTick();
        assertEq(sys.callbacks(), 1);
        ISystemContract.CallbackConfiguration_V_1_0 memory c = sys.lastCallback();
        assertEq(c.gasLimit, rc.SWEEP_CALLBACK_GAS());
        assertEq(bytes4(c.payload), bytes4(keccak256("onCronSweep(address,uint256)")));
    }

    // ---------------------------------------------------------------------------- access

    function test_onlySystemCanReact() public {
        vm.expectRevert();
        rc.react(_transferLog(address(nvda), address(swap), leader, 1e18));
    }

    function test_ownerCanWithdrawSpareReact() public {
        vm.deal(address(rc), 2 ether);
        address payable to = payable(makeAddr("treasury"));
        rc.withdrawFees(to, 1.5 ether);
        assertEq(to.balance, 1.5 ether);
        vm.prank(makeAddr("stranger"));
        vm.expectRevert(AlonqReactive.NotOwner.selector);
        rc.withdrawFees(to, 0.1 ether);
    }

    function test_onlyOwnerManagesLeadersVenuesAndTokens() public {
        address stranger = makeAddr("stranger");
        vm.startPrank(stranger);
        vm.expectRevert(AlonqReactive.NotOwner.selector);
        rc.addLeader(stranger);
        vm.expectRevert(AlonqReactive.NotOwner.selector);
        rc.setVenue(stranger, true);
        vm.expectRevert(AlonqReactive.NotOwner.selector);
        rc.addToken(stranger);
        vm.stopPrank();
    }
}
