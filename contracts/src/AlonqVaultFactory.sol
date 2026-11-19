// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import { Clones } from "@openzeppelin/contracts/proxy/Clones.sol";
import { Rules } from "./libraries/AlonqTypes.sol";
import { AlonqVault } from "./AlonqVault.sol";
import { AlonqExecutor } from "./AlonqExecutor.sol";
import { TokenRegistry } from "./TokenRegistry.sol";
import { IAlonqSwap } from "./interfaces/IAlonqSwap.sol";

/// @title AlonqVaultFactory
/// @notice Creates a follower's vault in one transaction: deploy, fund, set rules, follow.
/// @dev Deploys the vault implementation itself, so the implementation's FACTORY immutable is this contract.
contract AlonqVaultFactory {
    using SafeERC20 for IERC20;

    address public immutable IMPLEMENTATION;
    AlonqExecutor public immutable EXECUTOR;
    IERC20 public immutable USDG;

    mapping(address owner => address[]) internal vaults;

    event VaultCreated(address indexed owner, address indexed vault, address indexed leader, uint256 deposit);

    constructor(
        AlonqExecutor executor_,
        TokenRegistry registry_,
        IERC20 usdg_,
        IAlonqSwap swap_,
        uint256 minTrade_
    ) {
        EXECUTOR = executor_;
        USDG = usdg_;
        IMPLEMENTATION =
            address(new AlonqVault(address(this), address(executor_), registry_, usdg_, swap_, minTrade_));
    }

    /// @notice Create a vault owned by the caller, move `deposit` USDG into it, set `rules` and follow
    /// `leader` (or follow nobody yet with address(0)). Needs a USDG approval of `deposit` to this factory.
    function createVault(address leader, Rules calldata rules, uint256 deposit)
        external
        returns (address vault)
    {
        vault = Clones.clone(IMPLEMENTATION);
        EXECUTOR.registerVault(vault);
        if (deposit > 0) USDG.safeTransferFrom(msg.sender, vault, deposit);
        AlonqVault(vault).initialize(msg.sender, leader, rules, deposit);
        vaults[msg.sender].push(vault);
        emit VaultCreated(msg.sender, vault, leader, deposit);
    }

    function vaultsOf(address owner) external view returns (address[] memory) {
        return vaults[owner];
    }
}
