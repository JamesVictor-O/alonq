"use client";

import { Suspense } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useAccount, useDisconnect } from "wagmi";
import { BookOpen, LayoutGrid, LogOut, PieChart, Radio, ScrollText, Users, type LucideIcon } from "lucide-react";
import { twMerge } from "tailwind-merge";
import { Lockup } from "@/components/brand/logo";
import { isDev } from "@/config/chains";
import { PortfolioCard } from "./portfolio-card";

type Item = { href: string; label: string; icon: LucideIcon; soon?: boolean };

const main: Item[] = [
  { href: "/app", label: "Overview", icon: LayoutGrid },
  { href: "/app/portfolio", label: "Portfolio", icon: PieChart },
  { href: "/traders", label: "Find traders", icon: Users },
  { href: "/activity", label: "Activity", icon: ScrollText },
  { href: "/app/studio", label: "Leader studio", icon: Radio, soon: true },
];

/** Overview only on /app itself; sections on their sub-pages too (stock boards belong to Find traders, vaults to Portfolio). */
function isActive(href: string, path: string) {
  if (href === "/app") return path === "/app";
  if (href === "/traders") return path.startsWith("/traders") || path.startsWith("/stocks");
  if (href === "/app/portfolio") return path.startsWith(href) || path.startsWith("/vaults");
  return path.startsWith(href);
}

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const router = useRouter();
  const { isConnected } = useAccount();
  const { disconnect } = useDisconnect();

  return (
    <div className="flex h-full flex-col px-5 pb-6 pt-7">
      <Link href="/" aria-label="ALONQ home" className="mb-8 flex items-center gap-3 px-2" onClick={onNavigate}>
        <Lockup className="text-[26px]" />
        {isDev && <span className="rounded-full bg-butter px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-[0.09em]">Testnet</span>}
      </Link>

      {isConnected && <PortfolioCard onNavigate={onNavigate} />}

      {/* The current path is request-time data on dynamic routes: stream it in, nothing highlighted until then. */}
      <Suspense fallback={<Nav path={null} onNavigate={onNavigate} />}>
        <CurrentNav onNavigate={onNavigate} />
      </Suspense>

      <div className="mt-auto flex flex-col gap-1 border-t border-hairline pt-5">
        <Link
          href="/how-it-works"
          onClick={onNavigate}
          className="flex h-12 items-center gap-3 rounded-2xl px-3 text-[15px] text-body hover:bg-canvas"
        >
          <BookOpen size={20} strokeWidth={1.6} /> How it works
        </Link>
        {isConnected && (
          <button
            type="button"
            onClick={() => {
              disconnect();
              router.push("/");
            }}
            className="flex h-12 items-center gap-3 rounded-2xl px-3 text-left text-[15px] text-body hover:bg-canvas"
          >
            <LogOut size={20} strokeWidth={1.6} /> Disconnect
          </button>
        )}
      </div>
    </div>
  );
}

function CurrentNav({ onNavigate }: { onNavigate?: () => void }) {
  return <Nav path={usePathname()} onNavigate={onNavigate} />;
}

function Nav({ path, onNavigate }: { path: string | null; onNavigate?: () => void }) {
  return (
    <nav aria-label="App" className="mt-8 flex flex-col gap-1">
      {main.map((item) => (
        <NavItem key={item.href} item={item} active={path !== null && isActive(item.href, path)} onNavigate={onNavigate} />
      ))}
    </nav>
  );
}

function NavItem({ item, active, onNavigate }: { item: Item; active: boolean; onNavigate?: () => void }) {
  const Icon = item.icon;
  const body = (
    <>
      <Icon size={20} strokeWidth={1.6} />
      <span className="flex-1">{item.label}</span>
      {item.soon && <span className="rounded-full bg-canvas px-2 py-0.5 text-[11px] font-medium text-muted">Soon</span>}
    </>
  );
  const cls = twMerge(
    "flex h-12 items-center gap-3 rounded-2xl px-3 text-[15px] transition-colors",
    active ? "bg-canvas font-semibold text-forest" : "text-body hover:bg-canvas",
    item.soon && "pointer-events-none text-muted",
  );
  return item.soon ? (
    <span aria-disabled="true" className={cls}>
      {body}
    </span>
  ) : (
    <Link href={item.href} className={cls} aria-current={active ? "page" : undefined} onClick={onNavigate}>
      {body}
    </Link>
  );
}
