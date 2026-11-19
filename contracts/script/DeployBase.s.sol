// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Script, console } from "forge-std/Script.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { IPayable } from "reactive-lib/interfaces/IPayable.sol";
import { AlonqReactive } from "../src/AlonqReactive.sol";
import { AlonqExecutor } from "../src/AlonqExecutor.sol";
import { AlonqVaultFactory } from "../src/AlonqVaultFactory.sol";
import { TokenRegistry } from "../src/TokenRegistry.sol";
import { LeaderRegistry } from "../src/LeaderRegistry.sol";
import { IAlonqSwap } from "../src/interfaces/IAlonqSwap.sol";

/// @notice Deploys the ALONQ core across two chains in one run:
///   destination (Robinhood Chain, or Base Sepolia in dev): TokenRegistry, LeaderRegistry, AlonqExecutor,
///   AlonqVaultFactory (which deploys the vault implementation);
///   Reactive Network (mainnet, or Lasna in dev): AlonqReactive.
/// The executor must know the reactive contract (to authenticate callbacks) and the reactive contract
/// must know the executor (to address callbacks), so the reactive address is predicted from the
/// deployer's nonce on the Reactive chain first. Don't send other transactions from the deployer on the
/// Reactive chain while a deploy runs.
abstract contract DeployBase is Script {
    struct Config {
        string destFork; // rpc_endpoints alias in foundry.toml
        string reactiveFork;
        uint256 destChainId;
        uint256 reactiveChainId;
        address callbackProxy;
        address usdg;
        address swap; // IAlonqSwap adapter
        TokenRegistry.Seed[] seeds; // initial official token list
        address[] venues; // where a leader's tokens come from / go to in a trade
        address cronSource; // address(0): no stop-loss sweep
        uint256 cronTopic;
        uint256 minTrade; // USDG units
        uint256 executorFunding; // destination native token, for callback fees
        uint256 reactiveFunding; // REACT / lREACT, for react() fees
    }

    struct Core {
        TokenRegistry registry;
        LeaderRegistry leaders;
        AlonqExecutor executor;
        AlonqVaultFactory factory;
        AlonqReactive reactive;
        address vaultImplementation;
        uint256 destStartBlock;
        uint256 reactiveStartBlock;
    }

    string internal constant KEY = "deployment";

    function _deployCore(uint256 pk, Config memory c, uint256 destFork, uint256 rnkFork)
        internal
        returns (Core memory k)
    {
        address deployer = vm.addr(pk);

        vm.selectFork(rnkFork);
        require(block.chainid == c.reactiveChainId, "reactive RPC is on the wrong chain");
        address predicted = vm.computeCreateAddress(deployer, vm.getNonce(deployer));

        vm.selectFork(destFork);
        require(block.chainid == c.destChainId, "destination RPC is on the wrong chain");
        k.destStartBlock = block.number;
        vm.startBroadcast(pk);
        k.registry = new TokenRegistry(deployer, IERC20Metadata(c.usdg), c.seeds);
        k.leaders = new LeaderRegistry();
        k.executor = new AlonqExecutor{ value: c.executorFunding }(
            IPayable(payable(c.callbackProxy)), predicted, k.registry, k.leaders
        );
        k.factory =
            new AlonqVaultFactory(k.executor, k.registry, IERC20(c.usdg), IAlonqSwap(c.swap), c.minTrade);
        k.executor.setFactory(address(k.factory));
        vm.stopBroadcast();
        k.vaultImplementation = k.factory.IMPLEMENTATION(); // read while on the destination fork

        address[] memory tokens = new address[](c.seeds.length);
        for (uint256 i; i < tokens.length; i++) {
            tokens[i] = c.seeds[i].token;
        }

        vm.selectFork(rnkFork);
        k.reactiveStartBlock = block.number;
        vm.startBroadcast(pk);
        k.reactive = new AlonqReactive{ value: c.reactiveFunding }(
            c.destChainId,
            address(k.executor),
            address(k.leaders),
            tokens,
            c.venues,
            c.cronSource,
            c.cronTopic
        );
        vm.stopBroadcast();
        require(address(k.reactive) == predicted, "reactive address != prediction: rerun the deploy");
    }

    /// @dev Writes the core addresses (plus anything already serialized under KEY) to `path`.
    function _write(Core memory k, Config memory c, string memory path) internal {
        vm.serializeUint(KEY, "destChainId", c.destChainId);
        vm.serializeUint(KEY, "reactiveChainId", c.reactiveChainId);
        vm.serializeUint(KEY, "destStartBlock", k.destStartBlock);
        vm.serializeUint(KEY, "reactiveStartBlock", k.reactiveStartBlock);
        vm.serializeAddress(KEY, "usdg", c.usdg);
        vm.serializeAddress(KEY, "swap", c.swap);
        vm.serializeAddress(KEY, "callbackProxy", c.callbackProxy);
        vm.serializeAddress(KEY, "tokenRegistry", address(k.registry));
        vm.serializeAddress(KEY, "leaderRegistry", address(k.leaders));
        vm.serializeAddress(KEY, "executor", address(k.executor));
        vm.serializeAddress(KEY, "factory", address(k.factory));
        vm.serializeAddress(KEY, "vaultImplementation", k.vaultImplementation);
        string memory json = vm.serializeAddress(KEY, "reactive", address(k.reactive));
        vm.writeJson(json, path);

        console.log("TokenRegistry   ", address(k.registry));
        console.log("LeaderRegistry  ", address(k.leaders));
        console.log("AlonqExecutor   ", address(k.executor));
        console.log("AlonqVaultFactory", address(k.factory));
        console.log("AlonqReactive   ", address(k.reactive));
        console.log("written to", path);
    }
}
