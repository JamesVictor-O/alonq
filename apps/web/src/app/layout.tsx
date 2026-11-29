import type { Metadata, Viewport } from "next";
import { display, sans, mono } from "@/lib/fonts";
import { Providers } from "@/components/providers";
import { TransitionProvider } from "@/components/transition/transition-provider";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "ALONQ · Keyless copy trading for tokenized stocks", template: "%s · ALONQ" },
  description:
    "Follow a trader on Robinhood Chain from your own vault. Reactive Network copies their Stock Token trades in about a second, checked against the real stock price.",
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"),
  openGraph: { images: ["/brand/og.png"] },
  twitter: { card: "summary_large_image", images: ["/brand/og.png"] },
};

export const viewport: Viewport = { themeColor: "#0F3D2E" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${display.variable} ${sans.variable} ${mono.variable} h-full`}>
      <body className="min-h-full bg-cream text-forest">
        <Providers>
          <TransitionProvider>{children}</TransitionProvider>
        </Providers>
      </body>
    </html>
  );
}
