// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { console } from "forge-std/Test.sol";
import { IReactive } from "reactive-lib/interfaces/IReactive.sol";
import { AlonqReactive } from "../src/AlonqReactive.sol";
import { LeaderTrade } from "../src/libraries/AlonqTypes.sol";
import { Fixture } from "./utils/Fixture.sol";

/// @notice Real Robinhood Chain transactions replayed through the copy engine's trade rule. test/fixtures/
/// robinhood-trades.json (`pnpm trade-fixtures`) holds real receipts' Stock Token Transfers and PoolManager Swaps, in
/// order, and the ground truth from balance changes alone (the trader, direction and amount). Each transaction runs
/// through a fresh AlonqReactive with that token's real pools registered and the trader followed.
contract TradeReplayTest is Fixture {
    address internal constant PM = 0x8366a39CC670B4001A1121B8F6A443A643e40951;

    struct PoolEntry {
        bytes32 id;
        bool tokenIs0;
    }

    /// @dev Fields in alphabetical order, as vm.parseJson decodes them.
    struct LogEntry {
        address emitter;
        string dataHex; // without 0x (see scripts/trade-fixtures.ts)
        string logIndex;
        bytes32[] topics;
    }

    struct Result {
        uint256 trades;
        uint256 total;
        bool rightWay;
    }

    function _replay(string memory json, string memory at) internal returns (Result memory r) {
        address token = vm.parseJsonAddress(json, string.concat(at, ".token"));
        address trader = vm.parseJsonAddress(json, string.concat(at, ".trader"));
        AlonqReactive r_ = _deploy(json, at, token);
        _follow(r_, trader);
        _feed(r_, json, at);
        r = _tally(
            r_,
            token,
            trader,
            vm.parseJsonBool(json, string.concat(at, ".isBuy")),
            vm.parseJsonBytes32(json, string.concat(at, ".txHash"))
        );
    }

    /// @dev A fresh copy engine knowing only this token and its real pools.
    function _deploy(string memory json, string memory at, address token)
        internal
        returns (AlonqReactive r_)
    {
        PoolEntry[] memory pools = abi.decode(vm.parseJson(json, string.concat(at, ".pools")), (PoolEntry[]));
        address[] memory toks = new address[](1);
        toks[0] = token;
        address[] memory venues = new address[](1);
        venues[0] = PM;
        r_ = new AlonqReactive(ORIGIN, address(executor), toks, venues, 4, address(0), 0);
        bytes32[] memory ids = new bytes32[](pools.length);
        address[] memory pt = new address[](pools.length);
        bool[] memory is0 = new bool[](pools.length);
        for (uint256 i; i < pools.length; i++) {
            (ids[i], pt[i], is0[i]) = (pools[i].id, token, pools[i].tokenIs0);
        }
        r_.setPools(PM, ids, pt, is0);
    }

    /// @dev The trader gets a follower: subscribed.
    function _follow(AlonqReactive r_, address trader) internal {
        IReactive.LogRecord memory f;
        f.chainId = ORIGIN;
        f.contractAddress = address(executor);
        f.topic0 = uint256(keccak256("FollowerCountChanged(address,uint256)"));
        f.topic1 = uint256(uint160(trader));
        f.data = abi.encode(uint256(1));
        vm.prank(SYSTEM);
        r_.react(f);
    }

    /// @dev The transaction's logs, in order, as Reactive delivers them.
    function _feed(AlonqReactive r_, string memory json, string memory at) internal {
        LogEntry[] memory logs = abi.decode(vm.parseJson(json, string.concat(at, ".logs")), (LogEntry[]));
        uint256 txHash = uint256(vm.parseJsonBytes32(json, string.concat(at, ".txHash")));
        uint256 blockNumber = vm.parseJsonUint(json, string.concat(at, ".block"));
        for (uint256 i; i < logs.length; i++) {
            IReactive.LogRecord memory l;
            l.chainId = ORIGIN;
            l.contractAddress = logs[i].emitter;
            l.topic0 = uint256(logs[i].topics[0]);
            if (logs[i].topics.length > 1) l.topic1 = uint256(logs[i].topics[1]);
            if (logs[i].topics.length > 2) l.topic2 = uint256(logs[i].topics[2]);
            if (logs[i].topics.length > 3) l.topic3 = uint256(logs[i].topics[3]);
            l.data = vm.parseBytes(string.concat("0x", logs[i].dataHex));
            l.txHash = txHash;
            l.blockNumber = blockNumber;
            l.logIndex = vm.parseUint(logs[i].logIndex);
            vm.prank(SYSTEM);
            r_.react(l);
        }
    }

    function _tally(AlonqReactive r_, address token, address trader, bool isBuy, bytes32 txHash)
        internal
        view
        returns (Result memory r)
    {
        r.trades = r_.tradeId();
        r.rightWay = true;
        for (uint256 id = 1; id <= r.trades; id++) {
            LeaderTrade memory t = r_.trade(id);
            if (t.leader != trader || t.token != token || t.isBuy != isBuy || t.originTx != txHash) {
                r.rightWay = false;
            }
            r.total += t.amount;
        }
    }

    function test_realRobinhoodTransactions() public {
        string memory json = vm.readFile("./test/fixtures/robinhood-trades.json");
        uint256 n = vm.parseJsonUint(json, ".count");
        assertGt(n, 0, "no fixtures: run pnpm trade-fixtures");
        uint256 exact;
        uint256 missed;
        uint256 under;
        for (uint256 i; i < n; i++) {
            string memory at = string.concat(".fixtures[", vm.toString(i), "]");
            uint256 expected = vm.parseJsonUint(json, string.concat(at, ".amount"));
            Result memory r = _replay(json, at);
            // Safety, for every real transaction: never the wrong trader, token or direction, never more than moved.
            assertTrue(r.rightWay, string.concat("wrong trader, token or direction: ", at));
            assertLe(r.total, expected, string.concat("copied more than the trader's balance changed: ", at));
            if (r.total == expected) exact++;
            else if (r.trades == 0) missed++;
            else under++;
            if (r.total != expected) {
                console.log(
                    string.concat("not exact ", at, " ", vm.parseJsonString(json, string.concat(at, ".kind")))
                );
                console.log("  expected / reported", expected, r.total);
            }
        }
        console.log("real transactions replayed", n);
        console.log("  exact (trader, direction and amount)", exact);
        console.log("  not copied (skipped)", missed);
        console.log("  copied smaller than the balance change", under);
        // On the fixtures of 30 Nov 2026: 33 of 40 exact; the rest copied less or not at all, never more or the wrong
        // way (swaps in pools not in config/robinhood-pools.json; solver settlements where only part of the trade went
        // through a pool; a dust transfer). A regression guard on the rate:
        assertGe(exact * 100, n * 80, "at least 80% of real transactions identified exactly");
    }
}
