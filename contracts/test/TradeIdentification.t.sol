// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { console } from "forge-std/Test.sol";
import { IReactive } from "reactive-lib/interfaces/IReactive.sol";
import { AlonqReactive } from "../src/AlonqReactive.sol";
import { LeaderTrade } from "../src/libraries/AlonqTypes.sol";
import { Fixture } from "./utils/Fixture.sol";
import { LightSystem } from "./Gas.t.sol";

/// @notice Which Stock Token transfers are trades. A followed leader's transfer is a trade only when the same origin
/// transaction swapped that token in a registered Uniswap v4 pool in the same direction; the trade is sized at most
/// at what the pool swapped. Everything else (gifts, wallet moves, liquidity, unregistered pools) is never copied.
contract TradeIdentificationTest is Fixture {
    uint256 internal constant ONE = 1e18;
    address internal router = makeAddr("third-party router");

    function setUp() public override {
        super.setUp();
        _vaults(1); // the leader has a follower: subscribed
    }

    function _only(LeaderTrade memory t, bool isBuy, uint256 amount) internal view {
        assertEq(t.leader, leader, "leader");
        assertEq(t.token, address(nvda), "token");
        assertEq(t.isBuy, isBuy, "direction");
        assertEq(t.amount, amount, "amount");
        assertEq(t.originTx, currentTx, "the origin transaction");
    }

    // ---------------------------------------------------------------------------- real trades

    function test_aBuy_swapThenTransfer() public {
        _newTx();
        _react(_swapLog(address(nvda), int256(3 * ONE)));
        _react(_transferLog(address(nvda), poolManager, leader, 3 * ONE));
        assertEq(rc.tradeId(), 1);
        _only(rc.trade(1), true, 3 * ONE);
    }

    function test_aSell_transferThenSwap() public {
        nvda.mint(leader, 4 * ONE);
        _leaderSells(address(nvda), 4 * ONE); // transfer first, then the swap confirms it
        assertEq(rc.tradeId(), 1);
        _only(rc.trade(1), false, 4 * ONE);
    }

    function test_aSell_swapThenTransfer() public {
        _newTx();
        _react(_swapLog(address(nvda), -int256(2 * ONE)));
        _react(_transferLog(address(nvda), leader, poolManager, 2 * ONE));
        _only(rc.trade(1), false, 2 * ONE);
    }

    function test_aThirdPartyRouterDeliveringTheTokens_isTheLeadersBuy_netOfItsFee() public {
        _newTx();
        _react(_swapLog(address(nvda), int256(10 * ONE)));
        _react(_transferLog(address(nvda), poolManager, router, 10 * ONE)); // not about the leader
        _react(_transferLog(address(nvda), router, leader, 9.9e18)); // the leader gets it, less a fee
        _react(_transferLog(address(nvda), router, makeAddr("fee recipient"), 0.1e18));
        assertEq(rc.tradeId(), 1);
        _only(rc.trade(1), true, 9.9e18);
    }

    function test_aRefundingRouter_theSellIsWhatThePoolSwapped() public {
        nvda.mint(leader, 10 * ONE);
        _newTx();
        _react(_transferLog(address(nvda), leader, router, 10 * ONE)); // the router takes the maximum
        _react(_swapLog(address(nvda), -int256(6 * ONE))); // the pool takes 6
        _react(_transferLog(address(nvda), router, leader, 4 * ONE)); // the rest comes back
        assertEq(rc.tradeId(), 1, "the refund isn't a buy");
        _only(rc.trade(1), false, 6 * ONE);
    }

    // ---------------------------------------------------------------------------- not trades

    function test_aWalletTransferIn_isNotATrade() public {
        _newTx();
        _react(_transferLog(address(nvda), stranger, leader, ONE));
        _newTx();
        _react(_transferLog(address(nvda), leader, makeAddr("cold wallet"), ONE)); // and out, later
        assertEq(rc.tradeId(), 0);
        assertEq(sys.callbacks(), 0);
    }

    function test_aLiquidityDeposit_isNotASell() public {
        // Adding liquidity moves the leader's tokens into the PoolManager, with no Swap.
        nvda.mint(leader, 5 * ONE);
        _newTx();
        _react(_transferLog(address(nvda), leader, poolManager, 5 * ONE));
        _newTx(); // later activity settles it
        _react(_swapLog(address(nvda), int256(ONE)));
        assertEq(rc.tradeId(), 0);
    }

    function test_aLiquidityWithdrawal_isNotABuy() public {
        _newTx();
        _react(_transferLog(address(nvda), poolManager, leader, 5 * ONE));
        assertEq(rc.tradeId(), 0);
    }

    function test_aSwapTheOtherWay_doesNotProveTheTransfer() public {
        // Tokens arrive in a transaction that only sold the token: not the leader's buy.
        _newTx();
        _react(_swapLog(address(nvda), -int256(3 * ONE)));
        _react(_transferLog(address(nvda), router, leader, 3 * ONE));
        assertEq(rc.tradeId(), 0);
    }

    function test_anotherTokensSwap_doesNotProveTheTransfer() public {
        _newTx();
        _react(_swapLog(address(tsla), int256(3 * ONE)));
        _react(_transferLog(address(nvda), router, leader, 3 * ONE));
        assertEq(rc.tradeId(), 0);
    }

    function test_aSwapInAnotherTransaction_doesNotProveTheTransfer() public {
        _newTx();
        _react(_swapLog(address(nvda), int256(3 * ONE)));
        _newTx();
        _react(_transferLog(address(nvda), router, leader, 3 * ONE));
        assertEq(rc.tradeId(), 0);
    }

    function test_anUnregisteredPool_isNotARoute() public {
        // A v3 pool, a fork of the PoolManager, an unknown pool id: never counted.
        _newTx();
        IReactive.LogRecord memory l = _swapLog(address(nvda), int256(3 * ONE));
        l.topic1 = uint256(keccak256("some other pool"));
        _react(l);
        l = _swapLog(address(nvda), int256(3 * ONE));
        l.contractAddress = makeAddr("another PoolManager");
        _react(l);
        _react(_transferLog(address(nvda), poolManager, leader, 3 * ONE));
        assertEq(rc.tradeId(), 0);
    }

    function test_mintsAndBurnsAreNeverTrades() public {
        _newTx();
        _react(_swapLog(address(nvda), int256(3 * ONE)));
        _react(_transferLog(address(nvda), address(0), leader, 3 * ONE));
        assertEq(rc.tradeId(), 0);
    }

    // ------------------------------------------------------------- one trade, however reported

    function test_aSplitDelivery_addsUpToWhatWasSwapped() public {
        _newTx();
        _react(_swapLog(address(nvda), int256(4 * ONE)));
        _react(_transferLog(address(nvda), router, leader, 3 * ONE));
        _react(_transferLog(address(nvda), router, leader, ONE));
        assertEq(rc.tradeId(), 2, "each piece is copied");
        assertEq(rc.trade(1).amount + rc.trade(2).amount, 4 * ONE, "together, what the leader got");
        assertEq(rc.positionOf(leader, address(nvda)), 4 * ONE);
    }

    function test_aSplitDelivery_neverExceedsWhatWasSwapped() public {
        _newTx();
        _react(_swapLog(address(nvda), int256(4 * ONE)));
        _react(_transferLog(address(nvda), router, leader, 3 * ONE));
        _react(_transferLog(address(nvda), router, leader, 3 * ONE)); // more arrives than the pool paid out
        _react(_transferLog(address(nvda), router, leader, ONE));
        assertEq(rc.tradeId(), 2, "the third piece has nothing left to copy");
        assertEq(rc.trade(1).amount + rc.trade(2).amount, 4 * ONE, "capped at the swap");
    }

    /// Regression (pre-commit review): the swapped amount caps all leaders in a transaction together, not each one.
    function test_twoLeadersInOneTransaction_togetherNeverExceedWhatWasSwapped() public {
        address second = makeAddr("second leader");
        IReactive.LogRecord memory f;
        f.chainId = ORIGIN;
        f.contractAddress = address(executor);
        f.topic0 = uint256(keccak256("FollowerCountChanged(address,uint256)"));
        f.topic1 = uint256(uint160(second));
        f.data = abi.encode(uint256(1));
        _react(f);
        _newTx();
        _react(_swapLog(address(nvda), int256(4 * ONE))); // the pool paid out 4
        _react(_transferLog(address(nvda), router, leader, 3 * ONE));
        _react(_transferLog(address(nvda), router, second, 3 * ONE)); // 6 arrive in all: 2 didn't come from the pool
        uint256 total;
        for (uint256 id = 1; id <= rc.tradeId(); id++) {
            total += rc.trade(id).amount;
        }
        assertEq(total, 4 * ONE, "never more than the pool swapped, across leaders");
    }

    function test_twoLeadersSellingOneTokenInOneTransaction_areBothCopied() public {
        address second = makeAddr("second leader");
        IReactive.LogRecord memory f;
        f.chainId = ORIGIN;
        f.contractAddress = address(executor);
        f.topic0 = uint256(keccak256("FollowerCountChanged(address,uint256)"));
        f.topic1 = uint256(uint160(second));
        f.data = abi.encode(uint256(1));
        _react(f); // the second leader is followed too
        nvda.mint(leader, 2 * ONE);
        nvda.mint(second, 3 * ONE);
        _newTx();
        _react(_transferLog(address(nvda), leader, router, 2 * ONE)); // both settle before the swap
        _react(_transferLog(address(nvda), second, router, 3 * ONE));
        _react(_swapLog(address(nvda), -int256(5 * ONE)));
        assertEq(rc.tradeId(), 2, "neither overwrote the other");
        assertEq(rc.trade(1).leader, leader);
        assertEq(rc.trade(1).amount, 2 * ONE);
        assertEq(rc.trade(2).leader, second);
        assertEq(rc.trade(2).amount, 3 * ONE);
    }

    function test_aDuplicateTransferLog_isAppliedOnce() public {
        _newTx();
        _react(_swapLog(address(nvda), int256(3 * ONE)));
        IReactive.LogRecord memory l = _transferLog(address(nvda), poolManager, leader, 3 * ONE);
        _react(l);
        _react(l);
        assertEq(rc.tradeId(), 1);
        assertEq(rc.positionOf(leader, address(nvda)), 3 * ONE);
    }

    function test_aDuplicateSwapLog_neverInflatesTheTrade() public {
        _newTx();
        IReactive.LogRecord memory s = _swapLog(address(nvda), int256(3 * ONE));
        _react(s);
        _react(s);
        _react(_transferLog(address(nvda), poolManager, leader, 3 * ONE));
        _only(rc.trade(1), true, 3 * ONE); // capped by what the leader received
    }

    function test_theTradeKeyIsTheLeadersTransfer_soItIsStable() public {
        _newTx();
        _react(_swapLog(address(nvda), int256(3 * ONE)));
        IReactive.LogRecord memory l = _transferLog(address(nvda), poolManager, leader, 3 * ONE);
        _react(l);
        LeaderTrade memory t = rc.trade(1);
        assertEq(t.originLogIndex, l.logIndex);
        assertEq(executor.tradeKey(t), keccak256(abi.encode(bytes32(l.txHash), l.logIndex)));
    }

    // ------------------------------------------------------------------------------ registration

    function test_onlyTheOwnerRegistersPools_onlyForVenuesAndListedTokens() public {
        bytes32[] memory ids = new bytes32[](1);
        address[] memory toks = new address[](1);
        bool[] memory is0 = new bool[](1);
        (ids[0], toks[0]) = (keccak256("pool"), address(nvda));
        vm.prank(stranger);
        vm.expectRevert(AlonqReactive.NotOwner.selector);
        rc.setPools(poolManager, ids, toks, is0);
        vm.expectRevert(AlonqReactive.InvalidPool.selector);
        rc.setPools(stranger, ids, toks, is0); // not a venue
        toks[0] = address(weth);
        vm.expectRevert(AlonqReactive.InvalidPool.selector);
        rc.setPools(poolManager, ids, toks, is0); // not a Stock Token
    }

    function test_aPoolWhereTheTokenIsCurrency0() public {
        bytes32[] memory ids = new bytes32[](1);
        address[] memory toks = new address[](1);
        bool[] memory is0 = new bool[](1);
        (ids[0], toks[0], is0[0]) = (keccak256("token is currency0"), address(nvda), true);
        rc.setPools(poolManager, ids, toks, is0);
        _newTx();
        IReactive.LogRecord memory l = _swapLog(address(nvda), 0);
        l.topic1 = uint256(ids[0]);
        l.data =
            abi.encode(int128(int256(2 * ONE)), int128(-1e6), uint160(1), uint128(1), int24(0), uint24(100));
        _react(l);
        _react(_transferLog(address(nvda), poolManager, leader, 2 * ONE));
        _only(rc.trade(1), true, 2 * ONE);
    }

    // ---------------------------------------------------------------------------------- the cost

    /// react() gas on Reactive Network (its cap is 900k): every registered pool's swap now reaches it, so the
    /// common case (somebody else's swap) must be cheap; a leader's buy with a full fan-out must fit the cap.
    function test_measure_reactGas() public {
        _vaults(31); // 32 followers: the largest single react() fan-out (8 callbacks of 4)
        _newTx();
        IReactive.LogRecord memory s = _swapLog(address(nvda), int256(3 * ONE));
        vm.cool(address(rc));
        vm.prank(SYSTEM);
        uint256 g = gasleft();
        rc.react(s);
        uint256 swapGas = g - gasleft();
        IReactive.LogRecord memory t = _transferLog(address(nvda), poolManager, leader, 3 * ONE);
        vm.etch(SYSTEM, type(LightSystem).runtimeCode); // count react() itself, not the mock's bookkeeping
        vm.cool(address(rc));
        vm.prank(SYSTEM);
        g = gasleft();
        rc.react(t);
        uint256 buyGas = g - gasleft();
        assertEq(rc.tradeId(), 1);
        console.log("react(): a pool swap, cold (every swap in a registered pool)", swapGas);
        console.log("react(): the leader's buy with 32 followers, 8 callbacks (system cost excluded)", buyGas);
        assertLt(swapGas, 80_000);
        assertLt(buyGas, 900_000, "within Reactive's react() cap");
    }
}
