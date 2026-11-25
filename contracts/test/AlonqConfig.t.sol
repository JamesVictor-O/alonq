// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Test } from "forge-std/Test.sol";
import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { AlonqConfig } from "../src/AlonqConfig.sol";
import { IAggregatorV3 } from "../src/interfaces/IAggregatorV3.sol";
import { MockFeed } from "../src/dev/MockFeed.sol";

contract AlonqConfigTest is Test {
    AlonqConfig config;
    MockFeed seq;

    function setUp() public {
        vm.warp(1_000_000);
        seq = new MockFeed(0, 0);
        config = new AlonqConfig(address(this), IAggregatorV3(address(seq)));
    }

    function test_sequencerMustBeUpPastTheGracePeriod() public {
        seq.setAt(0, block.timestamp - 30 minutes);
        assertFalse(config.sequencerUp(), "inside the grace period");
        seq.setAt(0, block.timestamp - 2 hours);
        assertTrue(config.sequencerUp());
        seq.setAt(1, block.timestamp - 2 hours);
        assertFalse(config.sequencerUp(), "down");
    }

    function test_noSequencerFeedMeansNoCheck() public {
        config.setSequencer(IAggregatorV3(address(0)), 0);
        assertTrue(config.sequencerUp());
    }

    function test_feeAndHeldAgeHaveHardCaps() public {
        address t = makeAddr("treasury");
        config.setFee(0.5e6, t);
        vm.expectRevert(AlonqConfig.FeeTooHigh.selector);
        config.setFee(0.5e6 + 1, t);
        vm.expectRevert(AlonqConfig.FeeTooHigh.selector);
        config.setFee(0.1e6, address(0));
        vm.expectRevert(AlonqConfig.InvalidAge.selector);
        config.setMaxHeldAge(8 days);
        assertEq(config.maxHeldAge(), 72 hours);
    }

    function test_onlyOwner() public {
        address s = makeAddr("s");
        vm.prank(s);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, s));
        config.setFee(0, address(0));
    }
}
