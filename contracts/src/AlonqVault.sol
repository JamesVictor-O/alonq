// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import { ReentrancyGuard } from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import { Rules, Outcome, SkipReason } from "./libraries/AlonqTypes.sol";

/// @title AlonqVault
/// @notice One per follower. Holds the follower's USDG and Stock Tokens. Only the owner can withdraw;
/// only the executor can trade, and only through the checks in this contract.
contract AlonqVault is ReentrancyGuard {
    using SafeERC20 for IERC20;

    address public owner;
    address public executor;
    IERC20 public usdg;
    address public leader;
    Rules public rules;
    bool public paused;
    bool public stopped;
    uint256 public netDeposits;
    uint256 public highWaterMark;
    bool private initialized;

    event Followed(address indexed leader);
    event RulesUpdated(Rules rules);
    event CopyExecuted(
        uint256 indexed tradeId, address indexed token, bool isBuy, uint256 usdgAmount, uint256 tokenAmount, uint256 price
    );
    event CopySkipped(uint256 indexed tradeId, address indexed token, bool isBuy, SkipReason reason);
    event StopTriggered(uint256 value, uint256 floor);

    error NotOwner();
    error NotExecutor();
    error AlreadyInitialized();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyExecutor() {
        if (msg.sender != executor) revert NotExecutor();
        _;
    }

    /// @dev Called once by the factory (vaults are minimal proxies).
    function initialize(address owner_, address executor_, IERC20 usdg_, address leader_, Rules calldata rules_)
        external
    {
        if (initialized) revert AlreadyInitialized();
        initialized = true;
        (owner, executor, usdg, leader, rules) = (owner_, executor_, usdg_, leader_, rules_);
        emit Followed(leader_);
        emit RulesUpdated(rules_);
    }

    // ---------------------------------------------------------------- owner

    function deposit(uint256 amount) external onlyOwner {
        usdg.safeTransferFrom(msg.sender, address(this), amount);
        netDeposits += amount;
    }

    function withdraw(IERC20 token, uint256 amount) external onlyOwner nonReentrant {
        if (address(token) == address(usdg)) netDeposits = amount > netDeposits ? 0 : netDeposits - amount;
        token.safeTransfer(owner, amount);
    }

    function setRules(Rules calldata rules_) external onlyOwner {
        rules = rules_;
        emit RulesUpdated(rules_);
    }

    function follow(address leader_) external onlyOwner {
        leader = leader_;
        stopped = false;
        emit Followed(leader_);
    }

    function pause() external onlyOwner {
        paused = true;
    }

    function resume() external onlyOwner {
        paused = false;
    }

    // ------------------------------------------------------------- executor

    /// @notice Copy a leader buy. Never reverts: every refusal is logged as a skip.
    function copyBuy(address token, uint256 leaderNotional, uint256 tradeId)
        external
        onlyExecutor
        nonReentrant
        returns (Outcome)
    {
        if (paused) return _skip(tradeId, token, true, SkipReason.Paused);
        if (stopped) return _skip(tradeId, token, true, SkipReason.Stopped);
        // TODO(core): registry + freshness check, sizing, exposure cap, band-bounded swap. See PRD section 11.
        leaderNotional;
        return _skip(tradeId, token, true, SkipReason.SwapFailed);
    }

    /// @notice Copy a leader sell of `soldFractionWad` (1e18 = 100%) of their position.
    function copySell(address token, uint256 soldFractionWad, uint256 tradeId)
        external
        onlyExecutor
        nonReentrant
        returns (Outcome)
    {
        if (stopped) return _skip(tradeId, token, false, SkipReason.Stopped);
        // TODO(core): size from vault balance, band-bounded swap to USDG.
        soldFractionWad;
        return _skip(tradeId, token, false, SkipReason.SwapFailed);
    }

    function _skip(uint256 tradeId, address token, bool isBuy, SkipReason reason) internal returns (Outcome) {
        emit CopySkipped(tradeId, token, isBuy, reason);
        return Outcome.Skipped;
    }
}
