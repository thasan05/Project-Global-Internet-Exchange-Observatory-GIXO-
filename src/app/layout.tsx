import type { Metadata, Viewport } from "next";
import Link from "next/link";
import "./globals.css";
import { Nav } from "@/components/Nav";

export const metadata: Metadata = {
  title: { default: "GIXO — Global Internet Exchange Observatory", template: "%s · GIXO" },
  description: "Measuring the infrastructure behind the internet: publicly observable Internet Exchange Point traffic, membership and data availability.",
};

export const viewport: Viewport = { themeColor: "#081325", colorScheme: "dark" };

function Mark() {
  // Two peering ports meeting at a switch fabric.
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden>
      <circle cx="14" cy="14" r="12.5" fill="none" stroke="var(--color-rule)" />
      <circle cx="14" cy="14" r="7" fill="none" stroke="var(--color-live)" strokeWidth="1.5" />
      <path d="M2 14h5M21 14h5" stroke="var(--color-outbound)" strokeWidth="1.5" />
      <circle cx="14" cy="14" r="2" fill="var(--color-live)" />
    </svg>
  );
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:bg-panel focus:px-3 focus:py-2">
          Skip to content
        </a>
        <div className="lg:grid lg:min-h-screen lg:grid-cols-[15.5rem_1fr]">
          <aside className="border-b border-rule bg-abyss/80 lg:sticky lg:top-0 lg:h-screen lg:border-b-0 lg:border-r">
            <Link href="/" className="flex items-center gap-3 px-6 pb-3 pt-5 lg:pb-6 lg:pt-7">
              <Mark />
              <span>
                <span className="block font-cond text-xl font-semibold tracking-wide">GIXO</span>
                <span className="block text-xs text-muted">Global Internet Exchange Observatory</span>
              </span>
            </Link>
            <Nav />
            <p className="hidden px-6 pt-8 text-xs leading-relaxed text-faint lg:block">
              Every figure is a stored observation from a named public source. Missing data is shown as N/A, never as zero.
            </p>
          </aside>
          <main id="main" className="min-w-0 px-4 py-6 sm:px-6 lg:px-10 lg:py-8">
            {children}
          </main>
        </div>
      </body>
    </html>
  );
}
