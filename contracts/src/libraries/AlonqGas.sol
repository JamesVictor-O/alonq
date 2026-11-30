// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @title AlonqGas
/// @notice The gas budgets AlonqReactive (Reactive Network) requests and AlonqExecutor (Robinhood Chain) spends.
/// They live on different chains, so neither can read the other's at runtime: both compile these constants in, and
/// a change here changes both (test/MaintainGas.t.sol and test/CopyGas.t.sol check the arithmetic).
///
/// A callback's gas limit is not all forwarded: Reactive's callback proxy keeps `_extraGas` + `_maxChargeGas` back
/// for its own accounting (80k + 50k = 130k on Robinhood Chain, read onchain), and each capped call keeps 1/64 of
/// what's left. Fees are charged on gas used, not on the limit.
library AlonqGas {
    /// @notice Per vault in a copy batch. A copied buy values every position for the per-stock limit and, with a
    /// stop-loss floor, again after the trade. Measured with real Stock Tokens, feeds and Uniswap v4 pools on a
    /// Robinhood fork (test/fork/CopyGas.fork.t.sol): 283k + 32k per position with the stop-loss on, up to 17
    /// positions (795k); every one of 32 listed tokens is estimated, not measured, at ~1.28M.
    uint256 internal constant COPY_VAULT_GAS = 1_500_000;
    /// @notice Per copy callback on top of the vaults: the proxy's 130k, the executor's authentication, valuation,
    /// per-vault copy records and events, and the 1/64 each vault call keeps back (test/CopyGas.t.sol measures it).
    uint256 internal constant COPY_CALLBACK_OVERHEAD = 350_000;
    /// @notice Most vaults per copy callback, and the default: 350k + 4 × 1.5M = 6.35M per callback.
    uint256 internal constant MAX_COPY_BATCH = 4;

    /// @notice Per vault in a sweep (maintain: the stop-loss check, then sales).
    uint256 internal constant SWEEP_VAULT_GAS = 1_500_000;
    /// @notice Vaults per sweep callback.
    uint256 internal constant SWEEP_BATCH = 4;
    /// @notice One sweep callback: 4 × 1.5M plus the proxy's withholding and the executor's loop.
    uint256 internal constant SWEEP_CALLBACK_GAS = 7_000_000;
}
