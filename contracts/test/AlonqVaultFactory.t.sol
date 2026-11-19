// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IERC20Permit } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import { AlonqVault } from "../src/AlonqVault.sol";
import { Fixture } from "./utils/Fixture.sol";

contract AlonqVaultFactoryTest is Fixture {
    uint256 internal constant DEPOSIT = 100e6;
    bytes32 internal constant PERMIT_TYPEHASH =
        keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");

    address internal follower;
    uint256 internal followerPk;

    function setUp() public override {
        super.setUp();
        (follower, followerPk) = makeAddrAndKey("permit follower");
        usdg.mint(follower, DEPOSIT);
    }

    function _sign(uint256 value, uint256 deadline) internal view returns (uint8 v, bytes32 r, bytes32 s) {
        bytes32 structHash = keccak256(
            abi.encode(PERMIT_TYPEHASH, follower, address(factory), value, usdg.nonces(follower), deadline)
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", usdg.DOMAIN_SEPARATOR(), structHash));
        return vm.sign(followerPk, digest);
    }

    function test_createsAFundedVaultWithAPermitInsteadOfAnApproval() public {
        (uint8 v, bytes32 r, bytes32 s) = _sign(DEPOSIT, block.timestamp + 1 hours);
        vm.prank(follower);
        AlonqVault vault = AlonqVault(
            factory.createVaultWithPermit(leader, _rules(), DEPOSIT, block.timestamp + 1 hours, v, r, s)
        );
        assertEq(usdg.balanceOf(address(vault)), DEPOSIT);
        assertEq(usdg.balanceOf(follower), 0);
        assertEq(usdg.allowance(follower, address(factory)), 0);
        assertEq(vault.owner(), follower);
        assertEq(vault.leader(), leader);
        assertEq(factory.vaultsOf(follower)[0], address(vault));
    }

    function test_stillWorksWhenThePermitWasFrontRun() public {
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _sign(DEPOSIT, deadline);
        // Someone copies the signature out of the mempool and submits it first.
        IERC20Permit(address(usdg)).permit(follower, address(factory), DEPOSIT, deadline, v, r, s);
        vm.prank(follower);
        address vault = factory.createVaultWithPermit(leader, _rules(), DEPOSIT, deadline, v, r, s);
        assertEq(usdg.balanceOf(vault), DEPOSIT);
    }

    function test_revertsWithABadPermitAndNoAllowance() public {
        (uint8 v, bytes32 r, bytes32 s) = _sign(DEPOSIT - 1, block.timestamp + 1 hours); // signed for less
        vm.prank(follower);
        vm.expectRevert();
        factory.createVaultWithPermit(leader, _rules(), DEPOSIT, block.timestamp + 1 hours, v, r, s);
    }

    function test_revertsWithAnExpiredPermit() public {
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _sign(DEPOSIT, deadline);
        vm.warp(deadline + 1);
        vm.prank(follower);
        vm.expectRevert();
        factory.createVaultWithPermit(leader, _rules(), DEPOSIT, deadline, v, r, s);
    }

    function test_someoneElseCannotSpendTheFollowersPermit() public {
        (uint8 v, bytes32 r, bytes32 s) = _sign(DEPOSIT, block.timestamp + 1 hours);
        // The permit names the follower as owner, but the caller becomes the vault's owner and pays: the
        // attacker has no USDG approved, so the permit can't be redirected into their vault.
        vm.prank(makeAddr("attacker"));
        vm.expectRevert();
        factory.createVaultWithPermit(leader, _rules(), DEPOSIT, block.timestamp + 1 hours, v, r, s);
    }
}
