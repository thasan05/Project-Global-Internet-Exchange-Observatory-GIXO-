"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { WorldMap } from "./WorldMap";
import {
  PROVIDER_LABEL,
  STATUS_COLOR,
  STATUS_HELP,
  STATUS_LABEL,
  STATUS_ORDER,
  formatBps,
  formatInt,
  formatUtc,
} from "@/lib/format";
import type { MapPoint } from "@/lib/queries";

const TRAFFIC_RANGES = [
  {
    id: "any",
    label: "Any",
    min: null as number | null,
    max: null as number | null,
  },
  { id: "measured", label: "Measured now", min: 1, max: null },
  { id: "lt10g", label: "Under 10 Gbps", min: 1, max: 10e9 },
  { id: "10g-100g", label: "10–100 Gbps", min: 10e9, max: 100e9 },
  { id: "100g-1t", label: "100 Gbps–1 Tbps", min: 100e9, max: 1e12 },
  { id: "gt1t", label: "Over 1 Tbps", min: 1e12, max: null },
];

interface Summary {
  exchange: Record<string, unknown>;
  memberAsns: number;
  capacityBps: number | null;
  capacityMetric: string | null;
  current: {
    ts: string;
    inbound_bps: number | null;
    outbound_bps: number | null;
    total_bps: number | null;
    provider: string;
  } | null;
}

/**
 * `countryNames` is computed on the server: browsers and Node ship different ICU data
 * (e.g. "Palestine" vs "Palestinian Territories"), so names derived client-side would not hydrate.
 */
export function MapExplorer({
  points,
  withoutCoordinates,
  countryNames,
}: {
  points: MapPoint[];
  withoutCoordinates: number;
  countryNames: Record<string, string>;
}) {
  const regionName = (cc: string | null) =>
    cc ? (countryNames[cc] ?? cc) : "Unknown";
  const [q, setQ] = useState("");
  const [region, setRegion] = useState("");
  const [country, setCountry] = useState("");
  const [statuses, setStatuses] = useState<string[]>([]);
  const [provider, setProvider] = useState("");
  const [traffic, setTraffic] = useState("any");
  const [sel, setSel] = useState<MapPoint | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);

  const regions = useMemo(
    () => [...new Set(points.map((p) => p.region ?? "Unknown"))].sort(),
    [points],
  );
  const countries = useMemo(
    () =>
      [
        ...new Set(
          points
            .filter((p) => !region || (p.region ?? "Unknown") === region)
            .map((p) => p.country)
            .filter(Boolean) as string[],
        ),
      ].sort((a, b) => regionName(a).localeCompare(regionName(b), "en")),
    [points, region, countryNames],
  );
  const providers = useMemo(
    () => [...new Set(points.flatMap((p) => p.providers))].sort(),
    [points],
  );
  const tr = TRAFFIC_RANGES.find((t) => t.id === traffic)!;
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return points.filter(
      (p) =>
        (!needle ||
          p.name.toLowerCase().includes(needle) ||
          (p.city ?? "").toLowerCase().includes(needle)) &&
        (!region || (p.region ?? "Unknown") === region) &&
        (!country || p.country === country) &&
        (!statuses.length || statuses.includes(p.status)) &&
        (!provider || p.providers.includes(provider)) &&
        (tr.min === null ||
          (p.throughputBps !== null && p.throughputBps >= tr.min)) &&
        (tr.max === null ||
          (p.throughputBps !== null && p.throughputBps < tr.max)),
    );
  }, [points, q, region, country, statuses, provider, tr]);
  const maxT = useMemo(
    () => Math.max(1, ...points.map((p) => p.throughputBps ?? 0)),
    [points],
  );

  useEffect(() => {
    if (!sel) return;
    setSummary(null);
    const ctrl = new AbortController();
    fetch(`/api/exchanges/${encodeURIComponent(sel.slug)}?summary=1`, {
      signal: ctrl.signal,
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setSummary(j))
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [sel]);

  const toggle = (s: string) =>
    setStatuses((cur) =>
      cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s],
    );
  const field =
    "w-full rounded-md border border-rule bg-panel px-2.5 py-1.5 text-sm text-ink";

  return (
    <div className="grid gap-4 xl:grid-cols-[16rem_1fr]">
      <form
        className="glass space-y-4 self-start rounded-lg p-4"
        onSubmit={(e) => e.preventDefault()}
        aria-label="Map filters"
      >
        <label className="block text-sm">
          <span className="mb-1 block text-muted">Exchange or city</span>
          <input
            className={field}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="e.g. Nairobi"
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-muted">Region</span>
          <select
            className={field}
            value={region}
            onChange={(e) => (setRegion(e.target.value), setCountry(""))}
          >
            <option value="">All regions</option>
            {regions.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-muted">Country</span>
          <select
            className={field}
            value={country}
            onChange={(e) => setCountry(e.target.value)}
          >
            <option value="">All countries</option>
            {countries.map((c) => (
              <option key={c} value={c}>
                {regionName(c)}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="text-sm">
          <legend className="mb-1 text-muted">Data availability</legend>
          <div className="space-y-1">
            {STATUS_ORDER.map((s) => (
              <label
                key={s}
                className="flex items-center gap-2"
                title={STATUS_HELP[s]}
              >
                <input
                  type="checkbox"
                  checked={statuses.includes(s)}
                  onChange={() => toggle(s)}
                  className="accent-[var(--color-live)]"
                />
                <span
                  aria-hidden
                  className="inline-block size-2 rounded-full"
                  style={{ background: STATUS_COLOR[s] }}
                />
                {STATUS_LABEL[s]}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="block text-sm">
          <span className="mb-1 block text-muted">Current traffic</span>
          <select
            className={field}
            value={traffic}
            onChange={(e) => setTraffic(e.target.value)}
          >
            {TRAFFIC_RANGES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-muted">Listed by provider</span>
          <select
            className={field}
            value={provider}
            onChange={(e) => setProvider(e.target.value)}
          >
            <option value="">Any provider</option>
            {providers.map((p) => (
              <option key={p} value={p}>
                {PROVIDER_LABEL[p] ?? p}
              </option>
            ))}
          </select>
        </label>
        <p className="text-xs leading-relaxed text-faint">
          Showing {formatInt(filtered.length)} of {formatInt(points.length)}{" "}
          located exchanges. {formatInt(withoutCoordinates)} have no coordinates
          in any source and cannot be placed.
        </p>
      </form>

      <div className="relative">
        <div className="glass rounded-lg p-2 sm:p-3">
          <WorldMap
            points={filtered}
            selectedId={sel?.id}
            onSelect={setSel}
            maxThroughput={maxT}
          />
        </div>
        {sel && (
          <aside
            className="glass mt-4 rounded-lg p-4 xl:absolute xl:right-4 xl:top-4 xl:mt-0 xl:w-[22rem]"
            aria-live="polite"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-cond text-xl font-semibold leading-tight">
                  {sel.name}
                </h2>
                <p className="text-sm text-muted">
                  {[sel.city, regionName(sel.country)]
                    .filter(Boolean)
                    .join(", ")}{" "}
                  · {sel.region ?? "Unknown region"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSel(null)}
                className="rounded p-1 text-muted hover:text-ink"
                aria-label="Close details"
              >
                <X size={18} />
              </button>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted">Availability</dt>
              <dd className="flex items-center gap-1.5">
                <span
                  aria-hidden
                  className="inline-block size-2 rounded-full"
                  style={{ background: STATUS_COLOR[sel.status] }}
                />
                {STATUS_LABEL[sel.status]}
              </dd>
              <dt className="text-muted">Throughput now</dt>
              <dd className="num">
                {sel.throughputBps ? formatBps(sel.throughputBps) : "N/A"}
              </dd>
              {summary?.current && (
                <>
                  <dt className="text-muted">Inbound / outbound</dt>
                  <dd className="num">
                    {summary.current.inbound_bps === null
                      ? "N/A"
                      : formatBps(summary.current.inbound_bps)}{" "}
                    /{" "}
                    {summary.current.outbound_bps === null
                      ? "N/A"
                      : formatBps(summary.current.outbound_bps)}
                  </dd>
                  <dt className="text-muted">Sample</dt>
                  <dd>{formatUtc(summary.current.ts)}</dd>
                </>
              )}
              <dt className="text-muted">Member ASNs</dt>
              <dd className="num">
                {summary ? formatInt(summary.memberAsns) : "…"}
              </dd>
              <dt className="text-muted">Provisioned capacity</dt>
              <dd className="num">
                {summary
                  ? summary.capacityBps
                    ? formatBps(summary.capacityBps)
                    : "N/A"
                  : "…"}
              </dd>
              <dt className="text-muted">Listed by</dt>
              <dd>
                {sel.providers.map((p) => PROVIDER_LABEL[p] ?? p).join(", ")}
              </dd>
            </dl>
            <Link
              href={`/exchanges/${sel.slug}`}
              className="mt-4 inline-block rounded-md bg-panel-2 px-3 py-1.5 text-sm hover:bg-rule"
            >
              Open exchange profile
            </Link>
          </aside>
        )}
      </div>
    </div>
  );
}
