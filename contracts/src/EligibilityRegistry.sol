// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { EIP712 } from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import { SignatureChecker } from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";

/// @title EligibilityRegistry
/// @notice Wallets confirm, with an EIP-712 signature, that they may use ALONQ: their country, that they
/// aren't a U.S. person, and which terms they accept. The vault factory refuses wallets without a valid
/// attestation for the current terms version.
/// @dev This is a self-attestation, NOT identity verification: ALONQ doesn't check who signed or where
/// they live. It records what the wallet's owner declared, signed by that wallet (EOA or ERC-1271).
contract EligibilityRegistry is EIP712, Ownable {
    struct Attestation {
        address wallet;
        bytes2 country; // ISO 3166-1 alpha-2, e.g. "DE"
        bool notUSPerson;
        uint32 termsVersion;
        uint64 issuedAt; // unix seconds
    }

    bytes32 public constant ATTESTATION_TYPEHASH = keccak256(
        "Attestation(address wallet,bytes2 country,bool notUSPerson,uint32 termsVersion,uint64 issuedAt)"
    );
    /// @notice A signature older than this can't be submitted (it can still be re-signed).
    uint64 public constant MAX_SIGNATURE_AGE = 7 days;

    uint32 public termsVersion;
    mapping(bytes2 country => bool) public blocked;
    mapping(address wallet => Attestation) public attestations;

    event Attested(address indexed wallet, bytes2 country, uint32 termsVersion, uint64 issuedAt);
    event TermsVersionSet(uint32 version);
    event CountryBlocked(bytes2 country, bool blocked);

    error BadSignature();
    error NotEligible();
    error WrongTerms();
    error Expired();

    constructor(address owner_, uint32 termsVersion_, bytes2[] memory blocked_)
        EIP712("ALONQ Eligibility", "1")
        Ownable(owner_)
    {
        termsVersion = termsVersion_;
        emit TermsVersionSet(termsVersion_);
        for (uint256 i; i < blocked_.length; i++) {
            blocked[blocked_[i]] = true;
            emit CountryBlocked(blocked_[i], true);
        }
    }

    /// @notice Record `a`, signed by `a.wallet`. Anyone may submit it (the factory does, inside createVault).
    function submit(Attestation calldata a, bytes calldata signature) external {
        if (a.termsVersion != termsVersion) revert WrongTerms();
        if (a.issuedAt > block.timestamp || block.timestamp - a.issuedAt > MAX_SIGNATURE_AGE) {
            revert Expired();
        }
        if (!a.notUSPerson || blocked[a.country] || a.country == bytes2(0)) revert NotEligible();
        if (!SignatureChecker.isValidSignatureNow(a.wallet, digest(a), signature)) revert BadSignature();
        attestations[a.wallet] = a;
        emit Attested(a.wallet, a.country, a.termsVersion, a.issuedAt);
    }

    /// @notice A valid attestation for the current terms, from a country that isn't blocked now.
    function isEligible(address wallet) external view returns (bool) {
        Attestation storage a = attestations[wallet];
        return a.wallet == wallet && a.termsVersion == termsVersion && a.notUSPerson && !blocked[a.country];
    }

    /// @notice The EIP-712 digest a wallet signs (the app shows the same fields).
    function digest(Attestation calldata a) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    ATTESTATION_TYPEHASH, a.wallet, a.country, a.notUSPerson, a.termsVersion, a.issuedAt
                )
            )
        );
    }

    /// @notice New terms: every wallet attests again.
    function setTermsVersion(uint32 version) external onlyOwner {
        termsVersion = version;
        emit TermsVersionSet(version);
    }

    function setBlocked(bytes2 country, bool isBlocked) external onlyOwner {
        blocked[country] = isBlocked;
        emit CountryBlocked(country, isBlocked);
    }
}
