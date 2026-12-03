# Methodology

GIXO measures **the traffic that a sample of Internet Exchange Points chooses to publish**. It does not measure global internet traffic, and the totals on this site must never be read as such. Most internet traffic never crosses a public IXP at all: it moves over private interconnects, transit links and inside networks. Most IXPs also publish no machine-readable traffic data.

Every number on this site comes from a stored record with a timestamp and a source. When something is not known, it is shown as **N/A**. A missing observation stays missing; it is never filled in, interpolated, or counted as zero.

## 1. Data sources

| Source | What GIXO takes from it | What it is *not* |
|---|---|---|
| **PeeringDB** (`/api/ix`, `ixlan`, `ixfac`, `fac`, `netixlan`, `net`, `org`) | Exchange directory, operator, city/country, facility coordinates, connected networks and ASNs, provisioned port speeds, `url_stats` links | Not traffic. Port speed is provisioned capacity, not utilisation. |
| **Euro-IX IXPDB** (`/v1/provider/list`, `/v1/traffic/list`) | Exchange directory, participant counts, MANRS flag, and the registry of each exchange's IX-F export URL and public traffic API URL | Hosts no traffic values itself; it links to them. |
| **Packet Clearing House** (`/api/ixp/directory/Active`) | Directory, coordinates, and a periodic operator-reported traffic snapshot (peak / average) | Not live. Snapshot dates range from 2012 to the present. Licensed CC BY-NC-SA 3.0. |
| **IX-F Member Export JSON** (URLs discovered via IXPDB) | Authoritative member lists and member port speeds, published by the exchange itself | Not traffic. |
| **IXP Manager Grapher** (public `/grapher/ixp` and `/grapher/infrastructure` endpoints, discovered via IXPDB and PeeringDB) | Measured, directional (in / out) 5-minute traffic for the whole exchange, plus week / month / year series | Only exchanges running IXP Manager with public graphs. |
| **DE-CIX public traffic API** (`/api/traffic/{CODE}/{period}`) | Measured aggregate traffic per DE-CIX location | Aggregate only: no in / out split. Some locations return 403. |
| **Internet Society Pulse** | Documented IXP statistics | Requires an API token. Without `ISOC_PULSE_API_TOKEN` the source is shown as *auth required* and nothing is fetched. |

Full endpoint-level detail, verification results, rate limits and licensing are in [`docs/DATA_SOURCE_AUDIT.md`](https://github.com/thasan05/Project-Global-Internet-Exchange-Observatory-GIXO-/blob/main/docs/DATA_SOURCE_AUDIT.md).

Routing data (RIPE RIS, RouteViews, CAIDA) was audited but is **not used as traffic**: seeing a route through an exchange says nothing about how many bits cross it.

## 2. Collection

Ingestion runs server-side on a schedule, never from a visitor's browser.

- **Traffic job**, every 15 minutes: IXP Manager `day` series and DE-CIX `2days` series.
- **Directory job**, daily: PeeringDB, IXPDB, PCH, IX-F exports, DE-CIX location discovery, ISOC Pulse.
- **History job**, daily: IXP Manager `week` / `month` / `year` and DE-CIX `1month` / `1year` series, followed by daily and monthly aggregation.

Each source has its own timeout, retry policy with exponential backoff, per-host request spacing, and a circuit breaker that stops calling a source after repeated failures. Every attempt is logged with HTTP status, latency and error. The last raw response of each source is kept (read-only) for inspection.

## 3. Normalization

### Exchange identity

Every exchange has one canonical internal id and keeps references to each provider's own id. Records are merged only on strict evidence, strictest first:

1. An existing reference for the same provider id.
2. A PeeringDB id carried by the record (IXPDB providers and IX-F exports carry these).
3. An exact normalised name or alias **and** the same country **and** the same city, when exactly one exchange qualifies.
4. The same website host **and** the same country **and** the same city, when exactly one exchange qualifies.

Otherwise a new exchange is created. Similar names alone never merge two exchanges. Two PeeringDB exchanges are never merged into one. Ambiguous matches are logged, not guessed.

### Regions

Exchanges are grouped into Asia Pacific, Europe, North America, South America, Africa, Middle East and Oceania by country code.

## 4. Traffic units

All rates are stored as **bits per second** in UTC. Each provider's unit was verified, not assumed:

| Source | Published unit | Conversion |
|---|---|---|
| IXP Manager Grapher JSON (`type=log`, `category=bits`) | bits/s (IXP Manager multiplies MRTG bytes by 8 before export; verified in its `Mrtg.php`) | none |
| DE-CIX traffic API | bits/s (verified against DE-CIX's own chart code and labels) | none |
| PCH directory `traf` / `avg` / `trgh` | kbit/s (cross-checked against DE-CIX and NAPAfrica live values) | × 1,000 |
| PeeringDB `netixlan.speed`, IX-F `if_speed` | Mbit/s | × 1,000,000 |

Each measurement records its **measurement type**:

- `measured_directional`: a real sample with separate inbound and outbound values (IXP Manager).
- `measured_aggregate`: a real sample with only a total (DE-CIX). Inbound and outbound stay **N/A**; GIXO never splits a total 50 / 50.
- `periodic_snapshot`: an operator-reported figure with a date (PCH). Never treated as live.

For directional feeds, *throughput* means the larger of inbound and outbound. Inbound and outbound are **not added together**: at an exchange, traffic in from one member is traffic out to another, so adding them double-counts.

## 5. Freshness and availability status

Each exchange gets one status, from stored evidence only:

| Status | Meaning |
|---|---|
| **LIVE** | A real, non-zero traffic sample from a live-capable feed is at most **30 minutes** old. |
| **RECENT** | Real measurements exist, newest at most 7 days old (45 days for PCH snapshots). PCH snapshots are at most RECENT, never LIVE. |
| **HISTORICAL** | Only older measurements exist. |
| **METADATA ONLY** | The exchange is known, but no traffic feed is available. |
| **UNAVAILABLE** | A traffic feed is configured, but every one is failing or forbidden and nothing has ever been stored. |
| **UNKNOWN** | Not yet validated. |

An API that responds successfully does **not** make an exchange LIVE. Endpoints that answer with all-zero rows, or with timestamps years old, are classified by the data they actually contain.

The status is enforced again at read time: if the newest sample has aged past 30 minutes (for instance because ingestion is delayed), the site shows RECENT even if the worker last wrote LIVE.

## 6. Totals and rankings

- **Current observed traffic** sums the latest measured sample of each exchange from the last 30 minutes. Periodic snapshots are excluded.
- An exchange with no current measurement contributes **nothing** to a total. It is not counted as zero, and coverage (how many exchanges contributed) is always shown next to the number.
- Each exchange is counted once, even when several feeds cover it.
- **Rankings** include only exchanges with comparable current measurements.
- **Utilisation** is shown only where both a measured rate and a provisioned capacity exist, and is labelled as a share of *provisioned member port capacity*, which is not the exchange's switching capacity.

## 7. Missing observations

- MRTG writes 0 for unknown periods. An all-zero row is treated as a missing observation, not as zero traffic.
- Gaps in charts stay as gaps. No line is drawn across them.
- History only exists from the point a source began publishing it (or GIXO began collecting it). Nothing earlier is reconstructed.
- 5-minute samples older than 35 days are pruned only where a coarser real series from the same source covers the same period.

## 8. Coverage limitations and potential bias

- **Selection bias.** Exchanges that publish open traffic data are not a random sample. The observed sample leans heavily toward DE-CIX locations and exchanges running IXP Manager, and toward Europe and the Americas.
- **Size bias.** A handful of very large exchanges (DE-CIX Frankfurt alone carries well over 10 Tbps) dominate any total, so totals mostly track those few exchanges.
- **Many of the largest exchanges publish no machine-readable data** (for example AMS-IX, LINX and IX.br publish graphs as images or HTML). They appear as METADATA ONLY, not as zero.
- **Definitions differ.** "Exchange traffic" can mean the peering LAN aggregate, one switch, or one VLAN, depending on what the operator publishes.
- **Membership is not traffic.** Member and ASN counts describe who is connected, not how much they exchange.
- **Capacity is not utilisation.** Provisioned port capacity is shown separately and never used to estimate traffic.

## 9. Licensing and attribution

PCH data is used under CC BY-NC-SA 3.0 Unported, with attribution, for non-commercial research. PeeringDB, IXPDB, IX-F exports and operator traffic APIs are attributed on every page that uses them, with links to the original source.
