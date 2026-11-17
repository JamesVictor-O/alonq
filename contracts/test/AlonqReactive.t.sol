// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Test } from "forge-std/Test.sol";
import { IReactive } from "reactive-lib/interfaces/IReactive.sol";
import { ISystemContract } from "reactive-lib/interfaces/ISystemContract.sol";
import { AlonqReactive } from "../src/AlonqReactive.sol";

/// @dev Stands in for Reactive's system contract at 0x8888… and records what it was asked to do.
contract MockSystem {
    uint256 public subscriptions;
    uint256 public callbacks;
    bytes public lastPayload;

    function subscribe(uint256, address, uint256, uint256, uint256, uint256) external {
        subscriptions++;
    }

    function requestCallbackV_1_0(ISystemContract.CallbackConfiguration_V_1_0 memory c) external {
        callbacks++;
        lastPayload = c.payload;
    }
}

contract AlonqReactiveTest is Test {
    address constant SYSTEM = 0x8888888888888888888888888888888888888888;
    uint256 constant TRANSFER = uint256(keccak256("Transfer(address,address,uint256)"));

    AlonqReactive rc;
    MockSystem sys;
    address leader = makeAddr("leader");
    address pool = makeAddr("pool");
    address nvda = makeAddr("NVDA");
    address executor = makeAddr("executor");

    function setUp() public {
        vm.etch(SYSTEM, type(MockSystem).runtimeCode);
        sys = MockSystem(SYSTEM);
        address[] memory tokens = new address[](1);
        tokens[0] = nvda;
        address[] memory venues = new address[](1);
        venues[0] = pool;
        rc = new AlonqReactive(4663, executor, tokens, venues);
        rc.addLeader(leader);
        vm.warp(1_000);
    }

    function _log(address from, address to, uint256 amount) internal view returns (IReactive.LogRecord memory l) {
        l.chainId = 4663;
        l.contractAddress = nvda;
        l.topic0 = TRANSFER;
        l.topic1 = uint256(uint160(from));
        l.topic2 = uint256(uint160(to));
        l.data = abi.encode(amount);
    }

    function test_subscribesPerTokenAndDirection() public view {
        // 1 batch subscription + 2 per token for the leader
        assertEq(sys.subscriptions(), 3);
    }

    function test_buyFromVenueTriggersCallback() public {
        vm.prank(SYSTEM);
        rc.react(_log(pool, leader, 5e18));
        assertEq(sys.callbacks(), 1);
        assertEq(rc.tradeId(), 1);
    }

    function test_giftIsIgnored() public {
        vm.prank(SYSTEM);
        rc.react(_log(makeAddr("friend"), leader, 5e18));
        assertEq(sys.callbacks(), 0);
    }

    function test_cooldownSkipsRapidTrades() public {
        vm.startPrank(SYSTEM);
        rc.react(_log(pool, leader, 1e18));
        rc.react(_log(leader, pool, 1e18));
        vm.stopPrank();
        assertEq(sys.callbacks(), 1);
    }

    function test_onlySystemCanReact() public {
        vm.expectRevert();
        rc.react(_log(pool, leader, 1e18));
    }
}
