/**
 * Unit normalisation. Every stored rate is an integer number of bits per second.
 * Each multiplier below is pinned by a unit test and documented in docs/METHODOLOGY.md.
 */
export type RawUnit = "bps" | "kbps" | "Mbps" | "bytes_per_second";

const FACTORS: Record<RawUnit, number> = {
  bps: 1,
  kbps: 1_000,
  Mbps: 1_000_000,
  bytes_per_second: 8,
};

/** Convert a numeric rate in `unit` to integer bps. Returns null for missing, negative or non-finite input. */
export function toBps(value: unknown, unit: RawUnit): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  const bps = Math.round(n * FACTORS[unit]);
  if (!Number.isSafeInteger(bps)) return null;
  return bps;
}

/** Unix seconds → Date (UTC). Rejects values that cannot be real measurement times. */
export function fromUnixSeconds(s: unknown): Date | null {
  const n = typeof s === "number" ? s : Number(s);
  if (!Number.isFinite(n) || n <= 0) return null;
  // Guard against millisecond values passed by mistake (anything after year 2100).
  if (n > 4_102_444_800) return null;
  return new Date(Math.round(n) * 1000);
}

/** Unix milliseconds → Date (UTC). */
export function fromUnixMillis(ms: unknown): Date | null {
  const n = typeof ms === "number" ? ms : Number(ms);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n < 100_000_000_000) return null; // looks like seconds, not ms
  return new Date(Math.round(n));
}

/** Parse a provider date/time string as UTC. Date-only strings are taken as 00:00:00Z. */
export function parseUtc(value: unknown): Date | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const v = value.trim();
  let iso = v;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) iso = `${v}T00:00:00Z`;
  else if (/^\d{8}$/.test(v)) iso = `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}T00:00:00Z`;
  else if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(v)) iso = `${v.replace(" ", "T")}Z`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

const CANONICAL_INTERVALS = [300, 1800, 3600, 7200, 86400];

/**
 * Infer the averaging interval of each sample from the spacing between consecutive timestamps.
 * MRTG-style series mix resolutions (5 min, 30 min, 2 h, 1 day) in one response.
 * Snaps to the nearest canonical interval when within 20 %, otherwise keeps the raw delta.
 */
export function inferIntervals(timestampsAsc: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < timestampsAsc.length; i++) {
    const prev = i > 0 ? timestampsAsc[i] - timestampsAsc[i - 1] : NaN;
    const next = i < timestampsAsc.length - 1 ? timestampsAsc[i + 1] - timestampsAsc[i] : NaN;
    let delta = Number.isFinite(prev) ? prev : next;
    if (!Number.isFinite(delta) || delta <= 0) delta = 300;
    // MRTG's minimum step is 300 s; the newest rows are stamped at poll time and can sit closer together.
    if (delta < 300) delta = 300;
    const snapped = CANONICAL_INTERVALS.find((c) => Math.abs(delta - c) / c <= 0.2);
    out.push(snapped ?? Math.round(delta));
  }
  return out;
}

export function formatBps(bps: number | null | undefined, digits = 2): string {
  if (bps === null || bps === undefined || !Number.isFinite(bps)) return "N/A";
  const units = ["bps", "Kbps", "Mbps", "Gbps", "Tbps", "Pbps"];
  let v = bps;
  let i = 0;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : digits)} ${units[i]}`;
}
