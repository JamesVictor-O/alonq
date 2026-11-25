// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { EligibilityRegistry } from "../src/EligibilityRegistry.sol";
import { AlonqVaultFactory } from "../src/AlonqVaultFactory.sol";
import { Fixture } from "./utils/Fixture.sol";

contract EligibilityRegistryTest is Fixture {
    address wallet;
    uint256 pk;

    function setUp() public override {
        super.setUp();
        (wallet, pk) = makeAddrAndKey("wallet");
    }

    function _att(bytes2 country, bool notUS, uint32 terms, uint64 at)
        internal
        view
        returns (EligibilityRegistry.Attestation memory)
    {
        return EligibilityRegistry.Attestation({
            wallet: wallet, country: country, notUSPerson: notUS, termsVersion: terms, issuedAt: at
        });
    }

    function _sign(EligibilityRegistry.Attestation memory a, uint256 key)
        internal
        view
        returns (bytes memory)
    {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, eligibility.digest(a));
        return abi.encodePacked(r, s, v);
    }

    function test_aSignedAttestationMakesTheWalletEligible() public {
        EligibilityRegistry.Attestation memory a = _att("DE", true, TERMS, uint64(block.timestamp));
        eligibility.submit(a, _sign(a, pk));
        assertTrue(eligibility.isEligible(wallet));
    }

    function test_rejectsOtherSignersUsPersonsBlockedCountriesOldTermsAndOldSignatures() public {
        EligibilityRegistry.Attestation memory a = _att("DE", true, TERMS, uint64(block.timestamp));
        (, uint256 other) = makeAddrAndKey("other");
        bytes memory sig;
        sig = _sign(a, other);
        vm.expectRevert(EligibilityRegistry.BadSignature.selector);
        eligibility.submit(a, sig);

        a = _att("DE", false, TERMS, uint64(block.timestamp));
        sig = _sign(a, pk);
        vm.expectRevert(EligibilityRegistry.NotEligible.selector);
        eligibility.submit(a, sig);

        a = _att("US", true, TERMS, uint64(block.timestamp));
        sig = _sign(a, pk);
        vm.expectRevert(EligibilityRegistry.NotEligible.selector);
        eligibility.submit(a, sig);

        a = _att("DE", true, TERMS + 1, uint64(block.timestamp));
        sig = _sign(a, pk);
        vm.expectRevert(EligibilityRegistry.WrongTerms.selector);
        eligibility.submit(a, sig);

        a = _att("DE", true, TERMS, uint64(block.timestamp - 8 days));
        sig = _sign(a, pk);
        vm.expectRevert(EligibilityRegistry.Expired.selector);
        eligibility.submit(a, sig);
    }

    function test_newTermsRequireANewAttestation() public {
        EligibilityRegistry.Attestation memory a = _att("DE", true, TERMS, uint64(block.timestamp));
        eligibility.submit(a, _sign(a, pk));
        eligibility.setTermsVersion(TERMS + 1);
        assertFalse(eligibility.isEligible(wallet));
    }

    function test_theFactoryRefusesWalletsWithoutAValidAttestation() public {
        usdg.mint(wallet, 100e6);
        vm.startPrank(wallet);
        usdg.approve(address(factory), 100e6);
        vm.expectRevert(AlonqVaultFactory.NotEligible.selector);
        factory.createVault(leader, _rules(), 100e6, "");
        vm.stopPrank();
    }

    function test_theFactoryRefusesSomeoneElsesAttestation() public {
        EligibilityRegistry.Attestation memory a = _att("DE", true, TERMS, uint64(block.timestamp));
        bytes memory data = abi.encode(a, _sign(a, pk));
        usdg.mint(stranger, 100e6);
        vm.startPrank(stranger);
        usdg.approve(address(factory), 100e6);
        vm.expectRevert(AlonqVaultFactory.NotEligible.selector);
        factory.createVault(leader, _rules(), 100e6, data);
        vm.stopPrank();
    }
}
