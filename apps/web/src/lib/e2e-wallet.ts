/**
 * DEV-ONLY test wallet for browser runs (Playwright): an EIP-1193 provider backed by a throwaway private key, so
 * a test can connect, sign and send without a browser extension. Enabled only on testnet builds with
 * NEXT_PUBLIC_E2E=1 and NEXT_PUBLIC_E2E_PRIVATE_KEY set (config/features.ts); never in production.
 *
 * NEXT_PUBLIC_E2E_BATCH=1 makes it answer EIP-5792 (wallet_getCapabilities / wallet_sendCalls, run one after the
 * other), so the batched path can be exercised too; otherwise it behaves like a wallet without batching.
 */
import { createPublicClient, createWalletClient, http, numberToHex, type EIP1193Provider, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { Chain } from "viem";

type Req = { method: string; params?: unknown[] };

export function e2eProvider(privateKey: Hex, chain: Chain, batch: boolean): EIP1193Provider {
  const account = privateKeyToAccount(privateKey);
  const pub = createPublicClient({ chain, transport: http() });
  const wallet = createWalletClient({ account, chain, transport: http() });
  const calls = new Map<string, { receipts: unknown[]; ok: boolean }>();

  const send = async (tx: { to?: Hex; data?: Hex; value?: Hex }) => {
    const hash = await wallet.sendTransaction({ to: tx.to, data: tx.data, value: tx.value ? BigInt(tx.value) : undefined, chain, account });
    return hash;
  };

  /** Methods a real wallet would show a prompt for: counted on window.__alonqPrompts for the browser run. */
  const PROMPTS = new Set(["eth_requestAccounts", "personal_sign", "eth_signTypedData_v4", "eth_sendTransaction", "wallet_sendCalls", "wallet_switchEthereumChain", "wallet_addEthereumChain"]);
  // Like a real wallet: no accounts until the site is authorized (eth_requestAccounts), then remembered for the tab,
  // so a reload restores the session silently.
  const KEY = "alonq.e2e.authorized";
  let connected = typeof sessionStorage !== "undefined" && sessionStorage.getItem(KEY) === "1";

  const request = async ({ method, params = [] }: Req): Promise<unknown> => {
    if (PROMPTS.has(method) && !(method === "eth_requestAccounts" && connected)) {
      // Kept in sessionStorage too, so the count survives the test's page reloads.
      const w = window as unknown as { __alonqPrompts?: { method: string; at: number }[] };
      w.__alonqPrompts ??= JSON.parse(sessionStorage.getItem("alonq.e2e.prompts") ?? "[]");
      w.__alonqPrompts!.push({ method, at: Date.now() });
      sessionStorage.setItem("alonq.e2e.prompts", JSON.stringify(w.__alonqPrompts));
      if (method === "eth_requestAccounts") {
        connected = true;
        sessionStorage.setItem(KEY, "1");
      }
    }
    switch (method) {
      case "eth_requestAccounts":
        return [account.address];
      case "eth_accounts":
        return connected ? [account.address] : [];
      case "eth_chainId":
        return numberToHex(chain.id);
      case "wallet_switchEthereumChain":
      case "wallet_addEthereumChain":
        return null;
      case "personal_sign":
        return account.signMessage({ message: { raw: params[0] as Hex } });
      case "eth_signTypedData_v4":
        return account.signTypedData(JSON.parse(params[1] as string));
      case "eth_sendTransaction":
        return send(params[0] as { to?: Hex; data?: Hex; value?: Hex });
      case "wallet_getCapabilities": {
        if (!batch) throw Object.assign(new Error("Method not supported"), { code: 4200 });
        return { [numberToHex(chain.id)]: { atomic: { status: "unsupported" } } };
      }
      case "wallet_sendCalls": {
        if (!batch) throw Object.assign(new Error("Method not supported"), { code: 4200 });
        const { calls: list } = params[0] as { calls: { to: Hex; data?: Hex; value?: Hex }[] };
        const id = `0x${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}` as Hex;
        const receipts: unknown[] = [];
        let ok = true;
        for (const c of list) {
          const hash = await send(c);
          const r = await pub.waitForTransactionReceipt({ hash });
          receipts.push({ ...r, status: r.status === "success" ? "0x1" : "0x0", blockNumber: numberToHex(r.blockNumber), gasUsed: numberToHex(r.gasUsed) });
          if (r.status !== "success") {
            ok = false;
            break;
          }
        }
        calls.set(id, { receipts, ok });
        return { id };
      }
      case "wallet_getCallsStatus": {
        const c = calls.get(params[0] as string);
        if (!c) return { version: "2.0.0", id: params[0], chainId: numberToHex(chain.id), status: 100, atomic: false, receipts: [] };
        return { version: "2.0.0", id: params[0], chainId: numberToHex(chain.id), status: c.ok ? 200 : 500, atomic: false, receipts: c.receipts };
      }
      default:
        return pub.request({ method, params } as never);
    }
  };

  return { request, on: () => undefined, removeListener: () => undefined } as unknown as EIP1193Provider;
}
