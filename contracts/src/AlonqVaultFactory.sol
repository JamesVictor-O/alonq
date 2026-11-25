// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { IERC20Permit } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import { Clones } from "@openzeppelin/contracts/proxy/Clones.sol";
import { Rules } from "./libraries/AlonqTypes.sol";
import { AlonqVault } from "./AlonqVault.sol";
import { AlonqExecutor } from "./AlonqExecutor.sol";
import { AlonqConfig } from "./AlonqConfig.sol";
import { TokenRegistry } from "./TokenRegistry.sol";
import { EligibilityRegistry } from "./EligibilityRegistry.sol";
import { ISwapAdapter } from "./interfaces/ISwapAdapter.sol";

/// @title AlonqVaultFactory
/// @notice Creates a follower's vault in one transaction: check eligibility, deploy, fund, set rules, follow.
/// @dev Deploys the vault implementation itself, so the implementation's FACTORY immutable is this contract.
contract AlonqVaultFactory {
    using SafeERC20 for IERC20;

    /// @notice An EIP-2612 USDG permit (owner = caller, spender = this factory, value = deposit).
    struct Permit {
        uint256 deadline;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    address public immutable IMPLEMENTATION;
    AlonqExecutor public immutable EXECUTOR;
    IERC20 public immutable USDG;
    EligibilityRegistry public immutable ELIGIBILITY;

    mapping(address owner => address[]) internal vaults;

    event VaultCreated(address indexed owner, address indexed vault, address indexed leader, uint256 deposit);

    error NotEligible();

    constructor(
        AlonqExecutor executor_,
        TokenRegistry registry_,
        AlonqConfig config_,
        EligibilityRegistry eligibility_,
        IERC20 usdg_,
        ISwapAdapter adapter_
    ) {
        EXECUTOR = executor_;
        USDG = usdg_;
        ELIGIBILITY = eligibility_;
        IMPLEMENTATION =
            address(new AlonqVault(address(this), address(executor_), registry_, config_, usdg_, adapter_));
    }

    /// @notice Create a vault owned by the caller, move `deposit` USDG into it, set `rules` and follow `leader`
    /// (or nobody yet, with address(0)). Needs a USDG approval of `deposit` to this factory.
    /// @param eligibility `abi.encode(EligibilityRegistry.Attestation, bytes signature)` signed by the caller,
    /// or empty if the caller already attested for the current terms.
    function createVault(address leader, Rules calldata rules, uint256 deposit, bytes calldata eligibility)
        external
        returns (address vault)
    {
        _eligible(eligibility);
        return _create(leader, rules, deposit);
    }

    /// @notice createVault with an EIP-2612 USDG permit instead of a separate approval: one signature for the
    /// permit (and one for eligibility, if new), one transaction.
    /// @dev The permit is tried, not required: if it was front-run (nonce spent, allowance set) the transfer
    /// still succeeds; with no allowance, the transfer reverts.
    function createVaultWithPermit(
        address leader,
        Rules calldata rules,
        uint256 deposit,
        bytes calldata eligibility,
        Permit calldata p
    ) external returns (address vault) {
        _eligible(eligibility);
        try IERC20Permit(address(USDG))
            .permit(msg.sender, address(this), deposit, p.deadline, p.v, p.r, p.s) { }
            catch { }
        return _create(leader, rules, deposit);
    }

    function vaultsOf(address owner) external view returns (address[] memory) {
        return vaults[owner];
    }

    function _eligible(bytes calldata eligibility) internal {
        if (eligibility.length > 0) {
            (EligibilityRegistry.Attestation memory a, bytes memory sig) =
                abi.decode(eligibility, (EligibilityRegistry.Attestation, bytes));
            if (a.wallet != msg.sender) revert NotEligible();
            ELIGIBILITY.submit(a, sig);
        }
        if (!ELIGIBILITY.isEligible(msg.sender)) revert NotEligible();
    }

    function _create(address leader, Rules calldata rules, uint256 deposit) internal returns (address vault) {
        vault = Clones.clone(IMPLEMENTATION);
        EXECUTOR.registerVault(vault);
        if (deposit > 0) USDG.safeTransferFrom(msg.sender, vault, deposit);
        AlonqVault(vault).initialize(msg.sender, leader, rules, deposit);
        vaults[msg.sender].push(vault);
        emit VaultCreated(msg.sender, vault, leader, deposit);
    }
}
