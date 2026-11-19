"use client";

import "@rainbow-me/rainbowkit/styles.css";
import { useState, type ReactNode } from "react";
import { WagmiProvider } from "wagmi";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RainbowKitProvider, lightTheme } from "@rainbow-me/rainbowkit";
import { wagmiConfig } from "@/lib/wagmi";
import { appChains } from "@/config/chains";
import { SmoothScroll } from "@/components/motion/smooth-scroll";

// Wallet modal themed to the brand: flat, no shadows, forest and volt.
const theme = lightTheme({
  accentColor: "#0F3D2E",
  accentColorForeground: "#CFE33A",
  borderRadius: "large",
  fontStack: "system",
  overlayBlur: "none",
});
theme.shadows = {
  connectButton: "none",
  dialog: "none",
  profileDetailsAction: "none",
  selectedOption: "none",
  selectedWallet: "none",
  walletLogo: "none",
};
theme.colors.modalBackground = "#FBF9F2";
theme.colors.modalBorder = "#0F3D2E";
theme.colors.modalText = "#0F3D2E";
theme.colors.modalBackdrop = "rgba(15, 61, 46, 0.55)";
theme.fonts.body = "var(--font-instrument), system-ui, sans-serif";

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider theme={theme} modalSize="compact" initialChain={appChains[0]}>
          <SmoothScroll />
          {children}
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
