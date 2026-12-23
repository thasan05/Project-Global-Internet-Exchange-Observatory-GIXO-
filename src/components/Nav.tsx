"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, BookOpen, Database, FlaskConical, Globe2, LayoutGrid, Network, Newspaper, Server, Waypoints } from "lucide-react";

const ITEMS = [
  { href: "/", label: "Overview", icon: LayoutGrid },
  { href: "/map", label: "Global map", icon: Globe2 },
  { href: "/exchanges", label: "Exchanges", icon: Waypoints },
  { href: "/traffic", label: "Traffic analytics", icon: Activity },
  { href: "/networks", label: "Autonomous systems", icon: Network },
  { href: "/sources", label: "Data sources", icon: Database },
  { href: "/research", label: "Research", icon: FlaskConical },
  { href: "/reports", label: "Weekly reports", icon: Newspaper },
  { href: "/health", label: "System health", icon: Server },
  { href: "/methodology", label: "Methodology", icon: BookOpen },
];

export function Nav() {
  const path = usePathname();
  const active = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`));
  return (
    <nav aria-label="Main" className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-col lg:overflow-visible lg:px-3 lg:pb-0">
      {ITEMS.map(({ href, label, icon: Icon }) => (
        <Link
          key={href}
          href={href}
          aria-current={active(href) ? "page" : undefined}
          className={`flex shrink-0 items-center gap-2.5 rounded-md px-3 py-2 text-[0.92rem] transition-colors ${
            active(href) ? "bg-panel-2 text-ink shadow-[inset_2px_0_0_var(--color-live)]" : "text-muted hover:bg-panel hover:text-ink"
          }`}
        >
          <Icon size={16} strokeWidth={1.75} aria-hidden />
          {label}
        </Link>
      ))}
    </nav>
  );
}
