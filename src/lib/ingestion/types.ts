import type { Db } from "../db";
import type { HttpClient, HttpResponse } from "./http";
import type { MeasurementType } from "./freshness";

export type ProviderId = "peeringdb" | "ixpdb" | "pch" | "ixf" | "ixp_manager" | "decix" | "isoc_pulse";
export type SourceKind = "directory" | "membership" | "traffic" | "enrichment";
export type Verification = "verified" | "untested" | "unavailable" | "restricted" | "auth_required";
export type Health = "healthy" | "degraded" | "failing" | "stale" | "restricted" | "unknown";

export interface SourceDescriptor {
  id: string;
  provider: ProviderId;
  name: string;
  kind: SourceKind;
  endpoint: string;
  format: string;
  authRequired?: boolean;
  license?: string | null;
  refreshIntervalSeconds?: number | null;
  liveThresholdSeconds?: number | null;
  recentThresholdSeconds?: number | null;
  exchangeId?: number | null;
  discoveredVia?: string | null;
  config?: Record<string, unknown>;
}

/** A source row as loaded from data_sources. */
export interface SourceRow extends SourceDescriptor {
  verification: Verification;
  health: Health;
  circuit_state: "closed" | "open" | "half_open";
  consecutive_failures: number;
  last_attempt_at: Date | null;
  last_success_at: Date | null;
}

export interface IngestContext {
  db: Db;
  http: HttpClient;
  jobId: number | null;
  now: () => Date;
  env: Record<string, string | undefined>;
  log: (level: "info" | "warn" | "error", message: string, extra?: { sourceId?: string; httpStatus?: number | null; durationMs?: number | null; details?: unknown }) => Promise<void>;
}

export interface StoreResult {
  rows: number;
  latestObservationAt?: Date | null;
  /** Override health after a technically successful fetch (e.g. stale or all-zero feed). */
  health?: Health;
  healthReason?: string | null;
  verification?: Verification;
  details?: Record<string, unknown>;
}

export interface AdapterSettings {
  timeoutMs: number;
  retries: number;
  refreshIntervalSeconds: number;
  hostSpacingMs?: Record<string, number>;
  authRequired: boolean;
  /** Environment variable holding the credential, if any. Never logged or stored. */
  authEnv?: string;
}

/**
 * The standard adapter contract. Every provider implements:
 * discover → (per source) fetch → validate → normalize → store, and getHealth for observability.
 */
export interface SourceAdapter<Raw = unknown, Norm = unknown> {
  readonly provider: ProviderId;
  readonly settings: AdapterSettings;
  discover(ctx: IngestContext): Promise<SourceDescriptor[]>;
  fetch(ctx: IngestContext, source: SourceDescriptor): Promise<HttpResponse[]>;
  validate(responses: HttpResponse[], source: SourceDescriptor): Raw;
  normalize(raw: Raw, source: SourceDescriptor, ctx: IngestContext): Norm;
  store(ctx: IngestContext, source: SourceDescriptor, norm: Norm): Promise<StoreResult>;
  getHealth(ctx: IngestContext): Promise<SourceHealth[]>;
}

export interface SourceHealth {
  id: string;
  provider: string;
  health: Health;
  verification: Verification;
  last_success_at: Date | null;
  last_error: string | null;
  avg_response_ms: number | null;
  latest_observation_at: Date | null;
}

export interface MeasurementRow {
  exchange_id: number;
  source_id: string;
  ts: string; // ISO UTC
  interval_seconds: number;
  inbound_bps: number | null;
  outbound_bps: number | null;
  total_bps: number | null;
  peak_inbound_bps: number | null;
  peak_outbound_bps: number | null;
  peak_total_bps: number | null;
  measurement_type: MeasurementType;
  raw_unit: string;
  source_reference: string;
  quality_flags: string[];
}
