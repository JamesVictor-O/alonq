"use client";

import { ConnectButton as RKConnectButton } from "@rainbow-me/rainbowkit";

/** Brand-styled wallet button built on RainbowKit's headless render prop. */
export function ConnectButton() {
  return (
    <RKConnectButton.Custom>
      {({ account, openConnectModal, openAccountModal, mounted }) => {
        const connected = mounted && account;
        return (
          <button
            type="button"
            onClick={connected ? openAccountModal : openConnectModal}
            className="h-11 rounded-full bg-forest px-5 text-sm font-semibold text-volt transition-transform duration-300 ease-(--ease-alonq) hover:-translate-y-0.5 active:translate-y-0"
            style={{ visibility: mounted ? "visible" : "hidden" }}
          >
            {connected ? <span className="num">{account.displayName}</span> : "Connect wallet"}
          </button>
        );
      }}
    </RKConnectButton.Custom>
  );
}
