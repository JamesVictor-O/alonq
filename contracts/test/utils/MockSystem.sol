// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { ISystemContract } from "reactive-lib/interfaces/ISystemContract.sol";

/// @dev Stands in for Reactive's system contract at 0x8888… (etch it there) and records what it was
/// asked to do, so tests can replay requested callbacks like the real network would.
contract MockSystem {
    uint256 public subscriptions;
    uint256 public unsubscriptions;
    ISystemContract.CallbackConfiguration_V_1_0[] internal requested;

    function subscribe(uint256, address, uint256, uint256, uint256, uint256) external {
        subscriptions++;
    }

    function unsubscribe(uint256, address, uint256, uint256, uint256, uint256) external {
        unsubscriptions++;
    }

    // forge-lint: disable-next-line(mixed-case-function)
    function requestCallbackV_1_0(ISystemContract.CallbackConfiguration_V_1_0 memory c) external {
        requested.push(c);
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

    function lastPayload() external view returns (bytes memory) {
        return requested[requested.length - 1].payload;
    }

    function debt(address) external pure returns (uint256) {
        return 0;
    }

    receive() external payable { }
}

/// @dev Delivers a requested callback the way the callback proxy does: the first 160 bits of the first
/// argument are overwritten with the requesting reactive contract's address.
library Relay {
    function inject(bytes memory payload, address reactive) internal pure returns (bytes memory out) {
        out = payload;
        // payload = 4-byte selector ‖ 32-byte first argument ‖ …; write the address into that word.
        assembly {
            mstore(add(out, 36), reactive)
        }
    }
}
