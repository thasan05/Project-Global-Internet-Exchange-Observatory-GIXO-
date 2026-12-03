-- GIXO initial schema.
-- Conventions:
--   * every timestamp is timestamptz and written in UTC
--   * every traffic rate is a bigint in bits per second (bps)
--   * measured, derived and snapshot values live in separate columns/tables
--   * nothing in this schema is ever populated with synthetic values

-- ---------------------------------------------------------------------------
-- Canonical exchanges and their identities in each provider
-- ---------------------------------------------------------------------------
create table exchanges (
  id                bigserial primary key,
  slug              text not null unique,
  name              text not null,
  name_long         text,
  operator_name     text,
  country           text,              -- ISO 3166-1 alpha-2
  city              text,
  region            text,              -- one of the seven GIXO regions
  latitude          double precision,
  longitude         double precision,
  coord_source      text,              -- 'pch' | 'peeringdb_facility_centroid' | null
  website           text,
  url_stats         text,
  status            text not null default 'UNKNOWN'
                    check (status in ('LIVE','RECENT','HISTORICAL','METADATA_ONLY','UNAVAILABLE','UNKNOWN')),
  status_reason     text,
  status_updated_at timestamptz,
  latest_traffic_at timestamptz,
  primary_source    text not null,     -- provider that created the record
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index exchanges_country_idx on exchanges (country);
create index exchanges_region_idx on exchanges (region);
create index exchanges_status_idx on exchanges (status);

-- One row per (provider, provider-side id). This is how duplicates are merged:
-- only by identifiers, or by the strict rules documented in METHODOLOGY.md.
create table exchange_source_refs (
  exchange_id   bigint not null references exchanges(id) on delete cascade,
  provider      text not null,         -- 'peeringdb' | 'ixpdb' | 'pch' | 'decix'
  external_id   text not null,
  match_method  text not null,         -- 'origin' | 'peeringdb_id' | 'name_country_city' | 'website_country_city' | 'decix_name'
  raw           jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  primary key (provider, external_id)
);
create index exchange_source_refs_exchange_idx on exchange_source_refs (exchange_id);

create table exchange_aliases (
  exchange_id bigint not null references exchanges(id) on delete cascade,
  alias       text not null,
  normalized  text not null,
  provider    text not null,
  primary key (exchange_id, normalized, provider)
);
create index exchange_aliases_norm_idx on exchange_aliases (normalized);

create table exchange_locations (
  exchange_id    bigint not null references exchanges(id) on delete cascade,
  facility_pdb_id integer not null,
  name           text,
  city           text,
  country        text,
  latitude       double precision,
  longitude      double precision,
  last_seen_at   timestamptz not null default now(),
  primary key (exchange_id, facility_pdb_id)
);

-- ---------------------------------------------------------------------------
-- Networks / autonomous systems / membership
-- ---------------------------------------------------------------------------
create table autonomous_systems (
  asn          bigint primary key,
  name         text,
  source       text not null,
  updated_at   timestamptz not null default now()
);

create table networks (
  peeringdb_id integer primary key,
  asn          bigint not null,
  name         text,
  info_type    text,
  info_scope   text,
  website      text,
  updated_at   timestamptz not null default now()
);
create index networks_asn_idx on networks (asn);

create table exchange_members (
  exchange_id   bigint not null references exchanges(id) on delete cascade,
  asn           bigint not null,
  provider      text not null,          -- 'peeringdb' | 'ixf' | 'ixpdb'
  member_name   text,
  port_speed_bps bigint,                -- provisioned speed, summed over the member's ports at this exchange
  port_count    integer,
  is_rs_peer    boolean,
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  primary key (exchange_id, asn, provider)
);
create index exchange_members_asn_idx on exchange_members (asn);

-- ---------------------------------------------------------------------------
-- Sources, ingestion jobs and logs
-- ---------------------------------------------------------------------------
create table data_sources (
  id                      text primary key,
  provider                text not null,
  name                    text not null,
  kind                    text not null check (kind in ('directory','membership','traffic','enrichment')),
  endpoint                text not null,
  format                  text not null,
  auth_required           boolean not null default false,
  license                 text,
  refresh_interval_seconds integer,
  live_threshold_seconds   integer,
  recent_threshold_seconds integer,
  exchange_id             bigint references exchanges(id) on delete set null,
  discovered_via          text,
  verification            text not null default 'untested'
                          check (verification in ('verified','untested','unavailable','restricted','auth_required')),
  health                  text not null default 'unknown'
                          check (health in ('healthy','degraded','failing','stale','restricted','unknown')),
  health_reason           text,
  circuit_state           text not null default 'closed' check (circuit_state in ('closed','open','half_open')),
  consecutive_failures    integer not null default 0,
  last_attempt_at         timestamptz,
  last_success_at         timestamptz,
  last_error              text,
  last_http_status        integer,
  last_response_ms        integer,
  avg_response_ms         integer,
  latest_observation_at   timestamptz,
  enabled                 boolean not null default true,
  config                  jsonb not null default '{}'::jsonb,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);
create index data_sources_provider_idx on data_sources (provider);
create index data_sources_exchange_idx on data_sources (exchange_id);

-- Latest raw response per source, truncated, for the read-only viewer.
create table source_raw_responses (
  source_id    text primary key references data_sources(id) on delete cascade,
  fetched_at   timestamptz not null,
  url          text not null,
  http_status  integer,
  content_type text,
  bytes        integer,
  sha256       text,
  body_excerpt text
);

create table ingestion_jobs (
  id          bigserial primary key,
  job_type    text not null,
  trigger     text not null,            -- 'schedule' | 'manual' | 'ci' | 'worker'
  status      text not null default 'running' check (status in ('running','succeeded','partial','failed')),
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  stats       jsonb not null default '{}'::jsonb,
  error       text
);
create index ingestion_jobs_started_idx on ingestion_jobs (started_at desc);

create table ingestion_logs (
  id          bigserial primary key,
  job_id      bigint references ingestion_jobs(id) on delete cascade,
  source_id   text references data_sources(id) on delete cascade,
  level       text not null check (level in ('info','warn','error')),
  message     text not null,
  http_status integer,
  duration_ms integer,
  details     jsonb,
  at          timestamptz not null default now()
);
create index ingestion_logs_source_idx on ingestion_logs (source_id, at desc);
create index ingestion_logs_job_idx on ingestion_logs (job_id);

-- ---------------------------------------------------------------------------
-- Measurements (as published by the source, unit-normalised to bps)
-- ---------------------------------------------------------------------------
create table traffic_measurements (
  id                bigserial primary key,
  exchange_id       bigint not null references exchanges(id) on delete cascade,
  source_id         text not null references data_sources(id) on delete cascade,
  ts                timestamptz not null,   -- start of the source's sample, UTC
  interval_seconds  integer not null,       -- 0 = snapshot with undocumented averaging period
  inbound_bps       bigint,
  outbound_bps      bigint,
  total_bps         bigint,                 -- only when the SOURCE publishes an aggregate
  peak_inbound_bps  bigint,
  peak_outbound_bps bigint,
  peak_total_bps    bigint,
  measurement_type  text not null check (measurement_type in ('measured_directional','measured_aggregate','periodic_snapshot')),
  raw_unit          text not null,
  source_reference  text not null,
  quality_flags     text[] not null default '{}',
  ingested_at       timestamptz not null default now(),
  unique (exchange_id, source_id, ts, interval_seconds)
);
create index traffic_measurements_exchange_ts_idx on traffic_measurements (exchange_id, ts desc);
create index traffic_measurements_ts_idx on traffic_measurements (ts desc);

-- Point-in-time metadata observations (member counts, provisioned capacity, ...)
-- One row per exchange/source/metric/day so trends accumulate from first ingestion.
create table exchange_metadata (
  exchange_id   bigint not null references exchanges(id) on delete cascade,
  source_id     text not null references data_sources(id) on delete cascade,
  metric        text not null,
  observed_on   date not null,
  value_numeric double precision,
  value_text    text,
  observed_at   timestamptz not null default now(),
  primary key (exchange_id, source_id, metric, observed_on)
);
create index exchange_metadata_metric_idx on exchange_metadata (metric, observed_on);

-- ---------------------------------------------------------------------------
-- Derived aggregates. Always computed from traffic_measurements; never edited by hand.
-- ---------------------------------------------------------------------------
create table daily_aggregates (
  exchange_id       bigint not null references exchanges(id) on delete cascade,
  source_id         text not null references data_sources(id) on delete cascade,
  day               date not null,
  measurement_type  text not null,
  avg_inbound_bps   bigint,
  avg_outbound_bps  bigint,
  avg_total_bps     bigint,
  peak_inbound_bps  bigint,
  peak_outbound_bps bigint,
  peak_total_bps    bigint,
  sample_count      integer not null,
  finest_interval_seconds integer not null,
  coverage_ratio    double precision,       -- observed seconds / 86400 (null for snapshots)
  computed_at       timestamptz not null default now(),
  primary key (exchange_id, source_id, day)
);

create table monthly_aggregates (
  exchange_id       bigint not null references exchanges(id) on delete cascade,
  source_id         text not null references data_sources(id) on delete cascade,
  month             date not null,          -- first day of month
  measurement_type  text not null,
  avg_inbound_bps   bigint,
  avg_outbound_bps  bigint,
  avg_total_bps     bigint,
  peak_inbound_bps  bigint,
  peak_outbound_bps bigint,
  peak_total_bps    bigint,
  days_with_data    integer not null,
  computed_at       timestamptz not null default now(),
  primary key (exchange_id, source_id, month)
);
