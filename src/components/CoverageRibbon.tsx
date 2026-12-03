import Link from "next/link";
import { STATUS_COLOR, STATUS_HELP, STATUS_LABEL, STATUS_ORDER, formatInt } from "@/lib/format";

/** Every discovered exchange, split by what we can actually observe about it. */
export function CoverageRibbon({ counts, total }: { counts: Record<string, number>; total: number }) {
  const segs = STATUS_ORDER.map((s) => ({ s, n: counts[s] ?? 0 })).filter((x) => x.n > 0);
  return (
    <div>
      <div className="flex h-9 w-full overflow-hidden rounded-md ring-1 ring-rule" role="img" aria-label={segs.map((x) => `${STATUS_LABEL[x.s]} ${x.n}`).join(", ")}>
        {segs.map((x, i) => (
          <Link
            key={x.s}
            href={`/exchanges?status=${x.s}`}
            title={`${STATUS_LABEL[x.s]}: ${x.n} — ${STATUS_HELP[x.s]}`}
            className="ribbon-seg block h-full min-w-[3px] border-r border-abyss/60 last:border-r-0 hover:brightness-125"
            style={{ width: `${(x.n / Math.max(total, 1)) * 100}%`, background: STATUS_COLOR[x.s], animationDelay: `${i * 90}ms` }}
          />
        ))}
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3 xl:grid-cols-6">
        {STATUS_ORDER.map((s) => (
          <div key={s} className="min-w-0">
            <dt className="flex items-center gap-1.5 text-[0.82rem] text-muted">
              <span aria-hidden className="inline-block size-2 rounded-full" style={{ background: STATUS_COLOR[s] }} />
              {STATUS_LABEL[s]}
            </dt>
            <dd className="num text-lg">
              {formatInt(counts[s] ?? 0)}
              <span className="ml-1.5 text-sm text-faint">{total ? `${(((counts[s] ?? 0) / total) * 100).toFixed(1)}%` : ""}</span>
            </dd>
          </div>
        ))}
      </dl>
      <style>{`
        @keyframes ribbon-grow { from { transform: scaleX(0); } to { transform: scaleX(1); } }
        .ribbon-seg { transform-origin: left; animation: ribbon-grow 700ms cubic-bezier(.2,.7,.2,1) both; }
      `}</style>
    </div>
  );
}
