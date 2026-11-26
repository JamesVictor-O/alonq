/**
 * Feature flags. Off unless the env var is exactly "1".
 */

/**
 * Sponsor the user's gas for vault creation and rule edits with an ERC-4337 paymaster (EIP-5792's
 * `paymasterService` capability on wallets that support it). Off by default.
 *
 * TODO(gas sponsorship): pick a provider (one that supports Robinhood Chain), then set:
 * - the paymaster URL (server-side proxy, so the API key never reaches the browser);
 * - limits: which calls are sponsored (createVault, createVaultWithPermit, setRules only), a per-wallet cap
 *   (e.g. 3 sponsored transactions), a daily budget, and what happens when it runs out (fall back to the
 *   user paying, with a plain message);
 * - pass `capabilities: { paymasterService: { url } }` to `sendCalls` in components/copy/vault-actions.ts
 *   when the wallet reports the capability for this chain.
 */
export const SPONSOR_GAS = process.env.NEXT_PUBLIC_SPONSOR_GAS === "1";

/**
 * Dev-only test wallet for browser runs (Playwright): a throwaway key signs in the page, no extension.
 * Never enabled on mainnet builds (config/chains.ts isDev) or without the key.
 */
export const E2E_WALLET = process.env.NEXT_PUBLIC_E2E === "1";
