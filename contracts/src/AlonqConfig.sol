// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { IAggregatorV3 } from "./interfaces/IAggregatorV3.sol";

/// @title AlonqConfig
/// @notice Protocol-wide settings every vault reads: the per-copy fee, the L2 sequencer uptime feed, and how
/// long a held (weekend / overnight) price can be used. Hard caps are constants, so the owner can't set a
/// fee above $0.50 or trust a price older than a week.
contract AlonqConfig is Ownable {
    /// @notice $0.50 in USDG units: the most a copy can ever cost.
    uint256 public constant MAX_FEE = 0.5e6;
    /// @notice No setting can make a price older than this usable.
    uint32 public constant MAX_HELD_AGE_CAP = 7 days;

    uint256 public feePerCopyUsd;
    address public feeRecipient;
    /// @notice Chainlink L2 Sequencer Uptime Feed; address(0) skips the check (chains without one).
    IAggregatorV3 public sequencerFeed;
    /// @notice Seconds after the sequencer comes back before prices are trusted again.
    uint32 public sequencerGrace = 1 hours;
    /// @notice Oldest feed price a copy may use in HELD mode (72 h covers a weekend).
    uint32 public maxHeldAge = 72 hours;

    event FeeSet(uint256 feePerCopyUsd, address feeRecipient);
    event SequencerSet(address feed, uint32 grace);
    event MaxHeldAgeSet(uint32 maxHeldAge);

    error FeeTooHigh();
    error InvalidAge();

    constructor(address owner_, IAggregatorV3 sequencerFeed_) Ownable(owner_) {
        sequencerFeed = sequencerFeed_;
        emit SequencerSet(address(sequencerFeed_), sequencerGrace);
        emit MaxHeldAgeSet(maxHeldAge);
    }

    function setFee(uint256 feePerCopyUsd_, address feeRecipient_) external onlyOwner {
        if (feePerCopyUsd_ > MAX_FEE || (feePerCopyUsd_ > 0 && feeRecipient_ == address(0))) {
            revert FeeTooHigh();
        }
        (feePerCopyUsd, feeRecipient) = (feePerCopyUsd_, feeRecipient_);
        emit FeeSet(feePerCopyUsd_, feeRecipient_);
    }

    function setSequencer(IAggregatorV3 feed, uint32 grace) external onlyOwner {
        (sequencerFeed, sequencerGrace) = (feed, grace);
        emit SequencerSet(address(feed), grace);
    }

    function setMaxHeldAge(uint32 age) external onlyOwner {
        if (age == 0 || age > MAX_HELD_AGE_CAP) revert InvalidAge();
        maxHeldAge = age;
        emit MaxHeldAgeSet(age);
    }

    /// @notice The fee a copy pays and where it goes (0 = free).
    function fee() external view returns (uint256, address) {
        return (feePerCopyUsd, feeRecipient);
    }

    /// @notice Whether L2 prices can be trusted: the sequencer is up (answer 0) and has been for longer
    /// than the grace period. A feed that reverts or has never started counts as down.
    function sequencerUp() external view returns (bool) {
        IAggregatorV3 feed = sequencerFeed;
        if (address(feed) == address(0)) return true;
        try feed.latestRoundData() returns (uint80, int256 answer, uint256 startedAt, uint256, uint80) {
            return answer == 0 && startedAt != 0 && block.timestamp - startedAt > sequencerGrace;
        } catch {
            return false;
        }
    }
}
