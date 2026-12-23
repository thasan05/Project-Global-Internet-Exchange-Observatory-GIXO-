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

- **Traffic job**, scheduled every 15 minutes (GitHub starts it about 4 times a day; each run also stores the 5-minute samples it missed): IXP Manager `day` series and DE-CIX `2days` series.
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

## 10. Weekly reports

The [weekly reports](/reports) say what changed in GIXO's records from one Monday to the next (UTC). They follow the same rule as the rest of the site: every statement comes from stored records.

**Facts come first.** SQL and TypeScript compute a list of facts for the week. Each fact has a finished sentence, the table, key and timestamp of the stored rows behind it, and links to its sources. The page shows all of them. Without any AI, the report is these sentences.

| Fact | How it is computed | What it does not claim |
|---|---|---|
| **New exchange** | The exchange record was created in the week, after the directory's first ever read. | That the exchange itself is new. What a directory listed in its first read is the starting point, not news. |
| **Delisted exchange** | A directory listed it in the last read before the week or in a read during it, and not in the week's last successful read. | That the exchange has closed. Other directories that still list it are named. |
| **Membership change** | The difference between two stored PeeringDB member counts: the last in the seven days before the week and the last in it. | Which networks left. GIXO does not keep departed members, so it names only networks first recorded in that time. |
| **Traffic record, published** | The all-time peak that the operator publishes (DE-CIX) went up between two stored readings. | |
| **Traffic record, stored** | The highest stored rate of an in / out feed is above everything stored for that feed before the week, with at least 28 days of comparable history. | A record since the exchange opened: the sentence gives the date the stored history starts. |
| **Stale source** | A traffic feed with no new sample for 24 hours at the end of the week, or another source with no successful read for 3 days, that was delivering when the week began. | Anything about sources GIXO was not calling. An outage of GIXO's own worker is not blamed on a source. |

**Comparable history.** Older samples are consolidated to 30 minutes, 2 hours or a day. Some IXP Manager feeds keep the peak 5-minute rate in those samples (25 of 50 in the database snapshot of 2026-12-03); the rest keep only the average. Any new 5-minute sample can beat an old average, so for the second group 5-minute samples are compared only with 5-minute samples.

**Possible counter errors.** A record more than 1.5 times both neighbouring samples is still reported, as published, with the neighbouring values and a warning.

**Unknown is not "no change".** When GIXO has no successful read or no earlier value to compare with, the report says N/A. The last section states how many ingestion runs and directory reads the week had. Long lists are cut after ten items; the rest are counted, and their rows stay in the stored evidence.

### Optional AI wording

When an API key is configured, a language model (Claude, by Anthropic) may reword the sentences. It cannot add information:

1. It receives only the computed facts, never the database, raw responses or the web.
2. For every sentence it must list the facts it used.
3. The server rejects a sentence that cites an unknown fact, contains a figure (with its unit) that is not in the cited facts, leaves out the exchange it is about, drops a "no", "N/A" or a warning, reverses a direction, or adds a name, cause or superlative. The template sentence is used in its place. Facts the model leaves out also keep their template sentence.
4. The result is stored as a draft. Visitors see the template sentences until a person has read and approved the draft. Approved wording is labelled, and the template version stays one click away.

These checks compare words and figures. They cannot prove that a sentence means exactly what its facts mean, which is why a person decides.
