// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import { ReentrancyGuard } from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import { EnumerableSet } from "@openzeppelin/contracts/utils/structs/EnumerableSet.sol";
import {
    Rules,
    RulesLib,
    Mode,
    Outcome,
    SkipReason,
    GuardMode,
    LeaderTrade,
    AssetStatus
} from "./libraries/AlonqTypes.sol";
import { PriceGuard } from "./libraries/PriceGuard.sol";
import { TokenRegistry } from "./TokenRegistry.sol";
import { AlonqConfig } from "./AlonqConfig.sol";
import { ISwapAdapter } from "./interfaces/ISwapAdapter.sol";

/// @notice The executor functions a vault calls to keep the executor's follower lists in sync.
interface IFollowerRegistry {
    function addFollower(address leader) external;
    function removeFollower(address leader) external;
}

/// @title AlonqVault
/// @notice One per follower, deployed as a minimal proxy by AlonqVaultFactory. Holds the follower's USDG and
/// Stock Tokens; only ever trades USDG <-> official Stock Tokens through the swap adapter, whose output comes
/// back here. Only the owner can withdraw. Only the executor can trade, and only through the checks here:
/// sequencer up, no corporate action, a sane feed price, a LIVE or HELD guard enforced inside the swap
/// (minOut), and the owner's sizing rules. Executor calls never revert: refusals are Skipped events.
/// @dev Protocol settings are immutables of the implementation, shared by every clone.
contract AlonqVault is ReentrancyGuard {
    using SafeERC20 for IERC20;
    using EnumerableSet for EnumerableSet.AddressSet;

    uint256 internal constant BPS = 10_000;
    uint256 internal constant WAD = 1e18;
    /// @notice Gas a sale attempt may need: price checks plus a real Uniswap v4 sale (~291k per vault measured on a
    /// Robinhood fork), with a margin. Sale loops stop before an attempt when less is left, so a capped call (the
    /// sweep gives each vault AlonqExecutor.SWEEP_VAULT_GAS, 1.5M; a copy 450k) ends cleanly and keeps what it did, such as a triggered stop-loss, instead
    /// of running out of gas and reverting it.
    uint256 internal constant SALE_GAS = 350_000;

    // ------------------------------------------------------------- protocol (implementation immutables)
    address public immutable FACTORY;
    address public immutable EXECUTOR;
    TokenRegistry public immutable REGISTRY;
    AlonqConfig public immutable CONFIG;
    IERC20 public immutable USDG;
    ISwapAdapter public immutable ADAPTER;

    // ------------------------------------------------------------------------- follower (clone storage)
    address public owner;
    address public leader;
    Rules internal _rules;
    Mode public mode;
    bool public stopped;
    uint256 public netDeposits;
    bool private initialized;
    EnumerableSet.AddressSet internal held;
    /// @notice Tokens still to sell to match the leader: what earlier copied sells couldn't sell (guard,
    /// stale price, under the minimum). The next sell of that token, or the cron sweep (`maintain`), sells
    /// it. The rest of the position (balance − owed) is what follows the leader's next sell.
    mapping(address token => uint256) public owed;
    /// @dev Where the next sale loop starts among held tokens, so a loop that stops for gas resumes there and
    /// every token is reached across calls.
    uint256 internal saleCursor;

    /// @notice Rolling 24-hour limits on what copies can do, whatever the callbacks claim: a ceiling on the damage a
    /// compromised callback path could do by sending many valid-looking trades. Each limit is a bucket that refills
    /// continuously over 24 hours (no reset at midnight to burst through). Only successful copies use it.
    struct Limits {
        uint128 dailyBuyUsd; // USDG spent on copied buys, across all tokens
        uint32 dailyCopies; // copied buys and sells (stop-loss and sweep sales don't count: they open nothing)
    }

    Limits internal _limits;
    uint128 internal buyUsed; // USDG, as of buyAt
    uint64 internal buyAt;
    uint128 internal copyUsed; // copies × 1e18, as of copyAt
    uint64 internal copyAt;

    /// @notice The price a copy is checked against, and which guard applies.
    struct Px {
        uint256 price; // USDG units per whole token (feed price; already includes the uiMultiplier)
        uint8 decimals;
        GuardMode mode;
        uint16 guardBps;
    }

    /// @dev One attempt to sell what's owed in a token.
    struct Sale {
        SkipReason why; // None: sold
        uint256 amount; // tokens sold
        uint256 out; // USDG received
        Px px;
        uint256 deviation; // PriceGuard skips: how far the pool was from the feed
        bool emptied; // the vault holds none of it now
    }

    event Initialized(address indexed owner, address indexed leader, uint256 deposit);
    event Followed(address indexed leader);
    event Unfollowed(address indexed leader);
    event RulesUpdated(Rules rules);
    event LimitsUpdated(uint256 dailyBuyUsd, uint256 dailyCopies);
    event Paused(Mode mode);
    event Resumed();
    event Deposited(uint256 amount);
    event Withdrawn(address indexed token, uint256 amount);
    event Closed(uint256 usdgOut);
    /// @param latencyBlocks Blocks between the leader's trade and this copy (origin and destination share a chain).
    event Copied(
        uint256 indexed tradeId,
        address indexed leader,
        address indexed token,
        bool isBuy,
        uint256 usdgAmount,
        uint256 tokenAmount,
        uint256 feedPrice,
        GuardMode guardMode,
        uint256 latencyBlocks,
        bytes32 originTx
    );
    /// @param guardBps The guard that applied (PriceGuard skips); deviationBps how far the pool was from the
    /// feed price against the follower, when the venue reported it.
    event Skipped(
        uint256 indexed tradeId,
        address indexed leader,
        address indexed token,
        bool isBuy,
        SkipReason reason,
        GuardMode guardMode,
        uint256 guardBps,
        uint256 deviationBps,
        bytes32 originTx
    );
    event StopLossTriggered(uint256 value, uint256 floor);
    /// @notice A sell left `amount` of `token` still to sell (0 once it's done).
    event SellOwed(address indexed token, uint256 amount);
    /// @notice closeAndWithdraw couldn't sell or send `token` (paused or otherwise immovable): it stays here,
    /// and the owner can withdraw it once it can move.
    event WithdrawFailed(address indexed token, uint256 amount);
    /// @notice The sweep sold tokens an earlier copied sell couldn't.
    event SellCaughtUp(address indexed token, uint256 tokenAmount, uint256 usdgAmount, uint256 feedPrice);
    event FeeCharged(uint256 indexed tradeId, address indexed recipient, uint256 amount);

    error NotOwner();
    error NotExecutor();
    error NotFactory();
    error AlreadyInitialized();
    error InvalidLimits();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyExecutor() {
        if (msg.sender != EXECUTOR) revert NotExecutor();
        _;
    }

    constructor(
        address factory_,
        address executor_,
        TokenRegistry registry_,
        AlonqConfig config_,
        IERC20 usdg_,
        ISwapAdapter adapter_
    ) {
        (FACTORY, EXECUTOR, REGISTRY, CONFIG, USDG, ADAPTER) =
            (factory_, executor_, registry_, config_, usdg_, adapter_);
        initialized = true; // the implementation itself can never be initialized
    }

    /// @notice Called once by the factory, in the transaction that deployed the clone and funded it.
    function initialize(address owner_, address leader_, Rules calldata rules_, uint256 deposited) external {
        if (msg.sender != FACTORY) revert NotFactory();
        if (initialized) revert AlreadyInitialized();
        initialized = true;
        RulesLib.validate(rules_);
        (owner, _rules, netDeposits) = (owner_, rules_, deposited);
        emit Initialized(owner_, leader_, deposited);
        emit RulesUpdated(rules_);
        // Defaults: five maximum-size buys and twenty copies a day. The owner can change them any time.
        uint256 daily = uint256(rules_.maxPerTradeUsd) * 5;
        _setLimits(daily > type(uint128).max ? type(uint128).max : daily, 20);
        if (leader_ != address(0)) _follow(leader_);
    }

    // ============================================================================================ owner

    function deposit(uint256 amount) external onlyOwner nonReentrant {
        USDG.safeTransferFrom(msg.sender, address(this), amount);
        netDeposits += amount;
        emit Deposited(amount);
    }

    /// @notice Withdraw any token, any time, to the owner. The ONLY way funds leave a vault, apart from the
    /// capped per-copy fee (AlonqConfig.MAX_FEE) and closeAndWithdraw (also to the owner).
    function withdraw(IERC20 token, uint256 amount) external onlyOwner nonReentrant {
        if (address(token) == address(USDG)) netDeposits = amount > netDeposits ? 0 : netDeposits - amount;
        uint256 o = owed[address(token)];
        if (o > 0) {
            // What's still owed shrinks with the position: the owner took the same share of both.
            uint256 bal = token.balanceOf(address(this));
            o = amount >= bal ? 0 : o * (bal - amount) / bal;
            owed[address(token)] = o;
            emit SellOwed(address(token), o);
        }
        token.safeTransfer(owner, amount);
        if (held.contains(address(token)) && token.balanceOf(address(this)) == 0) {
            held.remove(address(token));
        }
        emit Withdrawn(address(token), amount);
    }

    /// @notice Sell every position to USDG (within the guard) and send everything to the owner. A position that
    /// can't be sold right now (stale price, guard) goes to the owner as tokens instead; one that can't move at
    /// all (a paused token) stays in the vault (WithdrawFailed) and the rest is still withdrawn.
    function closeAndWithdraw() external onlyOwner nonReentrant {
        if (leader != address(0)) _unfollow();
        mode = Mode.Paused;
        emit Paused(Mode.Paused);
        address[] memory tokens = held.values();
        for (uint256 i; i < tokens.length; i++) {
            IERC20 t = IERC20(tokens[i]);
            delete owed[tokens[i]];
            if (!_sellAll(tokens[i])) {
                uint256 left = t.balanceOf(address(this));
                if (left > 0) {
                    // Not forced: a token that refuses the transfer stays here, with its own restriction intact.
                    if (!t.trySafeTransfer(owner, left)) {
                        emit WithdrawFailed(tokens[i], left);
                        continue; // still held
                    }
                    emit Withdrawn(tokens[i], left);
                }
            }
            held.remove(tokens[i]);
        }
        uint256 out = USDG.balanceOf(address(this));
        netDeposits = 0;
        if (out > 0) {
            USDG.safeTransfer(owner, out);
            emit Withdrawn(address(USDG), out);
        }
        emit Closed(out);
    }

    /// @notice The rolling 24-hour limits on copies (see `Limits`). Owner only; usage so far carries over.
    function setLimits(uint256 dailyBuyUsd, uint256 dailyCopies) external onlyOwner {
        _setLimits(dailyBuyUsd, dailyCopies);
    }

    /// @notice The limits, and what's left of each right now (buys in USDG, copies whole).
    function limits() external view returns (Limits memory set, uint256 buyLeftUsd, uint256 copiesLeft) {
        set = _limits;
        buyLeftUsd = _buyLeft();
        copiesLeft = _copiesLeft() / WAD;
    }

    function setRules(Rules calldata rules_) external onlyOwner {
        RulesLib.validate(rules_);
        _rules = rules_;
        emit RulesUpdated(rules_);
    }

    /// @notice Follow a (different) leader. Also clears a triggered stop-loss.
    function follow(address leader_) external onlyOwner {
        if (leader != address(0)) _unfollow();
        stopped = false;
        _follow(leader_);
    }

    function unfollow() external onlyOwner {
        if (leader != address(0)) _unfollow();
    }

    /// @notice Active, SellsOnly ("pause": no new buys, sells and the stop-loss still apply) or Paused.
    function setMode(Mode mode_) external onlyOwner {
        mode = mode_;
        if (mode_ == Mode.Active) emit Resumed();
        else emit Paused(mode_);
    }

    // ========================================================================================= executor

    /// @notice Copy one leader trade. `valueOrFraction` is the leader's trade in USD (buys, at the feed
    /// price) or the fraction of their position they sold (sells, 1e18 = 100%). Never reverts.
    function copy(LeaderTrade calldata t, uint256 valueOrFraction)
        external
        onlyExecutor
        nonReentrant
        returns (Outcome outcome)
    {
        outcome = t.isBuy ? _copyBuy(t, valueOrFraction) : _copySell(t, valueOrFraction);
        _checkStopLoss();
    }

    /// @notice Enforce the stop-loss without a trade (AlonqExecutor.checkStopLoss, callable by anyone). Sells
    /// only when the vault is below its floor, and only into USDG held here. Retries unsold positions.
    function checkStop() external onlyExecutor nonReentrant returns (bool) {
        return _checkStopLoss();
    }

    /// @notice The cron sweep: the stop-loss, then one retry of a sell still owed (see `owed`), so a refused
    /// exit doesn't leave the follower holding what the leader sold. At most one swap per call; a token
    /// blocked before its swap (paused, price checks, under the minimum) doesn't hold up the others.
    function maintain() external onlyExecutor nonReentrant returns (bool) {
        if (_checkStopLoss()) return true;
        if (mode == Mode.Paused || !_rules.followSells) return false;
        uint256 n = held.length();
        uint256 start = n == 0 ? 0 : saleCursor % n;
        for (uint256 k; k < n; k++) {
            uint256 i = (start + k) % n;
            address token = held.at(i);
            if (owed[token] == 0) continue;
            if (gasleft() < SALE_GAS) {
                saleCursor = i; // out of budget: the next sweep starts here
                return false;
            }
            Sale memory s = _sellOwed(token);
            if (s.why == SkipReason.None) {
                emit SellCaughtUp(token, s.amount, s.out, s.px.price);
                if (s.emptied) held.remove(token);
                saleCursor = i + 1;
                return false;
            }
            // Still owed, by design under the minimum (already logged as SellOwed); anything else is shown.
            if (s.why != SkipReason.TooSmall) _skipSale(token, s.why, s.px, s.deviation);
            if (s.why == SkipReason.PriceGuard || s.why == SkipReason.ExecutionFailed) {
                saleCursor = i + 1; // a swap ran: one per call, and the next sweep tries the next token first
                return false;
            }
        }
        return false;
    }

    // ============================================================================================ views

    function rules() external view returns (Rules memory) {
        return _rules;
    }

    function positions() external view returns (address[] memory) {
        return held.values();
    }

    /// @notice USDG plus every position at its feed price (held prices still count, so a weekend doesn't
    /// zero the vault).
    function vaultValue() public view returns (uint256 value) {
        value = USDG.balanceOf(address(this));
        uint256 n = held.length();
        for (uint256 i; i < n; i++) {
            address t = held.at(i);
            (uint256 price, uint8 decimals) = REGISTRY.priceOf(t);
            value += PriceGuard.value(IERC20(t).balanceOf(address(this)), price, decimals);
        }
    }

    // ========================================================================================= internal

    function _copyBuy(LeaderTrade calldata t, uint256 leaderUsd) internal returns (Outcome) {
        if (stopped) return _skip(t, SkipReason.Stopped);
        if (mode != Mode.Active) return _skip(t, SkipReason.Paused);
        (SkipReason why, Px memory px) = _price(t.token, true);
        if (why != SkipReason.None) return _skip(t, why);

        uint256 size;
        (size, why) = _buySize(t.token, leaderUsd, px);
        if (why != SkipReason.None) return _skip(t, why);
        // The rolling limits: a smaller buy if that's what's left (and still above the minimum), else none.
        if (_copiesLeft() < WAD) return _skip(t, SkipReason.DailyLimit);
        uint256 left = _buyLeft();
        if (size > left) {
            if (left < _rules.minTradeUsd) return _skip(t, SkipReason.DailyLimit);
            size = left;
        }

        uint256 minOut = PriceGuard.minTokensOut(size, px.price, px.decimals, px.guardBps);
        uint256 refOut = PriceGuard.minTokensOut(size, px.price, px.decimals, 0);
        (bool ok, uint256 out, SkipReason failed, uint256 deviation) =
            _swap(true, t.token, size, minOut, refOut);
        if (!ok) return _skipGuard(t, failed, px, deviation);

        held.add(t.token);
        _useLimits(size); // only now: a failed swap uses nothing
        _fee(t.tradeId);
        _copied(t, size, out, px);
        return Outcome.Copied;
    }

    /// @dev Buy size = min(leaderUsd × copyBps, maxPerTradeUsd, room under the per-stock cap, cash less the
    /// fee). Under minTradeUsd the copy is skipped, naming the constraint that made it too small.
    function _buySize(address token, uint256 leaderUsd, Px memory px)
        internal
        view
        returns (uint256 size, SkipReason why)
    {
        Rules memory r = _rules;
        // A filter for leaders who make many tiny trades. Buys only: a leader's small sell is still followed out.
        if (leaderUsd < r.minLeaderTradeUsd) return (0, SkipReason.LeaderTradeSmall);
        size = leaderUsd * r.copyBps / BPS;
        if (size < r.minTradeUsd) return (0, SkipReason.TooSmall);
        if (size > r.maxPerTradeUsd) {
            size = r.maxPerTradeUsd;
            if (size < r.minTradeUsd) return (0, SkipReason.PerTradeCap);
        }
        uint256 cap = vaultValue() * r.maxPerStockBps / BPS;
        uint256 inStock = PriceGuard.value(IERC20(token).balanceOf(address(this)), px.price, px.decimals);
        uint256 room = cap > inStock ? cap - inStock : 0;
        if (size > room) {
            size = room;
            if (size < r.minTradeUsd) return (0, SkipReason.StockLimit);
        }
        (uint256 fee,) = CONFIG.fee();
        uint256 cash = USDG.balanceOf(address(this));
        uint256 spendable = cash > fee ? cash - fee : 0;
        if (size > spendable) {
            size = spendable;
            if (size < r.minTradeUsd) return (0, SkipReason.NoCash);
        }
    }

    function _copySell(LeaderTrade calldata t, uint256 fractionWad) internal returns (Outcome) {
        if (stopped) return _skip(t, SkipReason.Stopped);
        if (mode == Mode.Paused) return _skip(t, SkipReason.Paused);
        if (!_rules.followSells) return _skip(t, SkipReason.SellsOff);
        uint256 bal = IERC20(t.token).balanceOf(address(this));
        if (bal == 0) {
            delete owed[t.token];
            return _skip(t, SkipReason.NotHeld);
        }

        // The same share of the position the leader sold, of the part still in step with the leader, on top
        // of anything earlier sells couldn't sell. Raw balances: a uiMultiplier change moves the displayed
        // shares, not these amounts, so the fraction is unaffected.
        if (fractionWad > WAD) fractionWad = WAD;
        uint256 o = owed[t.token];
        if (o > bal) o = bal;
        o += (bal - o) * fractionWad / WAD;
        owed[t.token] = o;
        // Over the copy limit: still owed, and the sweep sells it (sweep sales open nothing, so they don't count).
        if (_copiesLeft() < WAD) {
            emit SellOwed(t.token, o);
            return _skip(t, SkipReason.DailyLimit);
        }

        Sale memory s = _sellOwed(t.token);
        if (s.why != SkipReason.None) {
            emit SellOwed(t.token, o);
            if (s.why == SkipReason.PriceGuard || s.why == SkipReason.ExecutionFailed) {
                return _skipGuard(t, s.why, s.px, s.deviation);
            }
            return _skip(t, s.why);
        }
        if (s.emptied) held.remove(t.token);
        _useLimits(0);
        _fee(t.tradeId);
        _copied(t, s.out, s.amount, s.px);
        return Outcome.Copied;
    }

    // ------------------------------------------------------------------------- rolling limits

    function _setLimits(uint256 dailyBuyUsd, uint256 dailyCopies) internal {
        if (
            dailyBuyUsd == 0 || dailyBuyUsd > type(uint128).max || dailyCopies == 0
                || dailyCopies > type(uint32).max
        ) {
            revert InvalidLimits();
        }
        // casting is safe: both checked above
        // forge-lint: disable-next-line(unsafe-typecast)
        _limits = Limits(uint128(dailyBuyUsd), uint32(dailyCopies));
        emit LimitsUpdated(dailyBuyUsd, dailyCopies);
    }

    /// @dev What a bucket holds now: its level at `at`, less what has drained since (the whole capacity per 24h).
    function _level(uint256 used, uint256 at, uint256 capacity) internal view returns (uint256) {
        uint256 drained = (block.timestamp - at) * capacity / 1 days;
        return used > drained ? used - drained : 0;
    }

    function _buyLeft() internal view returns (uint256) {
        uint256 cap = _limits.dailyBuyUsd;
        uint256 level = _level(buyUsed, buyAt, cap);
        return cap > level ? cap - level : 0;
    }

    function _copiesLeft() internal view returns (uint256) {
        uint256 cap = uint256(_limits.dailyCopies) * WAD;
        uint256 level = _level(copyUsed, copyAt, cap);
        return cap > level ? cap - level : 0;
    }

    /// @dev A successful copy: one copy, and `usd` of buying.
    function _useLimits(uint256 usd) internal {
        uint256 copies = _level(copyUsed, copyAt, uint256(_limits.dailyCopies) * WAD) + WAD;
        // casting is safe: a level never exceeds its capacity plus one copy, far below 2^128
        // forge-lint: disable-next-line(unsafe-typecast)
        (copyUsed, copyAt) = (uint128(copies), uint64(block.timestamp));
        if (usd > 0) {
            uint256 bought = _level(buyUsed, buyAt, _limits.dailyBuyUsd) + usd;
            // forge-lint: disable-next-line(unsafe-typecast)
            (buyUsed, buyAt) = (uint128(bought), uint64(block.timestamp));
        }
    }

    /// @dev Sell what's owed in `token` within the guard: all of it when what would be left is worth less
    /// than the minimum trade, nothing (TooSmall, still owed) when what's owed is. Clears `owed` on success.
    function _sellOwed(address token) internal returns (Sale memory s) {
        uint256 bal = IERC20(token).balanceOf(address(this));
        uint256 amount = owed[token];
        if (amount > bal) amount = bal;
        (s.why, s.px) = _price(token, false);
        if (s.why != SkipReason.None) return s;

        uint256 min = _rules.minTradeUsd;
        if (PriceGuard.value(bal - amount, s.px.price, s.px.decimals) < min) {
            amount = bal; // don't leave dust under the minimum trade
        } else if (PriceGuard.value(amount, s.px.price, s.px.decimals) < min) {
            s.why = SkipReason.TooSmall;
            return s;
        }

        uint256 minOut = PriceGuard.minUsdOut(amount, s.px.price, s.px.decimals, s.px.guardBps);
        uint256 refOut = PriceGuard.minUsdOut(amount, s.px.price, s.px.decimals, 0);
        bool ok;
        (ok, s.out, s.why, s.deviation) = _swap(false, token, amount, minOut, refOut);
        if (!ok) return s;
        s.amount = amount;
        delete owed[token];
        s.emptied = IERC20(token).balanceOf(address(this)) == 0;
    }

    /// @dev The Trade Guard, in a fixed order so a skip reason says which checks passed:
    ///   1. Token identity    buys: on the official list (a delisted token can still be sold)
    ///   2. Asset state       the token itself isn't paused; buys: not CLOSING_ONLY / HALTED, monitor fresh
    ///   3. Reference price   sequencer up, oracle not paused, no multiplier change, a sane price, LIVE or HELD
    ///   4. Follower rules    sizing, per-trade cap, stock limit, cash (_buySize; sells: minimum trade)
    ///   5. Execution price   the pool within the guard, enforced inside the swap (minOut)
    /// Restrictions never block a sell: the follower can always follow the leader out, or exit, when the
    /// token can move and the price checks pass.
    function _price(address token, bool isBuy) internal view returns (SkipReason, Px memory px) {
        TokenRegistry.Quote memory q = REGISTRY.quote(token);
        // 1. Token identity
        if (isBuy && !q.active) return (SkipReason.NotListed, px);
        // 2. Asset state
        if (q.tokenPaused) return (SkipReason.TokenPaused, px);
        if (isBuy) {
            if (q.status == AssetStatus.Halted) return (SkipReason.Halted, px);
            if (q.status == AssetStatus.ClosingOnly) return (SkipReason.ClosingOnly, px);
            if (q.monitorStale) return (SkipReason.MonitorStale, px);
        }
        // 3. Reference price
        if (!CONFIG.sequencerUp()) return (SkipReason.SequencerDown, px);
        if (q.oraclePaused) return (SkipReason.CorporateAction, px);
        if (q.multiplierChange) return (SkipReason.MultiplierChange, px);
        if (q.price == 0) return (SkipReason.BadPrice, px);
        (bool ok, GuardMode m) = PriceGuard.mode(
            block.timestamp - q.updatedAt,
            q.liveStaleness,
            CONFIG.maxHeldAge(),
            PriceGuard.weekendClosed(block.timestamp)
        );
        if (!ok) return (SkipReason.StalePrice, px);
        px = Px({
            price: q.price,
            decimals: q.decimals,
            mode: m,
            guardBps: m == GuardMode.Live ? _rules.weekdayGuardBps : _rules.offHoursGuardBps
        });
        return (SkipReason.None, px);
    }

    /// @dev Exact approval in, balance check out, approval reset. Never reverts. A venue below `minOut`
    /// reverts with GuardExceeded(out): that's a PriceGuard skip, with how far it was from `refOut`.
    function _swap(bool isBuy, address token, uint256 amountIn, uint256 minOut, uint256 refOut)
        internal
        returns (bool ok, uint256 out, SkipReason why, uint256 deviation)
    {
        IERC20 tokenIn = isBuy ? USDG : IERC20(token);
        IERC20 tokenOut = isBuy ? IERC20(token) : USDG;
        uint256 before = tokenOut.balanceOf(address(this));
        tokenIn.forceApprove(address(ADAPTER), amountIn);
        // A plain call, so any revert (including GuardExceeded's data) comes back here instead of bubbling up.
        (bool called, bytes memory err) = address(ADAPTER)
            .call(
                isBuy
                    ? abi.encodeCall(ISwapAdapter.buy, (token, amountIn, minOut))
                    : abi.encodeCall(ISwapAdapter.sell, (token, amountIn, minOut))
            );
        tokenIn.forceApprove(address(ADAPTER), 0);

        if (called) {
            out = tokenOut.balanceOf(address(this)) - before;
            // Never trust the adapter's own check alone.
            if (out >= minOut) return (true, out, SkipReason.None, 0);
            return (false, out, SkipReason.PriceGuard, PriceGuard.deviationBps(refOut, out));
        }
        // Truncating to bytes4 is intended: it reads the custom error's selector.
        // forge-lint: disable-next-line(unsafe-typecast)
        if (err.length == 36 && bytes4(err) == ISwapAdapter.GuardExceeded.selector) {
            uint256 venueOut;
            assembly {
                venueOut := mload(add(err, 36))
            }
            return (false, 0, SkipReason.PriceGuard, PriceGuard.deviationBps(refOut, venueOut));
        }
        return (false, 0, SkipReason.ExecutionFailed, 0);
    }

    /// @dev Stop-loss: below the floor, stop copying and sell everything to USDG. Positions that can't be sold
    /// yet (guard, stale price) stay and are retried on the next check.
    function _checkStopLoss() internal returns (bool) {
        if (!stopped) {
            uint256 floor = _rules.stopLossFloorUsd;
            if (floor == 0) return false;
            uint256 value = vaultValue();
            if (value >= floor) return false;
            stopped = true;
            emit StopLossTriggered(value, floor);
        }
        // The trigger above is already recorded; each sale needs its own gas, and what doesn't fit is retried
        // (from where this stopped) on the next check or sweep.
        address[] memory tokens = held.values();
        uint256 n = tokens.length;
        uint256 start = n == 0 ? 0 : saleCursor % n;
        for (uint256 k; k < n; k++) {
            uint256 i = (start + k) % n;
            if (gasleft() < SALE_GAS) {
                saleCursor = i;
                return true;
            }
            if (_sellAll(tokens[i])) held.remove(tokens[i]);
        }
        return true;
    }

    /// @dev Sell this vault's whole position in `token` within the guard (stop-loss, close). Logged as a Copied
    /// sell with trade 0, or, when it can't run, a Skipped sell with trade 0 naming why.
    function _sellAll(address token) internal returns (bool sold) {
        uint256 bal = IERC20(token).balanceOf(address(this));
        if (bal == 0) return true;
        (SkipReason why, Px memory px) = _price(token, false);
        if (why != SkipReason.None) {
            _skipSale(token, why, px, 0);
            return false;
        }
        uint256 minOut = PriceGuard.minUsdOut(bal, px.price, px.decimals, px.guardBps);
        uint256 refOut = PriceGuard.minUsdOut(bal, px.price, px.decimals, 0);
        (bool ok, uint256 out, SkipReason failed, uint256 deviation) =
            _swap(false, token, bal, minOut, refOut);
        if (!ok) {
            _skipSale(token, failed, px, deviation);
            return false;
        }
        delete owed[token];
        emit Copied(0, leader, token, false, out, bal, px.price, px.mode, 0, bytes32(0));
        return true;
    }

    /// @dev The per-copy fee (AlonqConfig, at most $0.50) to the fee recipient. Copies only, never skips.
    function _fee(uint256 tradeId) internal {
        (uint256 fee, address recipient) = CONFIG.fee();
        if (fee == 0 || recipient == address(0)) return;
        uint256 bal = USDG.balanceOf(address(this));
        if (fee > bal) fee = bal;
        if (fee == 0) return;
        USDG.safeTransfer(recipient, fee);
        emit FeeCharged(tradeId, recipient, fee);
    }

    function _copied(LeaderTrade calldata t, uint256 usdg, uint256 tokens, Px memory px) internal {
        uint256 latency = block.number > t.originBlock ? block.number - t.originBlock : 0;
        emit Copied(
            t.tradeId, t.leader, t.token, t.isBuy, usdg, tokens, px.price, px.mode, latency, t.originTx
        );
    }

    function _skip(LeaderTrade calldata t, SkipReason reason) internal returns (Outcome) {
        emit Skipped(t.tradeId, t.leader, t.token, t.isBuy, reason, GuardMode.Live, 0, 0, t.originTx);
        return Outcome.Skipped;
    }

    /// @dev A vault sale with no leader trade behind it (stop-loss, sweep retry, close) that couldn't run.
    /// Trade 0 and no origin transaction tell it apart from a skipped copy.
    function _skipSale(address token, SkipReason reason, Px memory px, uint256 deviation) internal {
        emit Skipped(0, leader, token, false, reason, px.mode, px.guardBps, deviation, bytes32(0));
    }

    function _skipGuard(LeaderTrade calldata t, SkipReason reason, Px memory px, uint256 deviation)
        internal
        returns (Outcome)
    {
        emit Skipped(
            t.tradeId, t.leader, t.token, t.isBuy, reason, px.mode, px.guardBps, deviation, t.originTx
        );
        return Outcome.Skipped;
    }

    function _follow(address leader_) internal {
        leader = leader_;
        IFollowerRegistry(EXECUTOR).addFollower(leader_);
        emit Followed(leader_);
    }

    function _unfollow() internal {
        address old = leader;
        leader = address(0);
        IFollowerRegistry(EXECUTOR).removeFollower(old);
        emit Unfollowed(old);
    }
}
