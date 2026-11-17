// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @title LeaderRegistry
/// @notice Traders opt in to be copied. Reactive listens to these events to add or drop subscriptions.
contract LeaderRegistry {
    struct Leader {
        string name;
        string handle;
        uint16 feeBps; // share of follower profit above high-water mark
        bool listed;
    }

    uint16 public constant MAX_FEE_BPS = 2000; // 20%

    mapping(address => Leader) public leaders;

    event LeaderListed(address indexed leader, uint16 feeBps);
    event LeaderDelisted(address indexed leader);

    error FeeTooHigh();

    function list(string calldata name, string calldata handle, uint16 feeBps) external {
        if (feeBps > MAX_FEE_BPS) revert FeeTooHigh();
        leaders[msg.sender] = Leader(name, handle, feeBps, true);
        emit LeaderListed(msg.sender, feeBps);
    }

    function delist() external {
        leaders[msg.sender].listed = false;
        emit LeaderDelisted(msg.sender);
    }

    function isListed(address leader) external view returns (bool) {
        return leaders[leader].listed;
    }
}
