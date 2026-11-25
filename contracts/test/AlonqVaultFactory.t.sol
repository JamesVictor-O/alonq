// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { AlonqVault } from "../src/AlonqVault.sol";
import { AlonqVaultFactory } from "../src/AlonqVaultFactory.sol";
import { AlonqExecutor } from "../src/AlonqExecutor.sol";
import { Rules, RulesLib } from "../src/libraries/AlonqTypes.sol";
import { Fixture } from "./utils/Fixture.sol";

contract AlonqVaultFactoryTest is Fixture {
    function test_createFundsSetsRulesAndFollowsInOneTransaction() public {
        AlonqVault v = _newVault("alice", 100e6, _rules());
        (address alice,) = makeAddrAndKey("alice");
        assertEq(v.owner(), alice);
        assertEq(v.leader(), leader);
        assertEq(usdg.balanceOf(address(v)), 100e6);
        assertEq(v.netDeposits(), 100e6);
        assertEq(v.rules().copyBps, 1000);
        assertEq(executor.leaderOf(address(v)), leader);
        assertEq(factory.vaultsOf(alice).length, 1);
        assertTrue(eligibility.isEligible(alice));
    }

    function test_aSecondVaultNeedsNoNewAttestation() public {
        _newVault("alice", 100e6, _rules());
        (address alice,) = makeAddrAndKey("alice");
        usdg.mint(alice, 50e6);
        vm.startPrank(alice);
        usdg.approve(address(factory), 50e6);
        factory.createVault(leader, _rules(), 50e6, "");
        vm.stopPrank();
        assertEq(factory.vaultsOf(alice).length, 2);
    }

    function test_invalidRulesAndUnlistedLeadersAreRefused() public {
        (address bob, uint256 pk) = makeAddrAndKey("bob");
        bytes memory att = _attestation(bob, pk);
        usdg.mint(bob, 100e6);
        Rules memory bad = _rules();
        bad.copyBps = 0;
        vm.startPrank(bob);
        usdg.approve(address(factory), 100e6);
        vm.expectRevert(RulesLib.InvalidRules.selector);
        factory.createVault(leader, bad, 100e6, att);
        vm.expectRevert(AlonqExecutor.LeaderNotListed.selector);
        factory.createVault(stranger, _rules(), 100e6, att);
        vm.stopPrank();
    }
}
