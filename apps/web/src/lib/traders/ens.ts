import { createPublicClient, http, type Address } from "viem";
import { mainnet } from "viem/chains";
import { normalize } from "viem/ens";

// ENS lives on Ethereum mainnet. ENS_RPC_URL overrides viem's default public endpoint.
const client = createPublicClient({ chain: mainnet, transport: http(process.env.ENS_RPC_URL, { timeout: 4_000 }) });

/** name.eth → address, or null if it doesn't resolve (or the lookup fails or times out). */
export async function resolveEns(name: string): Promise<Address | null> {
  try {
    return await client.getEnsAddress({ name: normalize(name) });
  } catch {
    return null;
  }
}
