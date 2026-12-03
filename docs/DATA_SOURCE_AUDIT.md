# Data Source Audit

**How this was verified.** Endpoints were tested live on 2026-12-01 and 2026-12-02 (UTC) with the scripts in [`scripts/audit/`](../scripts/audit) (raw results in `audit-report.json`, `audit-deep.json`, `audit-extra.json`). They were then exercised end to end by the **Live verification** GitHub Actions workflow, which runs the real ingestion pipeline against the real providers into a throw-away PostgreSQL and publishes the logs, a report, recorded responses and a database dump to the [`ci-evidence`](https://github.com/thasan05/Project-Global-Internet-Exchange-Observatory-GIXO-/tree/ci-evidence) branch. Recorded responses, each with its URL, fetch time, HTTP status and SHA-256, are committed in [`tests/fixtures/recorded/`](../tests/fixtures/recorded).

"Verified" below means a response was actually fetched and parsed, not that the documentation says it exists. Per-source results are from the CI runs of 2026-12-02 20:40 UTC and 2026-12-03 04:47 UTC (after the IXPDB fix), as stated in each row.

The longer per-source notes from the first audit are in [`research/source-capability-matrix.md`](research/source-capability-matrix.md).

## Summary

| Provider | Data type | Verification | Used for |
|---|---|---|---|
| PeeringDB | Directory, facilities, members, port speeds | Verified | Exchanges, coordinates, ASNs, provisioned capacity |
| Euro-IX IXPDB | Directory + traffic/IX-F URL registry | Verified (healthy in CI after the 2026-12-03 fix) | Exchanges, discovery of traffic and IX-F endpoints |
| Packet Clearing House | Directory + periodic traffic snapshots | Verified | Exchanges, coordinates, RECENT/HISTORICAL snapshots |
| IX-F Member Export | Members, port speeds | Verified: 214 of 285 exports in CI 2026-12-03 | Members, provisioned capacity |
| IXP Manager Grapher | Measured traffic (directional, 5 min) | Verified: 55 of 72 feeds in CI 2026-12-03 | Live and historical traffic |
| DE-CIX traffic API | Measured traffic (aggregate, 5 min) | Verified: 12–16 of 25 locations, varying between runs | Live and historical traffic |
| Internet Society Pulse | IXP statistics | Unavailable without token (HTTP 401) | Not used until a token is provided |
| CAIDA AS Rank / IXP dataset | Routing / topology metadata | Tested | Not ingested (not traffic) |
| RIPEstat | ASN metadata, RIS peers | Tested (slow on large ASNs) | Not ingested (not traffic) |
| AMS-IX, LINX, IX.br, RouteViews, MANRS | Portals, routing | Tested | No open machine-readable traffic feed found |

## Per-provider detail

### PeeringDB

| Field | Value |
|---|---|
| Provider | PeeringDB |
| Official URL | https://www.peeringdb.com/apidocs/ |
| Endpoint | `GET https://www.peeringdb.com/api/ix`, `/api/ixlan`, `/api/ixfac`, `/api/fac`, `/api/netixlan`, `/api/net`, `/api/org` |
| Data type | Metadata: exchanges, facilities (lat/lon), connected networks, ASNs, provisioned port speed, `url_stats` |
| Format | JSON (`{ "data": [...] }`) |
| Authentication | Public. Optional API key (`PEERINGDB_API_KEY`) raises rate limits. |
| Refresh frequency | Daily full sync |
| Rate limits | Anonymous clients get HTTP 429 when requests are close together; GIXO spaces requests 3.5 s apart per host |
| Licensing | PeeringDB Acceptable Use Policy; attribution |
| Verification | **Tested.** 1,336 exchanges (779 with `url_stats`); facility coordinates present |
| Limitations | `speed` is provisioned port speed in Mbit/s, not traffic or switch capacity. `url_stats` usually points to HTML dashboards; GIXO converts IXP Manager grapher PNG links to their JSON form and ignores the rest. |

### Euro-IX IXPDB

| Field | Value |
|---|---|
| Provider | Euro-IX IXPDB |
| Official URL | https://api.ixpdb.net/docs/ |
| Endpoint | `GET https://api.ixpdb.net/v1/provider/list`, `GET https://api.ixpdb.net/v1/traffic/list` (also `/provider/{id}`, `/provider/{id}/participants`, `/participant/list`) |
| Data type | Metadata: exchanges, participant counts, MANRS flag, PeeringDB id, `apis.ixfexport` and `apis.traffic` URLs |
| Format | JSON array |
| Authentication | Public |
| Refresh frequency | Daily |
| Rate limits | None observed |
| Licensing | Euro-IX IXPDB terms; attribution |
| Verification | **Tested.** 1,144 providers, 403 IX-F export URLs, 68 entries in `/traffic/list`. Ingestion healthy in CI 2026-12-03. |
| Limitations | Hosts no traffic values. No coordinates. Returns zeroed placeholder records (id 0) that are dropped. **Five PeeringDB ids are claimed by two providers each** (e.g. two Barcelona-IX records); this made GIXO's ingestion fail in the 2026-12-02 CI run (`ON CONFLICT DO UPDATE cannot affect row a second time`). Fixed on 2026-12-03 by merging per exchange; covered by a regression test replaying the recorded response. |

### Packet Clearing House (PCH)

| Field | Value |
|---|---|
| Provider | Packet Clearing House |
| Official URL | https://www.pch.net/ixp/data |
| Endpoint | `GET https://www.pch.net/api/ixp/directory/Active` (also `/directory/id/{id}`, `/subnets/{id}`) |
| Data type | Metadata (directory, lat/lon, participants) and a periodic traffic snapshot (`traf`, `avg`, `trgh`, `updt`) |
| Format | JSON |
| Authentication | Public |
| Refresh frequency | Daily; the snapshot dates themselves span 2012 to the present |
| Rate limits | None observed |
| Licensing | **CC BY-NC-SA 3.0 Unported**: attribution, non-commercial, share-alike |
| Verification | **Tested.** 911 active exchanges, 634 with a non-zero traffic figure |
| Limitations | Traffic figures are kbit/s (verified empirically; the docs suggest otherwise), operator-reported and often years old. Stored as `periodic_snapshot`, never LIVE. |

### IX-F Member Export JSON

| Field | Value |
|---|---|
| Provider | Individual exchanges, schema by Euro-IX |
| Official URL | https://github.com/euro-ix/json-schemas |
| Endpoint | Per exchange, discovered from IXPDB `apis.ixfexport` (e.g. `https://www.inex.ie/ixp/api/v4/member-export/ixf/1.0`) |
| Data type | Metadata: members, ASNs, connection state, port speeds |
| Format | JSON, schema versions 0.6–1.0 |
| Authentication | Mostly public |
| Refresh frequency | Daily |
| Rate limits | Per operator; GIXO fetches each URL once per day with concurrency 6 |
| Licensing | Published by each operator |
| Verification | **Tested.** Audit: 12 of 12 sampled URLs valid (e.g. AMS-IX 1,114 members across 14 exchanges, IX Australia 270, AKL-IX 108). CI 2026-12-03: 285 export URLs discovered, 214 verified, 66 failing, 5 forbidden. |
| Limitations | One URL can describe several exchanges; GIXO indexes by `ixp_list` and fetches each URL once. Port speed is capacity, not traffic. |

### IXP Manager Grapher

| Field | Value |
|---|---|
| Provider | Exchanges running IXP Manager with public graphs |
| Official URL | https://docs.ixpmanager.org/ |
| Endpoint | `GET https://{host}/grapher/ixp?id={n}&type=log&period={day,week,month,year}` and `/grapher/infrastructure?...`, discovered from IXPDB `/traffic/list` and PeeringDB `url_stats` |
| Data type | **Traffic**, measured, directional |
| Format | MRTG-style JSON array: `[unix_ts, avg_in, avg_out, max_in, max_out]` |
| Authentication | Public on open installations; some return 403 |
| Refresh frequency | 5-minute samples; GIXO fetches `day` every 15 minutes, longer periods daily |
| Rate limits | Not published; GIXO uses concurrency 8 across hosts with per-host spacing |
| Licensing | Published by each operator |
| Verification | **Tested.** Audit: 54 of 68 `/traffic/list` endpoints returned valid series, 14 failed (403, 503, DNS, timeout). CI 2026-12-02: only 6 feeds discovered because the IXPDB step failed. CI 2026-12-03 (after the fix): 72 feeds discovered, 55 verified, 49 healthy, 1 stale, 13 failing, 4 forbidden; 48 exchanges LIVE from this provider. |
| Limitations | Values are already bits/s (verified in IXP Manager's `Mrtg.php`). Feeds can contain single-sample counter spikes, stored as published (see README). Some endpoints return all-zero rows for unused ports, or years-old data (e.g. `exchange7.net`, last sample 2016); these are classified by content, not by HTTP status. |

### DE-CIX public traffic API

| Field | Value |
|---|---|
| Provider | DE-CIX |
| Official URL | https://www.de-cix.net/en/locations |
| Endpoint | `GET https://www.de-cix.net/api/traffic/{CODE}/{2days,1month,1year}`; location codes discovered from the locations pages |
| Data type | **Traffic**, measured, aggregate |
| Format | JSON `{ meta: {...}, traffic: [{ clock: ms, value: bps }] }` |
| Authentication | Public for most locations |
| Refresh frequency | 5-minute points on `2days`; GIXO fetches every 15 minutes |
| Rate limits | Not published; GIXO spaces requests 0.5 s apart |
| Licensing | DE-CIX website terms; attribution |
| Verification | **Tested.** CI 2026-12-02: 14 locations healthy (FRA, DFW, DUS, HAM, IST, LEJ, LIS, MRS, MUC, PHX, PMO, RIC, RIO, SAO), 2 stale (MAD, NYC), 3 returned 403 on their last call (ASE, BCN, ORD), 6 returned 400 (no traffic API for that location: ATH, BGW, BWN, JKT, KUL, PEN). The `1year` series returned 403 for Frankfurt when recorded. CI 2026-12-03: 12 healthy, 7 forbidden on their last call, 6 with no API; 12 locations LIVE. |
| Limitations | Total only, no in/out split: stored with inbound and outbound as N/A. A source's health shows its most recent call, so a 403 on a history period can mark a location restricted even though its 2-day series works. |

### Internet Society Pulse

| Field | Value |
|---|---|
| Provider | Internet Society Pulse |
| Official URL | https://pulse.internetsociety.org/api/docs |
| Endpoint | `/api/ixp/stats`, `/api/ixp/info`, `/api/ixp/country` (from the published OpenAPI document) |
| Data type | Metadata and capacity summaries |
| Format | JSON / CSV |
| Authentication | **Bearer token required** |
| Refresh frequency | Periodic |
| Rate limits | Unknown |
| Licensing | Internet Society terms |
| Verification | **Unavailable**: HTTP 401 without a token (recorded) |
| Limitations | Set `ISOC_PULSE_API_TOKEN` to enable. Until then it appears in Data Sources as *auth required*. |

### Routing and other sources (audited, not ingested as traffic)

| Provider | Endpoint tested | Result | Why not used as traffic |
|---|---|---|---|
| CAIDA AS Rank / IXPs | `POST https://api.asrank.caida.org/v2/graphql`; `https://publicdata.caida.org/datasets/ixps/` | 200, quarterly dataset to 2025-07 | Topology metadata |
| RIPEstat | `https://stat.ripe.net/data/as-overview/data.json`, `/ris-peers/` | 200; slow or timing out on large ASNs; `ixp-country-jedi` 404 (deprecated) | Routing metadata |
| RIR delegated stats | `https://ftp.ripe.net/pub/stats/ripencc/delegated-ripencc-latest` | 200 | Allocation metadata |
| AMS-IX, LINX, IX.br | `stats.ams-ix.net`, `portal.linx.net`, `ix.br/trafego` | Reachable HTML / image graphs | No open machine-readable live feed; GIXO does not scrape images |
| RouteViews, MANRS | `routeviews.org`, `manrs.org` (MANRS flag comes via IXPDB) | Reachable | Routing / policy |

## Credentials

| Variable | Needed for | Without it |
|---|---|---|
| `PEERINGDB_API_KEY` | Higher PeeringDB rate limits | Works, slower, occasional 429 retries |
| `ISOC_PULSE_API_TOKEN` | Internet Society Pulse | Source stays *auth required* |
