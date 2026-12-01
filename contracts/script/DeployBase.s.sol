// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Script, console } from "forge-std/Script.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { IPayable } from "reactive-lib/interfaces/IPayable.sol";
import { AlonqReactive } from "../src/AlonqReactive.sol";
import { AlonqExecutor } from "../src/AlonqExecutor.sol";
import { AlonqVaultFactory } from "../src/AlonqVaultFactory.sol";
import { AlonqConfig } from "../src/AlonqConfig.sol";
import { TokenRegistry } from "../src/TokenRegistry.sol";
import { LeaderRegistry } from "../src/LeaderRegistry.sol";
import { EligibilityRegistry } from "../src/EligibilityRegistry.sol";
import { ISwapAdapter } from "../src/interfaces/ISwapAdapter.sol";
import { IAggregatorV3 } from "../src/interfaces/IAggregatorV3.sol";

/// @notice Deploys the ALONQ core across two chains in one run:
///   destination (Robinhood Chain, or Base Sepolia in dev): TokenRegistry, AlonqConfig, EligibilityRegistry,
///   LeaderRegistry, AlonqExecutor, AlonqVaultFactory (which deploys the vault implementation);
///   Reactive Network (mainnet, or Lasna in dev): AlonqReactive.
/// The executor must know the reactive contract (to authenticate callbacks) and the reactive contract must
/// know the executor (to address callbacks), so the reactive address is predicted from the deployer's nonce
/// on the Reactive chain first. Don't send other transactions from the deployer on the Reactive chain while
/// a deploy runs.
abstract contract DeployBase is Script {
    /// @notice Everything that differs per network.
    struct Config {
        uint256 destChainId; // also the origin chain: leaders trade where the vaults live
        uint256 reactiveChainId;
        address callbackProxy; // Reactive's callback proxy on the destination chain
        address usdg;
        address adapter; // ISwapAdapter
        TokenRegistry.Seed[] seeds; // official Stock Tokens, their feeds and live staleness
        address[] venues; // where a leader's tokens come from / go to in a trade
        address sequencerFeed; // Chainlink L2 Sequencer Uptime Feed, or address(0)
        uint32 maxHeldAge;
        address monitor; // stock-safety monitor key (restrict-only); address(0): no monitor gate (dev only)
        address poolSource; // where the Stock Token pools' Swap events come from (the v4 PoolManager)
        bytes32[] poolIds; // the listed tokens' pools: a leader's transfer is a trade only with a swap in one
        address[] poolTokens;
        bool[] poolTokenIs0;
        uint256 feePerCopyUsd; // USDG units, at most $0.50
        address feeRecipient;
        uint256 batchSize; // vaults per callback
        uint32 termsVersion;
        bytes2[] blockedCountries;
        address cronSource; // address(0): no scheduled stop-loss sweep
        uint256 cronTopic;
        uint256 executorFunding; // destination native token, for callback fees
        uint256 reactiveFunding; // REACT / lREACT, for react() fees
    }

    struct Core {
        TokenRegistry registry;
        AlonqConfig config;
        EligibilityRegistry eligibility;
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
        // Until the monitor's first heartbeat the registry reports it stale, so vaults buy nothing: start it next.
        if (c.monitor != address(0)) k.registry.setMonitor(c.monitor);
        k.config = new AlonqConfig(deployer, IAggregatorV3(c.sequencerFeed));
        if (c.maxHeldAge != 0 && c.maxHeldAge != k.config.maxHeldAge()) k.config.setMaxHeldAge(c.maxHeldAge);
        if (c.feePerCopyUsd > 0) k.config.setFee(c.feePerCopyUsd, c.feeRecipient);
        k.eligibility = new EligibilityRegistry(deployer, c.termsVersion, c.blockedCountries);
        k.leaders = new LeaderRegistry();
        k.executor = new AlonqExecutor{ value: c.executorFunding }(
            IPayable(payable(c.callbackProxy)), predicted, k.registry, k.leaders
        );
        k.factory = new AlonqVaultFactory(
            k.executor, k.registry, k.config, k.eligibility, IERC20(c.usdg), ISwapAdapter(c.adapter)
        );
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
            c.destChainId, address(k.executor), tokens, c.venues, c.batchSize, c.cronSource, c.cronTopic
        );
        _registerPools(k.reactive, c);
        vm.stopBroadcast();
        require(address(k.reactive) == predicted, "reactive address != prediction: rerun the deploy");
    }

    /// @dev Registers the Stock Token pools (and subscribes to their Swap events) in chunks, to stay well inside a
    /// transaction's gas.
    function _registerPools(AlonqReactive reactive, Config memory c) internal {
        require(c.poolIds.length > 0, "no Stock Token pools: nothing could ever be copied");
        uint256 chunk = 40;
        for (uint256 from; from < c.poolIds.length; from += chunk) {
            uint256 n = c.poolIds.length - from < chunk ? c.poolIds.length - from : chunk;
            bytes32[] memory ids = new bytes32[](n);
            address[] memory toks = new address[](n);
            bool[] memory is0 = new bool[](n);
            for (uint256 i; i < n; i++) {
                (ids[i], toks[i], is0[i]) =
                    (c.poolIds[from + i], c.poolTokens[from + i], c.poolTokenIs0[from + i]);
            }
            reactive.setPools(c.poolSource, ids, toks, is0);
        }
    }

    /// @dev Writes the core addresses (plus anything already serialized under KEY) to `path`.
    function _write(Core memory k, Config memory c, string memory path) internal {
        vm.serializeUint(KEY, "destChainId", c.destChainId);
        vm.serializeUint(KEY, "reactiveChainId", c.reactiveChainId);
        vm.serializeUint(KEY, "destStartBlock", k.destStartBlock);
        vm.serializeUint(KEY, "reactiveStartBlock", k.reactiveStartBlock);
        vm.serializeUint(KEY, "termsVersion", c.termsVersion);
        vm.serializeAddress(KEY, "usdg", c.usdg);
        vm.serializeAddress(KEY, "adapter", c.adapter);
        vm.serializeAddress(KEY, "callbackProxy", c.callbackProxy);
        vm.serializeAddress(KEY, "tokenRegistry", address(k.registry));
        vm.serializeAddress(KEY, "config", address(k.config));
        vm.serializeAddress(KEY, "eligibility", address(k.eligibility));
        vm.serializeAddress(KEY, "leaderRegistry", address(k.leaders));
        vm.serializeAddress(KEY, "executor", address(k.executor));
        vm.serializeAddress(KEY, "factory", address(k.factory));
        vm.serializeAddress(KEY, "vaultImplementation", k.vaultImplementation);
        string memory json = vm.serializeAddress(KEY, "reactive", address(k.reactive));
        vm.writeJson(json, path);

        console.log("TokenRegistry      ", address(k.registry));
        console.log("AlonqConfig        ", address(k.config));
        console.log("EligibilityRegistry", address(k.eligibility));
        console.log("LeaderRegistry     ", address(k.leaders));
        console.log("AlonqExecutor      ", address(k.executor));
        console.log("AlonqVaultFactory  ", address(k.factory));
        console.log("AlonqReactive      ", address(k.reactive));
        console.log("written to", path);
    }

    /// @dev US, Canada, UK, Switzerland, UAE and sanctioned jurisdictions: the app blocks the same list.
    function _blocked() internal pure returns (bytes2[] memory b) {
        b = new bytes2[](11);
        (b[0], b[1], b[2], b[3], b[4]) =
            (bytes2("US"), bytes2("CA"), bytes2("GB"), bytes2("CH"), bytes2("AE"));
        (b[5], b[6], b[7], b[8], b[9], b[10]) =
            (bytes2("CU"), bytes2("IR"), bytes2("KP"), bytes2("SY"), bytes2("RU"), bytes2("BY"));
    }
}
