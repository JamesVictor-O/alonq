import { createPublicClient, http, type Address } from "viem";
import { mainnet } from "viem/chains";

/**
 * Primary ENS names for traders, from Ethereum mainnet (ENS_RPC_URL overrides viem's public endpoint). viem's
 * getEnsName checks the reverse record resolves forward to the same address, so a name can't be spoofed.
 * Lookups run in the background and are cached for a day; the dataset uses whatever is known at build time.
 */
const client = createPublicClient({
  chain: mainnet,
  transport: http(process.env.ENS_RPC_URL, { timeout: 15_000, retryCount: 2 }),
  batch: { multicall: true },
});

const DAY_MS = 86_400_000;
const CONCURRENCY = 25;
const cache = new Map<string, { name: string | null; at: number }>();
let running = false;

/** The cached ENS name for an address (undefined while unknown or when it has none). */
export const ensName = (a: Address) => cache.get(a.toLowerCase())?.name ?? undefined;

/** Look up any addresses not checked in the last day. Fire and forget: never throws, never blocks a build. */
export function refreshEns(addresses: readonly Address[]): void {
  if (running) return;
  const todo = addresses.filter((a) => {
    const hit = cache.get(a.toLowerCase());
    return !hit || Date.now() - hit.at > DAY_MS;
  });
  if (todo.length === 0) return;
  running = true;
  void (async () => {
    try {
      for (let i = 0; i < todo.length; i += CONCURRENCY) {
        const chunk = todo.slice(i, i + CONCURRENCY);
        const names = await Promise.all(chunk.map((address) => client.getEnsName({ address }).catch(() => undefined)));
        chunk.forEach((a, k) => {
          // undefined = the lookup failed: leave it uncached so it's retried next time
          if (names[k] !== undefined) cache.set(a.toLowerCase(), { name: names[k] ?? null, at: Date.now() });
        });
      }
    } finally {
      running = false;
    }
  })();
}

/** One address now (for profiles of wallets outside the dataset), cached like the background lookups. */
export async function lookupEns(address: Address): Promise<string | undefined> {
  const hit = cache.get(address.toLowerCase());
  if (hit && Date.now() - hit.at < DAY_MS) return hit.name ?? undefined;
  const name = await client.getEnsName({ address }).catch(() => undefined);
  if (name !== undefined) cache.set(address.toLowerCase(), { name: name ?? null, at: Date.now() });
  return name ?? undefined;
}
