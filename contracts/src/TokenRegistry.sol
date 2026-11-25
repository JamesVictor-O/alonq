// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { IAggregatorV3 } from "./interfaces/IAggregatorV3.sol";
import { IStockToken } from "./interfaces/IStockToken.sol";

/// @title TokenRegistry
/// @notice The official Robinhood Stock Tokens ALONQ will copy, each with its Chainlink feed. Seed only from
/// the Robinhood Chain docs ("Token Contracts") and Chainlink's Robinhood tokenized equities feed page.
/// Adding or changing a token waits out a 48-hour timelock; turning one off is instant.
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
    }

    uint256 public constant TIMELOCK = 48 hours;
    uint32 public constant DEFAULT_LIVE_STALENESS = 1 hours;
    uint32 public constant MAX_LIVE_STALENESS = 1 days;

    IERC20Metadata public immutable usdg;
    uint8 public immutable usdgDecimals;

    mapping(address token => Token) internal tokens;
    mapping(address token => uint256 readyAt) public pending;
    address[] internal proposed;

    event TokenProposed(address indexed token, address feed, uint32 liveStaleness, uint256 readyAt);
    event TokenActivated(address indexed token, address feed, uint32 liveStaleness);
    event TokenDeactivated(address indexed token);

    error NotReady();
    error InvalidToken();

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

    function isActive(address token) external view returns (bool) {
        return tokens[token].active;
    }

    function quote(address token) external view returns (Quote memory q) {
        Token storage t = tokens[token];
        q.active = t.active;
        q.decimals = t.tokenDecimals;
        q.liveStaleness = t.liveStaleness;
        if (address(t.feed) == address(0)) return q;

        try t.feed.latestRoundData() returns (uint80, int256 answer, uint256, uint256 updatedAt, uint80) {
            if (answer > 0 && updatedAt != 0 && updatedAt <= block.timestamp) {
                // casting to 'uint256' is safe because answer > 0 here
                // forge-lint: disable-next-line(unsafe-typecast)
                q.price = _scale(uint256(answer), t.feedDecimals, usdgDecimals);
                q.updatedAt = updatedAt;
            }
        } catch { }

        // Advisory flag during splits and dividends. Tokens without the method (mocks) are unaffected.
        try IStockToken(token).oraclePaused() returns (bool paused) {
            q.oraclePaused = paused;
        } catch { }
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

    function _scale(uint256 amount, uint8 from, uint8 to) internal pure returns (uint256) {
        if (from == to) return amount;
        return from > to ? amount / 10 ** (from - to) : amount * 10 ** (to - from);
    }
}
