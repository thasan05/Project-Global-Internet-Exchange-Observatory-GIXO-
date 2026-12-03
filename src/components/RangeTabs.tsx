import Link from "next/link";
import { RANGES } from "@/lib/queries";

export function RangeTabs({ current, hrefFor }: { current: string; hrefFor: (range: string) => string }) {
  return (
    <div role="tablist" aria-label="Time range" className="inline-flex rounded-md border border-rule bg-panel p-0.5">
      {RANGES.map((r) => (
        <Link
          key={r.id}
          role="tab"
          aria-selected={current === r.id}
          href={hrefFor(r.id)}
          scroll={false}
          className={`rounded px-2.5 py-1 text-sm ${current === r.id ? "bg-panel-2 text-ink" : "text-muted hover:text-ink"}`}
        >
          {r.id}
        </Link>
      ))}
    </div>
  );
}
