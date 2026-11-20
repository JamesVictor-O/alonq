"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Menu, Search } from "lucide-react";
import { isAddress } from "viem";
import { twMerge } from "tailwind-merge";
import { AccountMenu } from "./account-menu";

export function Topbar({ onMenu }: { onMenu: () => void }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [bad, setBad] = useState(false);

  return (
    <header className="sticky top-0 z-30 flex h-[84px] items-center gap-3 border-b border-hairline bg-card px-4 sm:px-8 lg:px-10">
      <button type="button" onClick={onMenu} aria-label="Open menu" className="grid size-10 place-items-center rounded-xl hover:bg-canvas lg:hidden">
        <Menu size={22} strokeWidth={1.6} />
      </button>

      <form
        className="hidden max-w-[440px] flex-1 sm:block"
        onSubmit={(e) => {
          e.preventDefault();
          const v = q.trim();
          if (!v) return setBad(true);
          setBad(false);
          // Address, ENS name or claimed handle: the trader's profile, where "Copy this trader" starts the vault.
          router.push(isAddress(v) ? `/traders/${v}` : `/traders/go?q=${encodeURIComponent(v)}`);
        }}
      >
        <label
          className={twMerge(
            "flex h-12 items-center gap-3 rounded-2xl bg-canvas px-4 text-[14.5px] outline-1 outline-transparent focus-within:outline-forest",
            bad && "outline-persimmon",
          )}
        >
          <input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setBad(false);
            }}
            placeholder="Find a trader: 0x…, name.eth or @handle"
            aria-label="Find a trader by address, ENS name or handle"
            className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted"
          />
          <button type="submit" aria-label="Find" className="text-forest">
            <Search size={20} strokeWidth={1.6} />
          </button>
        </label>
      </form>

      <div className="ml-auto">
        <AccountMenu />
      </div>
    </header>
  );
}
