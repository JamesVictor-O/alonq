// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IReactive } from "reactive-lib/interfaces/IReactive.sol";
import { ISystemContract } from "reactive-lib/interfaces/ISystemContract.sol";
import { AlonqReactive } from "../src/AlonqReactive.sol";
import { LeaderTrade } from "../src/libraries/AlonqTypes.sol";
import { MockSystem } from "./utils/MockSystem.sol";
import { Fixture } from "./utils/Fixture.sol";

contract AlonqReactiveTest is Fixture {
    uint256 constant IGNORE = 0xa65f96fc951c35ead38878e0f0b7a3c744a6f5ccc1476b313353ce31712313ad;

    function _decode(bytes memory payload)
        internal
        pure
        returns (LeaderTrade memory t, uint256 cursor, uint256 count, uint256 planned)
    {
        bytes memory args = new bytes(payload.length - 4);
        for (uint256 i; i < args.length; i++) {
            args[i] = payload[i + 4];
        }
        (, t, cursor, count, planned) = abi.decode(args, (address, LeaderTrade, uint256, uint256, uint256));
    }

    // ---------------------------------------------------------------------------- subscriptions

    function test_constructorSubscribesToTheExecutorAndCronOnly() public view {
        assertEq(sys.subscriptions(), 7, "executor x4 + cron + the fixture's two Stock Token pools");
        assertEq(rc.batchSize(), 4, "the verified copy callback size");
        assertEq(rc.MAX_BATCH(), 4, "and the most setBatchSize allows");
    }

    function test_firstFollowerSubscribesExactlyTwoAnyContractTransferFilters() public {
        _vaults(1);
        assertEq(sys.subscriptions(), 9);
        MockSystem.Sub memory sent = sys.subAt(7);
        MockSystem.Sub memory received = sys.subAt(8);
        uint256 l = uint256(uint160(leader));
        assertEq(sent.emitter, address(0), "any contract");
        assertEq(sent.topic0, TRANSFER);
        assertEq(sent.topic1, l, "leader as sender");
        assertEq(sent.topic2, IGNORE);
        assertEq(received.emitter, address(0));
        assertEq(received.topic1, IGNORE);
        assertEq(received.topic2, l, "leader as receiver");
        assertEq(received.chainId, ORIGIN);
    }

    function test_moreFollowersDontSubscribeAgain_lastOneLeavingUnsubscribes() public {
        _vaults(3);
        assertEq(sys.subscriptions(), 9);
        // Everyone leaves: the third removal takes the count to zero.
        for (uint256 i; i < 3; i++) {
            (address owner,) = makeAddrAndKey(string.concat("follower", vm.toString(i)));
            address v = factory.vaultsOf(owner)[0];
            vm.recordLogs();
            vm.prank(owner);
            (bool ok,) = v.call(abi.encodeWithSignature("unfollow()"));
            assertTrue(ok);
            _forwardLogs(address(executor));
        }
        assertEq(sys.unsubscriptions(), 2);
        MockSystem.Sub memory last = sys.subAt(sys.subCount() - 1);
        assertFalse(last.on);
        assertEq(last.topic2, uint256(uint160(leader)), "mirrors the subscription");
    }

    // ---------------------------------------------------------------------------- classification

    function test_classifiesCandidatesByDirection_theSwapDecides() public {
        _vaults(1);
        (uint8 k,,) = rc.classify(address(nvda), poolManager, leader);
        assertEq(k, 1, "into the leader: a buy if the transaction swapped it");
        (k,,) = rc.classify(address(nvda), makeAddr("some router"), leader);
        assertEq(k, 1, "whatever delivered it");
        (k,,) = rc.classify(address(nvda), leader, universalRouter);
        assertEq(k, 2, "out of the leader: a sell if the transaction swapped it");
        (uint8 kind, address who, address counterparty) = rc.classify(address(nvda), stranger, leader);
        assertEq(kind, 1);
        assertEq(who, leader);
        assertEq(counterparty, stranger);
        (k,,) = rc.classify(address(nvda), address(0), leader);
        assertEq(k, 3, "a mint is never a trade");
        (k,,) = rc.classify(address(nvda), leader, address(0));
        assertEq(k, 3, "nor a burn");
        (k,,) = rc.classify(address(weth), poolManager, leader);
        assertEq(k, 0, "not an allowlisted Stock Token");
        (k,,) = rc.classify(address(nvda), poolManager, stranger);
        assertEq(k, 0, "not a followed leader");
    }

    function test_aRouterBuyRequestsACallbackWithOriginTxLogAndBlock() public {
        _vaults(3);
        _leaderBuys(address(nvda), 5e18, universalRouter);
        assertEq(sys.callbacks(), 1);
        ISystemContract.CallbackConfiguration_V_1_0 memory c = sys.lastCallback();
        assertEq(c.recipient, address(executor));
        assertEq(c.gasLimit, rc.callbackGas(3), "sized for the three vaults it reaches");
        (LeaderTrade memory t, uint256 cursor, uint256 count, uint256 planned) = _decode(c.payload);
        assertEq(t.leader, leader);
        assertEq(t.token, address(nvda));
        assertTrue(t.isBuy);
        assertEq(t.amount, 5e18);
        assertEq(t.originTx, currentTx);
        assertEq(t.originLogIndex, originLogs, "the leader's transfer");
        assertEq(t.originBlock, block.number);
        assertEq(t.tradeId, 1);
        assertEq(cursor, 0);
        assertEq(count, 4);
        assertEq(planned, 4);
    }

    function test_aSellWithItsSwapIsASell() public {
        _vaults(1);
        nvda.mint(leader, 2e18);
        _leaderSells(address(nvda), 2e18);
        (LeaderTrade memory t,,,) = _decode(sys.lastCallback().payload);
        assertFalse(t.isBuy);
        assertEq(t.amount, 2e18);
    }

    function test_aPlainTransferIsLoggedNotCopied() public {
        _vaults(1);
        _newTx();
        _react(_transferLog(address(nvda), stranger, leader, 1e18)); // a gift: no swap in its transaction
        bytes32 gift = currentTx;
        assertEq(sys.callbacks(), 0);
        // Its transaction ends without a swap: the next event for the token, in another transaction, settles it.
        _newTx();
        nvda.mint(leader, 1e18);
        vm.expectEmit(address(rc));
        emit AlonqReactive.TransferIgnored(leader, address(nvda), stranger, 1e18, true, gift);
        _react(_swapLog(address(nvda), 1e18));
        _react(_transferLog(address(nvda), poolManager, leader, 1e18));
        assertEq(sys.callbacks(), 1, "only the real trade");
        assertEq(rc.tradeId(), 1);
    }

    function test_aWethPaymentIsIgnored_onlyTheStockTokenLegCounts() public {
        _vaults(1);
        _newTx();
        // Paying with WETH: WETH leaves the leader (not an allowlisted token), NVDA arrives with its swap.
        _react(_transferLog(address(weth), leader, poolManager, 1e18));
        assertEq(sys.callbacks(), 0, "the payment leg isn't a trade");
        _react(_swapLog(address(nvda), 2e18));
        _react(_transferLog(address(nvda), poolManager, leader, 2e18));
        assertEq(sys.callbacks(), 1);
    }

    function test_noFollowersMeansNothingHappens() public {
        _leaderBuys(address(nvda), 1e18);
        assertEq(sys.callbacks(), 0);
    }

    // ---------------------------------------------------------------------------- fan-out

    function test_twentyFiveFollowersFanOutToSevenParallelCallbacksSizedPerBatch() public {
        _vaults(25);
        _leaderBuys(address(nvda), 1e18);
        assertEq(sys.callbacks(), 7);
        for (uint256 b; b < 7; b++) {
            ISystemContract.CallbackConfiguration_V_1_0 memory c = sys.callbackAt(b);
            (, uint256 cursor, uint256 count, uint256 planned) = _decode(c.payload);
            assertEq(cursor, b * 4, "no overlap: each batch starts where the last ends");
            assertEq(count, 4);
            assertEq(planned, 28);
            assertEq(c.gasLimit, rc.callbackGas(b < 6 ? 4 : 1), "sized for the vaults it reaches");
        }
    }

    function test_fanOutIsCappedAndBatchPendingContinues() public {
        IReactive.LogRecord memory l;
        l.chainId = ORIGIN;
        l.contractAddress = address(executor);
        l.topic0 = uint256(keccak256("FollowerCountChanged(address,uint256)"));
        l.topic1 = uint256(uint160(leader));
        l.data = abi.encode(uint256(200));
        _react(l);
        _leaderBuys(address(nvda), 1e18);
        assertEq(sys.callbacks(), rc.MAX_FANOUT());

        l.topic0 = uint256(keccak256("BatchPending(uint256,address,uint256)"));
        l.topic1 = 1;
        l.topic2 = uint256(uint160(leader));
        l.data = abi.encode(uint256(32)); // 8 parallel batches of 4 cover followers 0-31
        _react(l);
        (LeaderTrade memory t, uint256 cursor,, uint256 planned) = _decode(sys.lastCallback().payload);
        assertEq(t.amount, 1e18);
        assertEq(t.originTx, currentTx);
        assertEq(cursor, 32);
        assertEq(planned, 36);
    }

    function test_callbackGasNeverBelowReactivesMinimum() public view {
        assertGe(rc.callbackGas(0), 100_000);
        assertEq(rc.callbackGas(10), rc.CALLBACK_OVERHEAD() + 10 * rc.VAULT_GAS());
    }

    function test_cronTickStartsAStopLossSweep() public {
        _cronTick();
        assertEq(sys.callbacks(), 1);
        assertEq(bytes4(sys.lastCallback().payload), bytes4(keccak256("onCronSweep(address,uint256)")));
    }

    // ---------------------------------------------------------------------------- config and funding

    function test_ownerManagesTokensVenuesAndBatchSize_withEvents() public {
        address aapl = makeAddr("AAPL");
        vm.expectEmit(address(rc));
        emit AlonqReactive.TokenSet(aapl, true);
        rc.setToken(aapl, true);
        vm.expectEmit(address(rc));
        emit AlonqReactive.VenueSet(stranger, true);
        rc.setVenue(stranger, true);
        rc.setVenue(stranger, false);
        rc.setBatchSize(2);
        assertEq(rc.batchSize(), 2);
        vm.expectRevert(AlonqReactive.InvalidBatch.selector);
        rc.setBatchSize(0);
        assertEq(rc.tokens().length, 3);

        vm.startPrank(stranger);
        vm.expectRevert(AlonqReactive.NotOwner.selector);
        rc.setToken(aapl, false);
        vm.expectRevert(AlonqReactive.NotOwner.selector);
        rc.setVenue(stranger, true);
        vm.expectRevert(AlonqReactive.NotOwner.selector);
        rc.setBatchSize(3);
        vm.stopPrank();
    }

    function test_fundingShowsBalanceAndDebt() public {
        vm.deal(address(rc), 2 ether);
        sys.setDebt(address(rc), 0.1 ether);
        (uint256 balance, uint256 debt) = rc.funding();
        assertEq(balance, 2 ether);
        assertEq(debt, 0.1 ether);
    }

    function test_onlySystemCanReact() public {
        vm.expectRevert();
        rc.react(_transferLog(address(nvda), poolManager, leader, 1e18));
    }
}
