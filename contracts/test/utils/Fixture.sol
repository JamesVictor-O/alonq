// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Test, Vm } from "forge-std/Test.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { IReactive } from "reactive-lib/interfaces/IReactive.sol";
import { ISystemContract } from "reactive-lib/interfaces/ISystemContract.sol";
import { IPayable } from "reactive-lib/interfaces/IPayable.sol";
import { AlonqReactive } from "../../src/AlonqReactive.sol";
import { AlonqExecutor } from "../../src/AlonqExecutor.sol";
import { AlonqVault } from "../../src/AlonqVault.sol";
import { AlonqVaultFactory } from "../../src/AlonqVaultFactory.sol";
import { AlonqConfig } from "../../src/AlonqConfig.sol";
import { TokenRegistry } from "../../src/TokenRegistry.sol";
import { LeaderRegistry } from "../../src/LeaderRegistry.sol";
import { EligibilityRegistry } from "../../src/EligibilityRegistry.sol";
import { Rules, LeaderTrade } from "../../src/libraries/AlonqTypes.sol";
import { AlonqGas } from "../../src/libraries/AlonqGas.sol";
import { ISwapAdapter } from "../../src/interfaces/ISwapAdapter.sol";
import { IAggregatorV3 } from "../../src/interfaces/IAggregatorV3.sol";
import { MockERC20 } from "../../src/dev/MockERC20.sol";
import { MockStockToken } from "../../src/dev/MockStockToken.sol";
import { MockFeed } from "../../src/dev/MockFeed.sol";
import { MockAdapter } from "../../src/dev/MockAdapter.sol";
import { MockSystem, Relay } from "./MockSystem.sol";

/// @notice The whole ALONQ system on one local chain, wired as the deploy script wires it, plus helpers
/// that play Reactive Network's part: deliver origin logs to react(), relay requested callbacks through
/// the proxy, and forward executor events back to the reactive contract.
abstract contract Fixture is Test {
    address internal constant SYSTEM = 0x8888888888888888888888888888888888888888;
    address internal constant PROXY = 0x476F44b11F5C942c58f4c8E3d0300E5710743585;
    address internal constant CRON_SOURCE = 0x0000000000000000000000000000000000fffFfF;
    uint256 internal constant CRON = 0xe20b31294d84c3661ddc8f423abb9c70310d0cf172aa2714ead78029b325e3f4;
    uint256 internal constant ORIGIN = 4663;
    uint256 internal constant TRANSFER = uint256(keccak256("Transfer(address,address,uint256)"));
    uint32 internal constant TERMS = 1;

    uint256 internal constant NVDA_PRICE = 181.4e6; // USDG per NVDA
    uint256 internal constant TSLA_PRICE = 412.1e6;

    MockSystem internal sys;
    MockERC20 internal usdg;
    MockERC20 internal weth;
    MockStockToken internal nvda;
    MockStockToken internal tsla;
    MockFeed internal nvdaFeed;
    MockFeed internal tslaFeed;
    MockFeed internal sequencer;
    MockAdapter internal adapter;
    TokenRegistry internal registry;
    AlonqConfig internal config;
    EligibilityRegistry internal eligibility;
    LeaderRegistry internal leaders;
    AlonqExecutor internal executor;
    AlonqVaultFactory internal factory;
    AlonqReactive internal rc;

    // Trading venues on the origin chain: where a leader's tokens come from in a buy, go to in a sell.
    address internal poolManager = makeAddr("uniswapV4PoolManager");
    address internal universalRouter = makeAddr("universalRouter");
    address internal rialto = makeAddr("rialto");

    address internal leader = makeAddr("leader");
    address internal stranger = makeAddr("stranger");
    uint256 internal delivered; // callbacks already relayed
    uint256 internal originLogs; // origin logs made so far: each gets its own log index
    bytes32 internal constant ORIGIN_TX = keccak256("leader tx");

    function setUp() public virtual {
        vm.warp(1_000_000);
        vm.roll(100);
        vm.etch(SYSTEM, type(MockSystem).runtimeCode);
        sys = MockSystem(payable(SYSTEM));
        vm.etch(PROXY, type(MockSystem).runtimeCode); // the callback proxy: tracks the executor's debt

        usdg = new MockERC20("USD Global (mock)", "USDG", 6);
        weth = new MockERC20("Wrapped Ether (mock)", "WETH", 18);
        nvda = new MockStockToken("NVIDIA (mock)", "NVDA");
        tsla = new MockStockToken("Tesla (mock)", "TSLA");
        nvdaFeed = new MockFeed(8, 181.4e8);
        tslaFeed = new MockFeed(8, 412.1e8);
        sequencer = new MockFeed(0, 0);
        sequencer.setAt(0, block.timestamp - 2 days); // up for two days

        adapter = new MockAdapter(IERC20(address(usdg)));
        adapter.setPoolPrice(address(nvda), NVDA_PRICE);
        adapter.setPoolPrice(address(tsla), TSLA_PRICE);
        usdg.mint(address(adapter), 10_000_000e6);
        nvda.mint(address(adapter), 100_000e18);
        tsla.mint(address(adapter), 100_000e18);

        TokenRegistry.Seed[] memory seeds = new TokenRegistry.Seed[](2);
        seeds[0] = TokenRegistry.Seed(address(nvda), nvdaFeed, 1 hours);
        seeds[1] = TokenRegistry.Seed(address(tsla), tslaFeed, 1 hours);
        registry = new TokenRegistry(address(this), IERC20Metadata(address(usdg)), seeds);
        config = new AlonqConfig(address(this), IAggregatorV3(address(sequencer)));
        bytes2[] memory blocked = new bytes2[](2);
        (blocked[0], blocked[1]) = (bytes2("US"), bytes2("KP"));
        eligibility = new EligibilityRegistry(address(this), TERMS, blocked);
        leaders = new LeaderRegistry();

        // Executor and reactive contract each need the other's address: predict the reactive one.
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 2);
        executor = new AlonqExecutor(IPayable(payable(PROXY)), predicted, registry, leaders);
        factory =
            new AlonqVaultFactory(executor, registry, config, eligibility, IERC20(address(usdg)), adapter);
        address[] memory tokens = new address[](2);
        (tokens[0], tokens[1]) = (address(nvda), address(tsla));
        address[] memory venues = new address[](3);
        (venues[0], venues[1], venues[2]) = (poolManager, universalRouter, rialto);
        rc = new AlonqReactive(
            ORIGIN, address(executor), tokens, venues, AlonqGas.MAX_COPY_BATCH, CRON_SOURCE, CRON
        );
        assertEq(address(rc), predicted, "reactive address prediction");
        executor.setFactory(address(factory));
        vm.deal(address(executor), 1 ether);

        vm.prank(leader);
        leaders.list("Ada", "@ada", 0);
    }

    // ------------------------------------------------------------------------------------- rules

    /// @dev Balanced: copy 10% up to $25, 40% per stock, 1% weekday / 2% off-hours guard, $5 minimum.
    function _rules() internal pure returns (Rules memory) {
        return Rules({
            copyBps: 1000,
            maxPerStockBps: 4000,
            weekdayGuardBps: 100,
            offHoursGuardBps: 200,
            followSells: true,
            maxPerTradeUsd: 25e6,
            stopLossFloorUsd: 0,
            minTradeUsd: 5e6,
            minLeaderTradeUsd: 0
        });
    }

    // ------------------------------------------------------------------------------- eligibility

    function _attestation(address wallet, uint256 pk) internal view returns (bytes memory) {
        EligibilityRegistry.Attestation memory a = EligibilityRegistry.Attestation({
            wallet: wallet,
            country: bytes2("DE"),
            notUSPerson: true,
            termsVersion: TERMS,
            issuedAt: uint64(block.timestamp)
        });
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, eligibility.digest(a));
        return abi.encode(a, abi.encodePacked(r, s, v));
    }

    // ------------------------------------------------------------------------------------ vaults

    function _newVault(string memory name, uint256 deposit, Rules memory r)
        internal
        returns (AlonqVault vault)
    {
        (address owner, uint256 pk) = makeAddrAndKey(name);
        usdg.mint(owner, deposit);
        bytes memory att = _attestation(owner, pk);
        vm.recordLogs();
        vm.startPrank(owner);
        usdg.approve(address(factory), deposit);
        vault = AlonqVault(factory.createVault(leader, r, deposit, att));
        vm.stopPrank();
        _forwardLogs(address(executor)); // FollowerCountChanged → reactive (subscribes on the first)
    }

    function _vaults(uint256 n) internal returns (AlonqVault[] memory out) {
        out = new AlonqVault[](n);
        for (uint256 i; i < n; i++) {
            out[i] = _newVault(string.concat("follower", vm.toString(i)), 100e6, _rules());
        }
    }

    // ----------------------------------------------------------------- playing Reactive Network

    /// @dev An ERC-20 Transfer on the origin chain, as Reactive delivers it to react().
    function _transferLog(address token, address from, address to, uint256 amount)
        internal
        returns (IReactive.LogRecord memory l)
    {
        l.chainId = ORIGIN;
        l.contractAddress = token;
        l.topic0 = TRANSFER;
        l.topic1 = uint256(uint160(from));
        l.topic2 = uint256(uint160(to));
        l.data = abi.encode(amount);
        l.txHash = uint256(ORIGIN_TX);
        l.blockNumber = block.number;
        l.logIndex = ++originLogs; // every log is its own trade, as on a real chain
    }

    function _react(IReactive.LogRecord memory l) internal {
        vm.prank(SYSTEM);
        rc.react(l);
    }

    /// @dev The leader buys `amount` of `token` from `venue` (balances move, and Reactive sees it).
    function _leaderBuys(address token, uint256 amount, address venue) internal {
        MockERC20(token).mint(leader, amount);
        _react(_transferLog(token, venue, leader, amount));
    }

    function _leaderBuys(address token, uint256 amount) internal {
        _leaderBuys(token, amount, poolManager);
    }

    /// @dev The leader sells `amount` of `token` to `venue`.
    function _leaderSells(address token, uint256 amount, address venue) internal {
        vm.prank(leader);
        assertTrue(IERC20(token).transfer(venue, amount));
        _react(_transferLog(token, leader, venue, amount));
    }

    function _leaderSells(address token, uint256 amount) internal {
        _leaderSells(token, amount, poolManager);
    }

    /// @dev A trade as the executor receives it.
    function _trade(address token, bool isBuy, uint256 amount, uint256 id)
        internal
        view
        returns (LeaderTrade memory)
    {
        return LeaderTrade({
            tradeId: id,
            leader: leader,
            token: token,
            isBuy: isBuy,
            amount: amount,
            originTx: ORIGIN_TX,
            originBlock: block.number,
            fraction: 0,
            originLogIndex: id
        });
    }

    /// @dev Relay every callback requested since the last relay, as the proxy would, with the requested gas.
    /// Executor events emitted along the way are forwarded to react(), which can request more callbacks.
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
        l.topic0 = CRON;
        _react(l);
    }

    /// @dev Move time and keep the feeds' last update where it was (a held price), or refresh them.
    function _warp(uint256 secs, bool refreshFeeds) internal {
        vm.warp(block.timestamp + secs);
        vm.roll(block.number + secs / 2);
        if (refreshFeeds) {
            nvdaFeed.set(nvdaFeed.answer());
            tslaFeed.set(tslaFeed.answer());
        }
    }
}
