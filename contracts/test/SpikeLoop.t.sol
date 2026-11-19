// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Test, Vm } from "forge-std/Test.sol";
import { IReactive } from "reactive-lib/interfaces/IReactive.sol";
import { ISystemContract } from "reactive-lib/interfaces/ISystemContract.sol";
import { IPayable } from "reactive-lib/interfaces/IPayable.sol";
import { AbstractCallback } from "reactive-lib/base/AbstractCallback.sol";
import { AbstractPayer } from "reactive-lib/base/AbstractPayer.sol";
import { AlonqReactive } from "../src/AlonqReactive.sol";
import { MockERC20 } from "../src/dev/MockERC20.sol";
import { MockVenue } from "../src/dev/MockVenue.sol";
import { SpikeReceiver } from "../src/dev/SpikeReceiver.sol";
import { MockSystem, Relay } from "./utils/MockSystem.sol";

/// @notice The Phase 1 loop, end to end on one local chain: a leader buys from the venue, the Transfer
/// is fed to AlonqReactive exactly as Reactive would deliver it, and the callback it requests is relayed
/// to SpikeReceiver exactly as the callback proxy would. This pins the payload encoding and the
/// authentication before anything goes on a testnet.
contract SpikeLoopTest is Test {
    address constant SYSTEM = 0x8888888888888888888888888888888888888888;
    address constant PROXY = 0x476F44b11F5C942c58f4c8E3d0300E5710743585;
    uint256 constant ORIGIN = 84_532; // Base Sepolia
    uint256 constant TRANSFER = uint256(keccak256("Transfer(address,address,uint256)"));

    MockSystem sys;
    MockERC20 usdg;
    MockERC20 nvda;
    MockVenue venue;
    SpikeReceiver receiver;
    AlonqReactive rc;
    address leader = makeAddr("leader");

    function setUp() public {
        vm.etch(SYSTEM, type(MockSystem).runtimeCode);
        sys = MockSystem(payable(SYSTEM));

        usdg = new MockERC20("USD Global (mock)", "USDG", 6);
        nvda = new MockERC20("NVIDIA Stock Token (mock)", "NVDA", 18);
        venue = new MockVenue(usdg);
        venue.setPrice(address(nvda), 181.4e6);
        nvda.mint(address(venue), 1_000e18);
        usdg.mint(address(venue), 100_000e6);

        // Same ordering problem as on-chain: each side needs the other's address. Predict the reactive one.
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 1);
        receiver = new SpikeReceiver(IPayable(payable(PROXY)), predicted, venue, 10e6);
        address[] memory tokens = new address[](1);
        tokens[0] = address(nvda);
        address[] memory venues = new address[](1);
        venues[0] = address(venue);
        rc = new AlonqReactive(ORIGIN, address(receiver), address(0), tokens, venues, address(0), 0);
        assertEq(address(rc), predicted, "reactive address prediction");
        rc.addLeader(leader);

        // The receiver announces one follower (as the executor would), so callbacks start.
        IReactive.LogRecord memory count;
        count.chainId = ORIGIN;
        count.contractAddress = address(receiver);
        count.topic0 = uint256(keccak256("FollowerCountChanged(address,uint256)"));
        count.topic1 = uint256(uint160(leader));
        count.data = abi.encode(uint256(1));
        vm.prank(SYSTEM);
        rc.react(count);

        usdg.mint(address(receiver), 100e6);
        usdg.mint(leader, 1_000e6);
        vm.warp(1_000);
    }

    /// @dev The leader buys on the venue and we capture the resulting Transfer log as Reactive sees it.
    function _leaderBuys(uint256 usdgIn) internal returns (IReactive.LogRecord memory l) {
        vm.recordLogs();
        vm.startPrank(leader);
        usdg.approve(address(venue), usdgIn);
        venue.buy(address(nvda), usdgIn);
        vm.stopPrank();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].emitter == address(nvda) && uint256(logs[i].topics[0]) == TRANSFER) {
                l.chainId = ORIGIN;
                l.contractAddress = address(nvda);
                l.topic0 = uint256(logs[i].topics[0]);
                l.topic1 = uint256(logs[i].topics[1]);
                l.topic2 = uint256(logs[i].topics[2]);
                l.data = logs[i].data;
                return l;
            }
        }
        revert("no Transfer from the venue");
    }

    function _deliver() internal returns (bool ok, bytes memory ret) {
        ISystemContract.CallbackConfiguration_V_1_0 memory c = sys.lastCallback();
        vm.prank(PROXY);
        (ok, ret) = c.recipient.call{ gas: c.gasLimit }(Relay.inject(c.payload, address(rc)));
    }

    function test_leaderBuyIsCopiedEndToEnd() public {
        IReactive.LogRecord memory l = _leaderBuys(50e6);
        assertEq(address(uint160(l.topic1)), address(venue), "Transfer from the venue");
        assertEq(address(uint160(l.topic2)), leader, "Transfer to the leader");

        vm.prank(SYSTEM);
        rc.react(l);
        assertEq(sys.callbacks(), 1, "one callback requested");

        ISystemContract.CallbackConfiguration_V_1_0 memory c = sys.lastCallback();
        assertEq(c.chainId, ORIGIN, "callback goes to the origin chain");
        assertEq(c.recipient, address(receiver), "callback goes to the receiver");
        assertGe(c.gasLimit, 100_000, "at least Reactive's minimum callback gas");

        uint256 leaderAmount = abi.decode(l.data, (uint256));
        vm.expectEmit(address(receiver));
        emit SpikeReceiver.SpikeCopied(
            1, leader, address(nvda), true, leaderAmount, venue.quoteBuy(address(nvda), 10e6)
        );
        (bool ok,) = _deliver();
        assertTrue(ok, "callback succeeds");
        assertEq(usdg.balanceOf(address(receiver)), 90e6, "spent the fixed copy amount");
        assertEq(nvda.balanceOf(address(receiver)), venue.quoteBuy(address(nvda), 10e6), "received NVDA");
    }

    function test_callbackFromAnotherReactiveContractIsRejected() public {
        IReactive.LogRecord memory l = _leaderBuys(50e6);
        vm.prank(SYSTEM);
        rc.react(l);
        ISystemContract.CallbackConfiguration_V_1_0 memory c = sys.lastCallback();
        address impostor = makeAddr("impostor");
        vm.prank(PROXY);
        vm.expectRevert(
            abi.encodeWithSelector(AbstractCallback.CallbackNotAuthorized.selector, impostor, address(rc))
        );
        (bool ok,) = c.recipient.call(Relay.inject(c.payload, impostor));
        ok;
    }

    function test_callbackNotFromTheProxyIsRejected() public {
        IReactive.LogRecord memory l = _leaderBuys(50e6);
        vm.prank(SYSTEM);
        rc.react(l);
        bytes memory payload = Relay.inject(sys.lastPayload(), address(rc));
        address stranger = makeAddr("stranger");
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, stranger, PROXY));
        (bool ok,) = address(receiver).call(payload);
        ok;
    }

    function test_proxyCanCollectCallbackFees() public {
        vm.deal(address(receiver), 1 ether);
        vm.prank(PROXY);
        receiver.pay(0.01 ether);
        assertEq(PROXY.balance, 0.01 ether);
    }
}
