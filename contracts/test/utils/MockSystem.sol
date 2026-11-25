// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { ISystemContract } from "reactive-lib/interfaces/ISystemContract.sol";

/// @dev Stands in for Reactive's system contract at 0x8888… (etch it there) and records what it was asked
/// to do, so tests can replay requested callbacks like the real network would.
contract MockSystem {
    struct Sub {
        uint256 chainId;
        address emitter;
        uint256 topic0;
        uint256 topic1;
        uint256 topic2;
        uint256 topic3;
        bool on;
    }

    Sub[] internal subs;
    uint256 public subscriptions;
    uint256 public unsubscriptions;
    mapping(address => uint256) public debt;
    ISystemContract.CallbackConfiguration_V_1_0[] internal requested;

    function subscribe(uint256 c, address e, uint256 t0, uint256 t1, uint256 t2, uint256 t3) external {
        subscriptions++;
        subs.push(Sub(c, e, t0, t1, t2, t3, true));
    }

    function unsubscribe(uint256 c, address e, uint256 t0, uint256 t1, uint256 t2, uint256 t3) external {
        unsubscriptions++;
        subs.push(Sub(c, e, t0, t1, t2, t3, false));
    }

    // forge-lint: disable-next-line(mixed-case-function)
    function requestCallbackV_1_0(ISystemContract.CallbackConfiguration_V_1_0 memory c) external {
        requested.push(c);
    }

    function setDebt(address who, uint256 amount) external {
        debt[who] = amount;
    }

    function subAt(uint256 i) external view returns (Sub memory) {
        return subs[i];
    }

    function subCount() external view returns (uint256) {
        return subs.length;
    }

    function callbacks() external view returns (uint256) {
        return requested.length;
    }

    function callbackAt(uint256 i)
        external
        view
        returns (ISystemContract.CallbackConfiguration_V_1_0 memory)
    {
        return requested[i];
    }

    function lastCallback() external view returns (ISystemContract.CallbackConfiguration_V_1_0 memory) {
        return requested[requested.length - 1];
    }

    receive() external payable { }
}

/// @dev Delivers a requested callback the way the callback proxy does: the first argument is overwritten
/// with the requesting reactive contract's address.
library Relay {
    function inject(bytes memory payload, address reactive) internal pure returns (bytes memory out) {
        out = payload;
        // payload = 4-byte selector ‖ 32-byte first argument ‖ …; write the address into that word.
        assembly {
            mstore(add(out, 36), reactive)
        }
    }
}
