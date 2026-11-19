// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import { ReentrancyGuard } from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import { EnumerableSet } from "@openzeppelin/contracts/utils/structs/EnumerableSet.sol";
import { Rules, RulesLib, Mode, Outcome, SkipReason } from "./libraries/AlonqTypes.sol";
import { TokenRegistry } from "./TokenRegistry.sol";
import { IAlonqSwap } from "./interfaces/IAlonqSwap.sol";

/// @notice The executor functions a vault calls to keep the executor's follower lists in sync.
interface IFollowerRegistry {
    function addFollower(address leader) external;
    function removeFollower(address leader) external;
}

/// @title AlonqVault
/// @notice One per follower, deployed as a minimal proxy by AlonqVaultFactory. Holds the follower's USDG
/// and Stock Tokens. Only the owner can withdraw. Only the executor can trade, and only through the
/// checks in this contract: every copy is sized by the owner's rules, priced against Chainlink, and
/// either executed or logged as a skip with a reason. Executor calls never revert.
/// @dev Protocol settings are immutables of the implementation, shared by every clone.
contract AlonqVault is ReentrancyGuard {
    using SafeERC20 for IERC20;
    using EnumerableSet for EnumerableSet.AddressSet;

    uint256 internal constant BPS = 10_000;
    uint256 internal constant WAD = 1e18;

    // ------------------------------------------------------------- protocol (implementation immutables)
    address public immutable FACTORY;
    address public immutable EXECUTOR;
    TokenRegistry public immutable REGISTRY;
    IERC20 public immutable USDG;
    IAlonqSwap public immutable SWAP;
    /// @notice Smallest copy worth making, in USDG units. Smaller copies are logged as TooSmall.
    uint256 public immutable MIN_TRADE;

    // ------------------------------------------------------------------------- follower (clone storage)
    address public owner;
    address public leader;
    Rules internal _rules;
    Mode public mode;
    bool public stopped;
    uint256 public netDeposits;
    uint256 public highWaterMark; // used by v1 leader fees; unused in the hackathon
    bool private initialized;
    EnumerableSet.AddressSet internal held;

    event Initialized(address indexed owner, address indexed leader, uint256 deposit);
    event Followed(address indexed leader);
    event Unfollowed(address indexed leader);
    event RulesUpdated(Rules rules);
    event ModeChanged(Mode mode);
    event Deposited(uint256 amount);
    event Withdrawn(address indexed token, uint256 amount);
    event Closed(uint256 usdgOut);
    /// @param price Chainlink reference price (USDG units per whole token) the copy was checked against.
    event CopyExecuted(
        uint256 indexed tradeId,
        address indexed token,
        bool isBuy,
        uint256 usdgAmount,
        uint256 tokenAmount,
        uint256 price
    );
    event CopySkipped(uint256 indexed tradeId, address indexed token, bool isBuy, SkipReason reason);
    event StopTriggered(uint256 value, uint256 floor);

    error NotOwner();
    error NotExecutor();
    error NotFactory();
    error AlreadyInitialized();

    modifier onlyOwner() {
        _onlyOwner();
        _;
    }

    modifier onlyExecutor() {
        _onlyExecutor();
        _;
    }

    constructor(
        address factory_,
        address executor_,
        TokenRegistry registry_,
        IERC20 usdg_,
        IAlonqSwap swap_,
        uint256 minTrade_
    ) {
        FACTORY = factory_;
        EXECUTOR = executor_;
        REGISTRY = registry_;
        USDG = usdg_;
        SWAP = swap_;
        MIN_TRADE = minTrade_;
        initialized = true; // the implementation itself can never be initialized
    }

    /// @notice Called once by the factory, in the same transaction that deployed the clone and moved
    /// the first deposit into it.
    function initialize(address owner_, address leader_, Rules calldata rules_, uint256 deposited) external {
        if (msg.sender != FACTORY) revert NotFactory();
        if (initialized) revert AlreadyInitialized();
        initialized = true;
        RulesLib.validate(rules_);
        (owner, _rules, netDeposits) = (owner_, rules_, deposited);
        emit Initialized(owner_, leader_, deposited);
        emit RulesUpdated(rules_);
        if (leader_ != address(0)) _follow(leader_);
    }

    // ============================================================================================ owner

    function deposit(uint256 amount) external onlyOwner nonReentrant {
        USDG.safeTransferFrom(msg.sender, address(this), amount);
        netDeposits += amount;
        emit Deposited(amount);
    }

    /// @notice Withdraw any token, any time. No lock-up, no permission from anyone.
    function withdraw(IERC20 token, uint256 amount) external onlyOwner nonReentrant {
        if (address(token) == address(USDG)) netDeposits = amount > netDeposits ? 0 : netDeposits - amount;
        token.safeTransfer(owner, amount);
        if (held.contains(address(token)) && token.balanceOf(address(this)) == 0) {
            held.remove(address(token));
        }
        emit Withdrawn(address(token), amount);
    }

    /// @notice Sell every position to USDG (within the band) and send everything to the owner. A
    /// position that can't be sold right now (market closed, band) is sent to the owner as tokens.
    function closeAndWithdraw() external onlyOwner nonReentrant {
        if (leader != address(0)) _unfollow();
        mode = Mode.Paused;
        emit ModeChanged(Mode.Paused);

        address[] memory tokens = held.values();
        for (uint256 i; i < tokens.length; i++) {
            IERC20 t = IERC20(tokens[i]);
            uint256 bal = t.balanceOf(address(this));
            if (bal == 0) continue;
            (bool sold,) = _sell(tokens[i], bal, 0);
            if (!sold) {
                bal = t.balanceOf(address(this));
                if (bal > 0) t.safeTransfer(owner, bal);
            }
            held.remove(tokens[i]);
        }
        uint256 out = USDG.balanceOf(address(this));
        netDeposits = 0;
        if (out > 0) USDG.safeTransfer(owner, out);
        emit Closed(out);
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

    /// @notice Pause buys (SellsOnly), pause everything (Paused), or resume (Active).
    function setMode(Mode mode_) external onlyOwner {
        mode = mode_;
        emit ModeChanged(mode_);
    }

    // ========================================================================================= executor

    /// @notice Copy a leader buy worth `leaderNotional` USDG. Never reverts: refusals are logged skips.
    function copyBuy(address token, uint256 leaderNotional, uint256 tradeId)
        external
        onlyExecutor
        nonReentrant
        returns (Outcome)
    {
        if (stopped) return _skip(tradeId, token, true, SkipReason.Stopped);
        if (mode != Mode.Active) return _skip(tradeId, token, true, SkipReason.Paused);

        TokenRegistry.Quote memory q = REGISTRY.quote(token);
        if (!q.active || q.price == 0) return _skip(tradeId, token, true, SkipReason.TokenNotListed);
        (bool open, uint256 band) = _band(q.fresh);
        if (!open) return _skip(tradeId, token, true, SkipReason.MarketClosed);

        (uint256 target, SkipReason refused) = _buySize(token, leaderNotional, q);
        if (refused != SkipReason.None) return _skip(tradeId, token, true, refused);

        // Fewest tokens we accept: the reference amount, less the band. A worse pool fails the swap.
        uint256 minOut = target * 10 ** q.decimals * BPS / (q.price * (BPS + band));
        (bool ok, uint256 out, SkipReason why) = _swap(address(USDG), token, target, minOut, true);
        if (!ok) return _skip(tradeId, token, true, why);

        held.add(token);
        emit CopyExecuted(tradeId, token, true, target, out, q.price);
        return Outcome.Copied;
    }

    /// @notice Copy a leader sell of `soldFractionWad` (1e18 = 100%) of their position: sell the same
    /// fraction of this vault's position. Copied in Active and SellsOnly modes.
    function copySell(address token, uint256 soldFractionWad, uint256 tradeId)
        external
        onlyExecutor
        nonReentrant
        returns (Outcome)
    {
        if (stopped) return _skip(tradeId, token, false, SkipReason.Stopped);
        if (mode == Mode.Paused) return _skip(tradeId, token, false, SkipReason.Paused);

        uint256 bal = IERC20(token).balanceOf(address(this));
        if (soldFractionWad > WAD) soldFractionWad = WAD;
        uint256 amount = bal * soldFractionWad / WAD;
        if (amount == 0) return _skip(tradeId, token, false, SkipReason.NoBalance);

        (bool ok, SkipReason why) = _sell(token, amount, tradeId);
        if (!ok) return _skip(tradeId, token, false, why);
        return Outcome.Copied;
    }

    /// @notice Stop-loss check, run on every copy sweep. If the vault's value is below the owner's floor,
    /// stop copying and sell everything to USDG (within the band). Positions that can't be sold yet
    /// (market closed) are retried on the next sweep.
    function checkStop() external onlyExecutor nonReentrant returns (bool) {
        if (!stopped) {
            uint256 floor = _rules.stopFloor;
            if (floor == 0) return false;
            uint256 value = vaultValue();
            if (value >= floor) return false;
            stopped = true;
            emit StopTriggered(value, floor);
        }
        address[] memory tokens = held.values();
        for (uint256 i; i < tokens.length; i++) {
            uint256 bal = IERC20(tokens[i]).balanceOf(address(this));
            if (bal > 0) _sell(tokens[i], bal, 0);
        }
        return true;
    }

    // ============================================================================================ views

    function rules() external view returns (Rules memory) {
        return _rules;
    }

    function positions() external view returns (address[] memory) {
        return held.values();
    }

    /// @notice USDG plus every position at its last reference price (stale prices still count, so a
    /// weekend doesn't zero the vault).
    function vaultValue() public view returns (uint256 value) {
        value = USDG.balanceOf(address(this));
        uint256 n = held.length();
        for (uint256 i; i < n; i++) {
            address t = held.at(i);
            TokenRegistry.Quote memory q = REGISTRY.quote(t);
            value += IERC20(t).balanceOf(address(this)) * q.price / 10 ** q.decimals;
        }
    }

    // ========================================================================================= internal

    function _sell(address token, uint256 amount, uint256 tradeId) internal returns (bool, SkipReason) {
        TokenRegistry.Quote memory q = REGISTRY.quote(token);
        if (q.price == 0) return (false, SkipReason.TokenNotListed); // delisted tokens can still be sold if priced
        (bool open, uint256 band) = _band(q.fresh);
        if (!open) return (false, SkipReason.MarketClosed);
        // Least USDG we accept: the reference value, less the band. A worse pool fails the swap.
        uint256 minOut = amount * q.price / 10 ** q.decimals * (BPS - band) / BPS;
        (bool ok, uint256 out, SkipReason why) = _swap(token, address(USDG), amount, minOut, false);
        if (!ok) return (false, why);
        if (IERC20(token).balanceOf(address(this)) == 0) held.remove(token);
        emit CopyExecuted(tradeId, token, false, out, amount, q.price);
        return (true, SkipReason.None);
    }

    /// @dev How much USDG to spend copying a leader buy worth `leaderNotional`, or why not to.
    function _buySize(address token, uint256 leaderNotional, TokenRegistry.Quote memory q)
        internal
        view
        returns (uint256 target, SkipReason refused)
    {
        Rules storage r = _rules;
        uint256 usdgBal = USDG.balanceOf(address(this));
        if (usdgBal == 0) return (0, SkipReason.NoBalance);
        target = leaderNotional * r.copyBps / BPS;
        if (target > r.maxPerTrade) target = r.maxPerTrade;
        if (target > usdgBal) target = usdgBal;
        if (target < MIN_TRADE) return (0, SkipReason.TooSmall);

        // Buying moves value from USDG into `token`; total vault value doesn't change.
        uint256 heldValue = IERC20(token).balanceOf(address(this)) * q.price / 10 ** q.decimals;
        if ((heldValue + target) * BPS > vaultValue() * r.maxTokenBps) return (0, SkipReason.Exposure);
    }

    /// @dev The band to use: the normal one while the market is open; while it's closed (stale or paused
    /// price), either refuse (closedMode 0) or use the tighter closedBandBps (closedMode 1).
    function _band(bool fresh) internal view returns (bool open, uint256 band) {
        Rules storage r = _rules;
        if (fresh) return (true, r.bandBps);
        if (r.closedMode == 0) return (false, 0);
        return (true, r.closedBandBps);
    }

    /// @dev Exact approval in, balance check out, approval reset. Never reverts.
    function _swap(address tokenIn, address tokenOut, uint256 amountIn, uint256 minOut, bool isBuy)
        internal
        returns (bool ok, uint256 out, SkipReason why)
    {
        address token = isBuy ? tokenOut : tokenIn;
        (bytes memory buyRoute, bytes memory sellRoute) = REGISTRY.routes(token);
        uint256 before = IERC20(tokenOut).balanceOf(address(this));
        IERC20(tokenIn).forceApprove(address(SWAP), amountIn);
        try SWAP.swapExactIn(
            tokenIn, tokenOut, amountIn, minOut, isBuy ? buyRoute : sellRoute, address(this)
        ) {
            out =
                IERC20(tokenOut).balanceOf(address(this)) - before;
            if (out < minOut) why = SkipReason.PriceBand; // never trust the adapter's own check alone
            else ok = true;
        } catch (bytes memory err) {
            // Truncating to bytes4 is intended: it reads the custom error's selector.
            // forge-lint: disable-next-line(unsafe-typecast)
            why = err.length >= 4 && bytes4(err) == IAlonqSwap.BandExceeded.selector
                ? SkipReason.PriceBand
                : SkipReason.SwapFailed;
        }
        IERC20(tokenIn).forceApprove(address(SWAP), 0);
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

    function _skip(uint256 tradeId, address token, bool isBuy, SkipReason reason) internal returns (Outcome) {
        emit CopySkipped(tradeId, token, isBuy, reason);
        return Outcome.Skipped;
    }

    function _onlyOwner() internal view {
        if (msg.sender != owner) revert NotOwner();
    }

    function _onlyExecutor() internal view {
        if (msg.sender != EXECUTOR) revert NotExecutor();
    }
}
