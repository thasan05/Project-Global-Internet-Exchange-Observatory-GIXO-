export type AvailabilityStatus = "LIVE" | "RECENT" | "HISTORICAL" | "METADATA_ONLY" | "UNAVAILABLE" | "UNKNOWN";
export type MeasurementType = "measured_directional" | "measured_aggregate" | "periodic_snapshot";

export interface FreshnessThresholds {
  /** Latest real sample must be at most this old to be LIVE. null = this source can never be LIVE. */
  liveSeconds: number | null;
  /** Latest real sample at most this old → RECENT; older → HISTORICAL. */
  recentSeconds: number;
}

/** Per-provider thresholds. Documented in docs/METHODOLOGY.md#freshness. */
export const THRESHOLDS: Record<string, FreshnessThresholds> = {
  // IXP Manager / MRTG polls every 5 minutes. Allow six missed polls.
  ixp_manager: { liveSeconds: 30 * 60, recentSeconds: 7 * 86400 },
  // DE-CIX publishes 5-minute points on the 2days series.
  decix: { liveSeconds: 30 * 60, recentSeconds: 7 * 86400 },
  // PCH directory traffic is a periodic, operator-reported snapshot. Never LIVE.
  pch: { liveSeconds: null, recentSeconds: 45 * 86400 },
};

export function classifyMeasurement(
  latest: Date | null,
  thresholds: FreshnessThresholds,
  now: Date,
): Exclude<AvailabilityStatus, "METADATA_ONLY" | "UNAVAILABLE" | "UNKNOWN"> | null {
  if (!latest) return null;
  const age = (now.getTime() - latest.getTime()) / 1000;
  if (age < -600) return null; // timestamp in the future: not trustworthy
  if (thresholds.liveSeconds !== null && age <= thresholds.liveSeconds) return "LIVE";
  if (age <= thresholds.recentSeconds) return "RECENT";
  return "HISTORICAL";
}

const RANK: Record<AvailabilityStatus, number> = {
  LIVE: 6,
  RECENT: 5,
  HISTORICAL: 4,
  METADATA_ONLY: 3,
  UNAVAILABLE: 2,
  UNKNOWN: 1,
};

export interface ExchangeEvidence {
  /** Latest non-zero sample per traffic provider. */
  traffic: { provider: string; latest: Date }[];
  hasMetadata: boolean;
  /** A traffic source is configured for this exchange but every one of them is failing/restricted and nothing was ever stored. */
  trafficSourcesAllFailing: boolean;
  trafficSourceCount: number;
}

/** Combine all evidence for one exchange into a single availability status. A responding API alone never yields LIVE. */
export function classifyExchange(e: ExchangeEvidence, now: Date): { status: AvailabilityStatus; reason: string } {
  let best: { status: AvailabilityStatus; reason: string } | null = null;
  for (const t of e.traffic) {
    const th = THRESHOLDS[t.provider];
    if (!th) continue;
    const s = classifyMeasurement(t.latest, th, now);
    if (!s) continue;
    const reason = `latest ${t.provider} sample ${t.latest.toISOString()}`;
    if (!best || RANK[s] > RANK[best.status]) best = { status: s, reason };
  }
  if (best) return best;
  if (e.trafficSourceCount > 0 && e.trafficSourcesAllFailing)
    return { status: "UNAVAILABLE", reason: "traffic source(s) configured but inaccessible; no stored measurements" };
  if (e.hasMetadata) return { status: "METADATA_ONLY", reason: "exchange metadata available, no traffic measurements" };
  return { status: "UNKNOWN", reason: "not yet validated" };
}
