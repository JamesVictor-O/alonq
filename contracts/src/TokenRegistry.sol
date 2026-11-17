// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { IAggregatorV3 } from "./interfaces/IAggregatorV3.sol";

/// @title TokenRegistry
/// @notice Official Robinhood Stock Tokens ALONQ will copy, each mapped to its Chainlink feed.
/// Seed only from docs.robinhood.com/chain/contracts. New tokens wait out a timelock.
contract TokenRegistry is Ownable {
    struct Token {
        IAggregatorV3 feed;
        address quote; // USDG or WETH
        uint32 staleAfter; // seconds before the feed counts as "market closed"
        bool active;
    }

    uint256 public constant TIMELOCK = 48 hours;

    mapping(address token => Token) public tokens;
    mapping(address token => uint256 readyAt) public pending;

    event TokenProposed(address indexed token, address feed, uint256 readyAt);
    event TokenActivated(address indexed token);
    event TokenDeactivated(address indexed token);

    error NotReady();

    constructor(address owner_) Ownable(owner_) { }

    function propose(address token, IAggregatorV3 feed, address quote, uint32 staleAfter) external onlyOwner {
        tokens[token] = Token(feed, quote, staleAfter, false);
        pending[token] = block.timestamp + TIMELOCK;
        emit TokenProposed(token, address(feed), pending[token]);
    }

    function activate(address token) external onlyOwner {
        uint256 readyAt = pending[token];
        if (readyAt == 0 || block.timestamp < readyAt) revert NotReady();
        tokens[token].active = true;
        delete pending[token];
        emit TokenActivated(token);
    }

    /// @notice Turning a token off is instant: safety beats delay.
    function deactivate(address token) external onlyOwner {
        tokens[token].active = false;
        emit TokenDeactivated(token);
    }

    function isActive(address token) external view returns (bool) {
        return tokens[token].active;
    }

    /// @return price feed answer, scaled to `feed.decimals()`
    /// @return fresh false when the feed is older than `staleAfter` (treated as market closed)
    function price(address token) external view returns (uint256, bool fresh) {
        Token memory t = tokens[token];
        (, int256 answer,, uint256 updatedAt,) = t.feed.latestRoundData();
        fresh = answer > 0 && block.timestamp - updatedAt <= t.staleAfter;
        return (answer > 0 ? uint256(answer) : 0, fresh);
    }
}
