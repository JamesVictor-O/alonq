import { connectorsForWallets } from "@rainbow-me/rainbowkit";
import {
  metaMaskWallet,
  rabbyWallet,
  rainbowWallet,
  walletConnectWallet,
} from "@rainbow-me/rainbowkit/wallets";
import { createConfig, http, type Transport } from "wagmi";
import { appChains } from "@/config/chains";

// An explicit wallet list (rather than getDefaultConfig) keeps the bundle lean and avoids
// connectors we don't need. Add Robinhood Wallet here once it ships a RainbowKit connector.
//
// No generic injectedWallet ("Browser Wallet"): it takes whatever owns window.ethereum, and Phantom claims
// that slot (and isMetaMask) when it's installed, so the user picks one wallet and another opens. Installed
// extensions are listed by name instead, through EIP-6963 (wagmi's multiInjectedProviderDiscovery, on by
// default), and RainbowKit routes the MetaMask entry to the extension that announces io.metamask.
const connectors = connectorsForWallets(
  [{ groupName: "Wallets", wallets: [metaMaskWallet, rabbyWallet, rainbowWallet, walletConnectWallet] }],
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
