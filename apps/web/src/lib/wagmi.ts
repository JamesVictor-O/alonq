import { connectorsForWallets, type Wallet } from "@rainbow-me/rainbowkit";
import {
  metaMaskWallet,
  rabbyWallet,
  rainbowWallet,
  walletConnectWallet,
} from "@rainbow-me/rainbowkit/wallets";
import { createConfig, createConnector, http, type Transport } from "wagmi";
import { injected } from "wagmi/connectors";
import { arbitrum, base, mainnet } from "viem/chains";
import { appChains, isDev } from "@/config/chains";
import { E2E_WALLET } from "@/config/features";
import { e2eProvider } from "@/lib/e2e-wallet";

// An explicit wallet list (rather than getDefaultConfig) keeps the bundle lean and avoids
// connectors we don't need. Add Robinhood Wallet here once it ships a RainbowKit connector.
//
// No generic injectedWallet ("Browser Wallet"): it takes whatever owns window.ethereum, and Phantom claims
// that slot (and isMetaMask) when it's installed, so the user picks one wallet and another opens. Installed
// extensions are listed by name instead, through EIP-6963 (wagmi's multiInjectedProviderDiscovery, on by
// default), and RainbowKit routes the MetaMask entry to the extension that announces io.metamask.
// DEV-ONLY: a throwaway-key test wallet for browser runs (lib/e2e-wallet.ts). Testnet builds with
// NEXT_PUBLIC_E2E=1 and a key only; it never exists in a production build.
const e2eKey = process.env.NEXT_PUBLIC_E2E_PRIVATE_KEY as `0x${string}` | undefined;
const e2eWallet = (): Wallet => ({
  id: "e2e",
  name: "E2E test wallet",
  iconUrl: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'/%3E",
  iconBackground: "#CFE33A",
  installed: true,
  createConnector: (details) =>
    createConnector((config) => ({
      ...injected({
        target: { id: "e2e", name: "E2E test wallet", provider: e2eProvider(e2eKey!, appChains[0], process.env.NEXT_PUBLIC_E2E_BATCH === "1") },
      })(config),
      ...details,
    })),
});
const testWallets = E2E_WALLET && isDev && e2eKey ? [e2eWallet] : [];

const connectors = connectorsForWallets(
  [{ groupName: "Wallets", wallets: [...testWallets, metaMaskWallet, rabbyWallet, rainbowWallet, walletConnectWallet] }],
  {
    appName: "ALONQ",
    appDescription: "Keyless copy trading for tokenized stocks",
    appUrl: process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
    // Get one free at cloud.reown.com; WalletConnect wallets need it.
    projectId: process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || "alonq-dev",
  },
);

// On mainnet the Fund step moves money from Ethereum, Base or Arbitrum, so the wallet may be asked to switch to
// those (and back). The app chain stays first: it's the target everywhere else.
const chains = (isDev ? [...appChains] : [...appChains, mainnet, base, arbitrum]) as unknown as typeof appChains;

export const wagmiConfig = createConfig({
  connectors,
  chains,
  transports: Object.fromEntries(chains.map((c) => [c.id, http()])) as Record<(typeof appChains)[number]["id"], Transport>,
  ssr: true,
});
