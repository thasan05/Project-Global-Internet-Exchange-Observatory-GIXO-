import Link from "next/link";
import { STATUS_COLOR, STATUS_HELP, STATUS_LABEL, formatAge, formatUtc } from "@/lib/format";

export function PageHeader({ title, lede, children }: { title: string; lede?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-3xl">
        <h1 className="font-cond text-[2rem] font-semibold leading-tight">{title}</h1>
        {lede && <p className="mt-1.5 text-[0.95rem] leading-relaxed text-muted">{lede}</p>}
      </div>
      {children}
    </header>
  );
}

export function Section({ title, note, children, className = "" }: { title: string; note?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`mb-8 ${className}`}>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="font-cond text-lg font-semibold">{title}</h2>
        {note && <p className="text-sm text-muted">{note}</p>}
      </div>
      {children}
    </section>
  );
}

export function Panel({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`glass rounded-lg ${className}`}>{children}</div>;
}

export function StatusBadge({ status }: { status: string }) {
  return (
    <span title={STATUS_HELP[status]} className="inline-flex items-center gap-1.5 whitespace-nowrap text-[0.82rem]">
      <span aria-hidden className="inline-block size-2 rounded-full" style={{ background: STATUS_COLOR[status] ?? "var(--color-unknown)" }} />
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}

const HEALTH_COLOR: Record<string, string> = {
  healthy: "var(--color-live)",
  degraded: "var(--color-outbound)",
  stale: "var(--color-historical)",
  failing: "var(--color-unavailable)",
  restricted: "var(--color-unavailable)",
  unknown: "var(--color-unknown)",
};

export function HealthBadge({ health }: { health: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[0.82rem]">
      <span aria-hidden className="inline-block size-2 rounded-sm" style={{ background: HEALTH_COLOR[health] ?? "var(--color-unknown)" }} />
      {health}
    </span>
  );
}

export function When({ at }: { at: string | Date | null | undefined }) {
  if (!at) return <span className="text-faint">N/A</span>;
  return (
    <time dateTime={new Date(at).toISOString()} title={formatUtc(at)} className="whitespace-nowrap">
      {formatAge(at)}
    </time>
  );
}

export function NA() {
  return <span className="text-faint">N/A</span>;
}

export function NotConfigured() {
  return (
    <div className="glass max-w-2xl rounded-lg p-6">
      <h2 className="font-cond text-xl font-semibold">No database connected</h2>
      <p className="mt-2 text-muted">
        GIXO only displays stored observations, so this page stays empty until a PostgreSQL database is connected and the ingestion worker has run.
        Set <code className="rounded bg-panel-2 px-1">DATABASE_URL</code> and follow <Link className="text-recent underline" href="https://github.com/thasan05/Project-Global-Internet-Exchange-Observatory-GIXO-/blob/main/docs/DEPLOYMENT.md">the deployment guide</Link>.
      </p>
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="rounded-lg border border-dashed border-rule px-5 py-8 text-center text-sm text-muted">{children}</div>;
}
