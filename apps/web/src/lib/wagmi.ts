import { connectorsForWallets } from "@rainbow-me/rainbowkit";
import {
  injectedWallet,
  metaMaskWallet,
  rabbyWallet,
  rainbowWallet,
  walletConnectWallet,
} from "@rainbow-me/rainbowkit/wallets";
import { createConfig, http, type Transport } from "wagmi";
import { appChains } from "@/config/chains";

// An explicit wallet list (rather than getDefaultConfig) keeps the bundle lean and avoids
// connectors we don't need. Add Robinhood Wallet here once it ships a RainbowKit connector.
const connectors = connectorsForWallets(
  [{ groupName: "Wallets", wallets: [metaMaskWallet, rabbyWallet, rainbowWallet, walletConnectWallet, injectedWallet] }],
  {
    appName: "ALONQ",
    appDescription: "Keyless copy trading for tokenized stocks",
    appUrl: process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
    // Get one free at cloud.reown.com; WalletConnect wallets need it.
    projectId: process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || "alonq-dev",
  },
);

export const wagmiConfig = createConfig({
  connectors,
  chains: appChains,
  transports: Object.fromEntries(appChains.map((c) => [c.id, http()])) as Record<(typeof appChains)[number]["id"], Transport>,
  ssr: true,
});
