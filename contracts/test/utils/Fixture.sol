// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Test, Vm } from "forge-std/Test.sol";
import { IReactive } from "reactive-lib/interfaces/IReactive.sol";
import { ISystemContract } from "reactive-lib/interfaces/ISystemContract.sol";
import { IPayable } from "reactive-lib/interfaces/IPayable.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { AlonqReactive } from "../../src/AlonqReactive.sol";
import { AlonqExecutor } from "../../src/AlonqExecutor.sol";
import { AlonqVault } from "../../src/AlonqVault.sol";
import { AlonqVaultFactory } from "../../src/AlonqVaultFactory.sol";
import { TokenRegistry } from "../../src/TokenRegistry.sol";
import { LeaderRegistry } from "../../src/LeaderRegistry.sol";
import { Rules } from "../../src/libraries/AlonqTypes.sol";
import { IAlonqSwap } from "../../src/interfaces/IAlonqSwap.sol";
import { MockERC20 } from "../../src/dev/MockERC20.sol";
import { MockStockToken } from "../../src/dev/MockStockToken.sol";
import { MockFeed } from "../../src/dev/MockFeed.sol";
import { MockSwap } from "../../src/dev/MockSwap.sol";
import { MockSystem, Relay } from "./MockSystem.sol";

/// @notice The whole ALONQ system on one local chain, wired as the deploy script will wire it, plus
/// helpers that play Reactive Network's part: deliver origin logs to react(), relay requested
/// callbacks through the proxy, and forward executor events back to the reactive contract.
abstract contract Fixture is Test {
    address internal constant SYSTEM = 0x8888888888888888888888888888888888888888;
    address internal constant PROXY = 0x476F44b11F5C942c58f4c8E3d0300E5710743585;
    address internal constant CRON_SOURCE = 0x0000000000000000000000000000000000fffFfF;
    uint256 internal constant CRON1000 = 0xe20b31294d84c3661ddc8f423abb9c70310d0cf172aa2714ead78029b325e3f4;
    uint256 internal constant ORIGIN = 4663;
    uint256 internal constant TRANSFER = uint256(keccak256("Transfer(address,address,uint256)"));

    uint256 internal constant NVDA_PRICE = 181.4e6; // USDG per NVDA
    uint256 internal constant TSLA_PRICE = 412.1e6;
    uint256 internal constant MIN_TRADE = 1e6; // $1

    MockSystem internal sys;
    MockERC20 internal usdg;
    MockStockToken internal nvda;
    MockStockToken internal tsla;
    MockFeed internal nvdaFeed;
    MockFeed internal tslaFeed;
    MockSwap internal swap;
    TokenRegistry internal registry;
    LeaderRegistry internal leaders;
    AlonqExecutor internal executor;
    AlonqVaultFactory internal factory;
    AlonqReactive internal rc;

    address internal leader = makeAddr("leader");
    address internal gifter = makeAddr("gifter");
    uint256 internal delivered; // callbacks already relayed

    function setUp() public virtual {
        vm.warp(1_000_000);
        vm.etch(SYSTEM, type(MockSystem).runtimeCode);
        sys = MockSystem(payable(SYSTEM));

        usdg = new MockERC20("USD Global (mock)", "USDG", 6);
        nvda = new MockStockToken("NVIDIA (mock)", "NVDA");
        tsla = new MockStockToken("Tesla (mock)", "TSLA");
        nvdaFeed = new MockFeed(8, 181.4e8);
        tslaFeed = new MockFeed(8, 412.1e8);

        swap = new MockSwap(IERC20Metadata(address(usdg)));
        swap.setPoolPrice(address(nvda), NVDA_PRICE);
        swap.setPoolPrice(address(tsla), TSLA_PRICE);
        usdg.mint(address(swap), 10_000_000e6);
        nvda.mint(address(swap), 100_000e18);
        tsla.mint(address(swap), 100_000e18);

        registry =
            new TokenRegistry(address(this), IERC20Metadata(address(usdg)), new TokenRegistry.Seed[](0));
        registry.propose(address(nvda), nvdaFeed, 15 minutes, "", "");
        registry.propose(address(tsla), tslaFeed, 15 minutes, "", "");
        vm.warp(block.timestamp + registry.TIMELOCK());
        nvdaFeed.set(181.4e8);
        tslaFeed.set(412.1e8);
        registry.activate(address(nvda));
        registry.activate(address(tsla));

        leaders = new LeaderRegistry();

        // Executor and reactive contract each need the other's address: predict the reactive one.
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 2);
        executor = new AlonqExecutor(IPayable(payable(PROXY)), predicted, registry, leaders);
        factory = new AlonqVaultFactory(executor, registry, usdg, IAlonqSwap(address(swap)), MIN_TRADE);
        address[] memory tokens = new address[](2);
        (tokens[0], tokens[1]) = (address(nvda), address(tsla));
        address[] memory venues = new address[](1);
        venues[0] = address(swap);
        rc = new AlonqReactive(
            ORIGIN, address(executor), address(leaders), tokens, venues, CRON_SOURCE, CRON1000
        );
        assertEq(address(rc), predicted, "reactive address prediction");
        executor.setFactory(address(factory));
        vm.deal(address(executor), 1 ether);

        // The leader opts in; Reactive sees LeaderListed and subscribes to their transfers.
        vm.recordLogs();
        vm.prank(leader);
        leaders.list("Ada", "@ada", 0);
        _forwardLogs(address(leaders));
    }

    // ------------------------------------------------------------------------------------- rules

    /// @dev The PRD's defaults: copy 10% up to $25, band 1%, 40% per stock, no stop, skip when closed.
    function _rules() internal pure returns (Rules memory) {
        return Rules({
            copyBps: 1000,
            maxPerTrade: 25e6,
            bandBps: 100,
            maxTokenBps: 4000,
            stopFloor: 0,
            closedMode: 0,
            closedBandBps: 0
        });
    }

    function _newVault(address owner, uint256 deposit, Rules memory r) internal returns (AlonqVault vault) {
        usdg.mint(owner, deposit);
        vm.recordLogs();
        vm.startPrank(owner);
        usdg.approve(address(factory), deposit);
        vault = AlonqVault(factory.createVault(leader, r, deposit));
        vm.stopPrank();
        _forwardLogs(address(executor)); // FollowerCountChanged → reactive
    }

    function _vaults(uint256 n) internal returns (AlonqVault[] memory out) {
        out = new AlonqVault[](n);
        for (uint256 i; i < n; i++) {
            out[i] = _newVault(makeAddr(string.concat("follower", vm.toString(i))), 100e6, _rules());
        }
    }

    // ----------------------------------------------------------------- playing Reactive Network

    /// @dev A Stock Token Transfer on the origin chain, as Reactive delivers it to react().
    function _transferLog(address token, address from, address to, uint256 amount)
        internal
        pure
        returns (IReactive.LogRecord memory l)
    {
        l.chainId = ORIGIN;
        l.contractAddress = token;
        l.topic0 = TRANSFER;
        l.topic1 = uint256(uint160(from));
        l.topic2 = uint256(uint160(to));
        l.data = abi.encode(amount);
    }

    function _react(IReactive.LogRecord memory l) internal {
        vm.prank(SYSTEM);
        rc.react(l);
    }

    /// @dev The leader buys `amount` of `token` from the venue (balances move, and Reactive sees it).
    function _leaderBuys(address token, uint256 amount) internal {
        MockERC20(token).mint(leader, amount);
        _react(_transferLog(token, address(swap), leader, amount));
    }

    /// @dev The leader sells `amount` of `token` to the venue.
    function _leaderSells(address token, uint256 amount) internal {
        vm.prank(leader);
        assertTrue(MockERC20(token).transfer(address(swap), amount));
        _react(_transferLog(token, leader, address(swap), amount));
    }

    /// @dev Relay every callback requested since the last relay, as the proxy would. Executor events
    /// emitted along the way (BatchPending, SweepPending, FollowerCountChanged) are forwarded to
    /// react(), which can request more callbacks; those are relayed too, until none are left.
    function _relayAll() internal returns (uint256 relayed) {
        while (delivered < sys.callbacks()) {
            ISystemContract.CallbackConfiguration_V_1_0 memory c = sys.callbackAt(delivered++);
            assertEq(c.chainId, ORIGIN, "callback chain");
            assertEq(c.recipient, address(executor), "callback recipient");
            vm.recordLogs();
            vm.prank(PROXY);
            (bool ok, bytes memory ret) =
                c.recipient.call{ gas: c.gasLimit }(Relay.inject(c.payload, address(rc)));
            assertTrue(ok, string(ret));
            relayed++;
            _forwardLogs(address(executor));
        }
    }

    /// @dev Deliver recorded logs emitted by `emitter` to react(), as subscriptions would.
    function _forwardLogs(address emitter) internal {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].emitter != emitter) continue;
            IReactive.LogRecord memory l;
            l.chainId = ORIGIN;
            l.contractAddress = emitter;
            l.topic0 = uint256(logs[i].topics[0]);
            if (logs[i].topics.length > 1) l.topic1 = uint256(logs[i].topics[1]);
            if (logs[i].topics.length > 2) l.topic2 = uint256(logs[i].topics[2]);
            if (logs[i].topics.length > 3) l.topic3 = uint256(logs[i].topics[3]);
            l.data = logs[i].data;
            _react(l);
        }
    }

    function _cronTick() internal {
        IReactive.LogRecord memory l;
        l.chainId = block.chainid;
        l.contractAddress = CRON_SOURCE;
        l.topic0 = CRON1000;
        _react(l);
    }
}
