// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { IAggregatorV3 } from "./interfaces/IAggregatorV3.sol";
import { IStockToken } from "./interfaces/IStockToken.sol";
import { AssetStatus, RestrictionSource } from "./libraries/AlonqTypes.sol";

/// @title TokenRegistry
/// @notice The official Robinhood Stock Tokens ALONQ will copy, each with its Chainlink feed. Seed only from
/// the Robinhood Chain docs ("Token Contracts") and Chainlink's Robinhood tokenized equities feed page.
/// Adding or changing a token waits out a 48-hour timelock; turning one off is instant.
///
/// It is also the stock-safety monitor's only point of contact. Each asset has an execution status (ACTIVE,
/// CLOSING_ONLY, HALTED) taken from independent restriction sources: the owner (Manual) and an offchain monitor
/// (Monitor) that reads Robinhood's asset API. The monitor key can only restrict a listed token or clear its
/// own restriction, and post a heartbeat; it can't list tokens, touch another source's restriction, or reach
/// any vault, rule or fund. If its heartbeat goes stale, `quote` reports it and vaults stop new buys.
/// Conditions the chain already knows (token paused, oracle paused, multiplier change) are read live in
/// `quote`, never stored, so no key can clear them.
/// @dev Feed prices already include each token's uiMultiplier (ERC-8056): value = raw amount × price.
contract TokenRegistry is Ownable {
    struct Token {
        IAggregatorV3 feed;
        uint32 liveStaleness; // seconds a price counts as live (market open); older is "held"
        uint8 feedDecimals; // read from the feed, never assumed
        uint8 tokenDecimals;
        bool active;
    }

    /// @notice A token listed at deployment: active from the first block, without the timelock.
    struct Seed {
        address token;
        IAggregatorV3 feed;
        uint32 liveStaleness;
    }

    /// @notice Everything a vault needs to price `token`, in one read. Never reverts.
    struct Quote {
        uint256 price; // USDG units per whole token; 0 if the feed answered <= 0, never updated, or reverted
        uint256 updatedAt;
        uint32 liveStaleness;
        uint8 decimals; // token decimals
        bool active; // on the official list
        bool oraclePaused; // the issuer paused the oracle for a corporate action
        bool tokenPaused; // the issuer paused the token itself: it can't move
        bool multiplierChange; // a multiplier change is within MULTIPLIER_WINDOW, or the feed predates it
        bool monitorStale; // a monitor is set and its last report is older than maxMonitorAge
        AssetStatus status; // the most restrictive of the Manual and Monitor restrictions
    }

    struct Restriction {
        AssetStatus status; // Active = none
        uint64 since;
        bytes32 reason; // short ASCII, e.g. "ASSET_STATUS_INACTIVE"
    }

    uint256 public constant TIMELOCK = 48 hours;
    uint32 public constant DEFAULT_LIVE_STALENESS = 1 hours;
    uint32 public constant MAX_LIVE_STALENESS = 1 days;
    /// @notice No copies this long before a scheduled multiplier change takes effect.
    uint256 public constant MULTIPLIER_WINDOW = 24 hours;
    uint32 public constant MIN_MONITOR_AGE = 5 minutes;
    uint32 public constant MAX_MONITOR_AGE = 1 days;
    uint32 public constant DEFAULT_MONITOR_AGE = 1 hours;

    IERC20Metadata public immutable usdg;
    uint8 public immutable usdgDecimals;

    mapping(address token => Token) internal tokens;
    mapping(address token => uint256 readyAt) public pending;
    address[] internal proposed;

    mapping(address token => mapping(RestrictionSource => Restriction)) internal _restrictions;
    /// @notice The stock-safety monitor's key. Zero: no monitor (development only); once set it can be
    /// rotated, never removed.
    address public monitor;
    /// @notice The data time of the monitor's last full report.
    uint64 public monitorAsOf;
    uint32 public maxMonitorAge = DEFAULT_MONITOR_AGE;

    event TokenProposed(address indexed token, address feed, uint32 liveStaleness, uint256 readyAt);
    event TokenActivated(address indexed token, address feed, uint32 liveStaleness);
    event TokenDeactivated(address indexed token);
    event RestrictionSet(
        address indexed token,
        RestrictionSource indexed source,
        AssetStatus status,
        bytes32 reason,
        address by
    );
    event RestrictionCleared(
        address indexed token, RestrictionSource indexed source, bytes32 reason, address by
    );
    event MonitorHeartbeat(uint64 asOf);
    event MonitorChanged(address indexed previous, address indexed monitor);
    event MaxMonitorAgeSet(uint32 maxAge);

    error NotReady();
    error InvalidToken();
    error NotMonitor();
    error InvalidStatus();
    error InvalidMonitor();
    error InvalidHeartbeat();
    error InvalidAge();
    error CannotRenounce();

    constructor(address owner_, IERC20Metadata usdg_, Seed[] memory seeds) Ownable(owner_) {
        usdg = usdg_;
        usdgDecimals = usdg_.decimals();
        for (uint256 i; i < seeds.length; i++) {
            Seed memory s = seeds[i];
            _set(s.token, s.feed, s.liveStaleness, true);
            emit TokenActivated(s.token, address(s.feed), tokens[s.token].liveStaleness);
        }
    }

    /// @notice Propose a token (or a change to its feed or staleness). Inactive until `activate` after the
    /// timelock. `liveStaleness` 0 uses the 1-hour default.
    function propose(address token, IAggregatorV3 feed, uint32 liveStaleness) external onlyOwner {
        _set(token, feed, liveStaleness, false);
        pending[token] = block.timestamp + TIMELOCK;
        emit TokenProposed(token, address(feed), tokens[token].liveStaleness, pending[token]);
    }

    function activate(address token) external onlyOwner {
        uint256 readyAt = pending[token];
        if (readyAt == 0 || block.timestamp < readyAt) revert NotReady();
        Token storage t = tokens[token];
        t.active = true;
        delete pending[token];
        emit TokenActivated(token, address(t.feed), t.liveStaleness);
    }

    /// @notice Turning a token off is instant: safety beats delay.
    function deactivate(address token) external onlyOwner {
        tokens[token].active = false;
        emit TokenDeactivated(token);
    }

    // ============================================================================== restrictions

    /// @notice The owner's own restriction. Clearing it leaves the monitor's (and the chain's) in place.
    function restrict(address token, AssetStatus status, bytes32 reason) external onlyOwner {
        _restrict(token, RestrictionSource.Manual, status, reason);
    }

    function clearRestriction(address token, bytes32 reason) external onlyOwner {
        _clear(token, RestrictionSource.Manual, reason);
    }

    /// @notice Rotate the monitor key, for a quick recovery from a lost or compromised key. The new key
    /// inherits the Monitor source's restrictions and can clear them; the old key is revoked at once. This is
    /// also the owner's override of the monitor: rotating to a key the owner holds lets it clear monitor
    /// restrictions. Both steps are logged (MonitorChanged, then RestrictionCleared with `by` = the new key).
    function setMonitor(address monitor_) external onlyOwner {
        if (monitor_ == address(0)) revert InvalidMonitor();
        emit MonitorChanged(monitor, monitor_);
        monitor = monitor_;
    }

    function setMaxMonitorAge(uint32 maxAge) external onlyOwner {
        if (maxAge < MIN_MONITOR_AGE || maxAge > MAX_MONITOR_AGE) revert InvalidAge();
        maxMonitorAge = maxAge;
        emit MaxMonitorAgeSet(maxAge);
    }

    /// @notice Monitor: restrict a listed token (CLOSING_ONLY or HALTED). It can't list or loosen anything
    /// beyond its own restriction.
    function monitorRestrict(address token, AssetStatus status, bytes32 reason) external {
        if (msg.sender != monitor || monitor == address(0)) revert NotMonitor();
        _restrict(token, RestrictionSource.Monitor, status, reason);
    }

    /// @notice Monitor: clear its own restriction (the asset is ACTIVE and tradable again).
    function monitorClear(address token, bytes32 reason) external {
        if (msg.sender != monitor || monitor == address(0)) revert NotMonitor();
        _clear(token, RestrictionSource.Monitor, reason);
    }

    /// @notice Monitor: a full report finished, with data as of `asOf`. Only moves forward, never ahead of
    /// the chain. Without one for `maxMonitorAge`, vaults refuse new buys.
    function heartbeat(uint64 asOf) external {
        if (msg.sender != monitor || monitor == address(0)) revert NotMonitor();
        if (asOf <= monitorAsOf || asOf > block.timestamp) revert InvalidHeartbeat();
        monitorAsOf = asOf;
        emit MonitorHeartbeat(asOf);
    }

    function restriction(address token, RestrictionSource source) external view returns (Restriction memory) {
        return _restrictions[token][source];
    }

    /// @notice The most restrictive of the stored restrictions (the chain's own conditions are in `quote`).
    function statusOf(address token) public view returns (AssetStatus) {
        AssetStatus a = _restrictions[token][RestrictionSource.Manual].status;
        AssetStatus b = _restrictions[token][RestrictionSource.Monitor].status;
        return a > b ? a : b;
    }

    function monitorStale() public view returns (bool) {
        if (monitor == address(0)) return false;
        return block.timestamp > uint256(monitorAsOf) + maxMonitorAge;
    }

    function _restrict(address token, RestrictionSource source, AssetStatus status, bytes32 reason) internal {
        if (address(tokens[token].feed) == address(0)) revert InvalidToken();
        if (status == AssetStatus.Active) revert InvalidStatus();
        _restrictions[token][source] = Restriction(status, uint64(block.timestamp), reason);
        emit RestrictionSet(token, source, status, reason, msg.sender);
    }

    function _clear(address token, RestrictionSource source, bytes32 reason) internal {
        if (_restrictions[token][source].status == AssetStatus.Active) revert InvalidStatus();
        delete _restrictions[token][source];
        emit RestrictionCleared(token, source, reason, msg.sender);
    }

    // ============================================================================== views

    /// @notice Ownership can be transferred, never renounced: without an owner the monitor key could never be
    /// rotated, and a lost key would stop new buys for good.
    function renounceOwnership() public pure override {
        revert CannotRenounce();
    }

    function isActive(address token) external view returns (bool) {
        return tokens[token].active;
    }

    /// @notice Everything a vault checks before a copy, in one read: listing, restrictions, the token's own
    /// pause and multiplier state, the monitor's freshness and the feed price. Never reverts.
    function quote(address token) external view returns (Quote memory q) {
        Token storage t = tokens[token];
        q.active = t.active;
        q.decimals = t.tokenDecimals;
        q.liveStaleness = t.liveStaleness;
        q.status = statusOf(token);
        q.monitorStale = monitorStale();
        if (address(t.feed) == address(0)) return q; // never listed: nothing more to read
        (q.price, q.updatedAt) = _feed(t);
        (q.oraclePaused, q.tokenPaused) = _paused(token);
        q.multiplierChange = _multiplierChange(token, q.updatedAt);
    }

    /// @notice Just the price, for valuing positions (no status reads).
    function priceOf(address token) external view returns (uint256 price, uint8 decimals) {
        Token storage t = tokens[token];
        (price,) = _feed(t);
        decimals = t.tokenDecimals;
    }

    function tokenInfo(address token_)
        external
        view
        returns (address feed, uint32 liveStaleness, uint8 tokenDecimals, bool active)
    {
        Token storage t = tokens[token_];
        return (address(t.feed), t.liveStaleness, t.tokenDecimals, t.active);
    }

    /// @notice Every token ever proposed (active or not), for the app and the indexer.
    function allTokens() external view returns (address[] memory) {
        return proposed;
    }

    function _set(address token, IAggregatorV3 feed, uint32 liveStaleness, bool active) internal {
        if (token == address(0) || address(feed) == address(0) || liveStaleness > MAX_LIVE_STALENESS) {
            revert InvalidToken();
        }
        if (address(tokens[token].feed) == address(0)) proposed.push(token);
        tokens[token] = Token({
            feed: feed,
            liveStaleness: liveStaleness == 0 ? DEFAULT_LIVE_STALENESS : liveStaleness,
            feedDecimals: feed.decimals(),
            tokenDecimals: IERC20Metadata(token).decimals(),
            active: active
        });
    }

    function _feed(Token storage t) internal view returns (uint256 price, uint256 updatedAt) {
        if (address(t.feed) == address(0)) return (0, 0);
        try t.feed.latestRoundData() returns (uint80, int256 answer, uint256, uint256 at, uint80) {
            if (answer > 0 && at != 0 && at <= block.timestamp) {
                // casting to 'uint256' is safe because answer > 0 here
                // forge-lint: disable-next-line(unsafe-typecast)
                price = _scale(uint256(answer), t.feedDecimals, usdgDecimals);
                updatedAt = at;
            }
        } catch { }
    }

    /// @dev The issuer's flags. Tokens without a method (mocks) read as not paused.
    function _paused(address token) internal view returns (bool oracle, bool token_) {
        try IStockToken(token).oraclePaused() returns (bool p) {
            oracle = p;
        } catch { }
        try IStockToken(token).paused() returns (bool p) {
            token_ = p;
        } catch { }
        if (!token_) {
            try IStockToken(token).tokenPaused() returns (bool p) {
                token_ = p;
            } catch { }
        }
    }

    /// @dev Around a split or dividend the multiplier and the feed price can disagree (the feed price includes
    /// the multiplier). Unsafe: a different multiplier takes effect within MULTIPLIER_WINDOW, or it took effect
    /// after the feed's last update (the price hasn't caught up yet).
    function _multiplierChange(address token, uint256 updatedAt) internal view returns (bool) {
        uint256 at;
        try IStockToken(token).effectiveAt() returns (uint256 e) {
            at = e;
        } catch {
            return false;
        }
        if (at == 0) return false;
        // A round stamped in the same second as the change may still carry the old price: not caught up.
        if (at <= block.timestamp) return updatedAt <= at;
        if (at - block.timestamp > MULTIPLIER_WINDOW) return false;
        try IStockToken(token).newUIMultiplier() returns (uint256 next) {
            try IStockToken(token).uiMultiplier() returns (uint256 cur) {
                return next != cur;
            } catch {
                return true;
            }
        } catch {
            return true;
        }
    }

    function _scale(uint256 amount, uint8 from, uint8 to) internal pure returns (uint256) {
        if (from == to) return amount;
        return from > to ? amount / 10 ** (from - to) : amount * 10 ** (to - from);
    }
}
