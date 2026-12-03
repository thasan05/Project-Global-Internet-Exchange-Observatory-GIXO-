# GIXO live verification report

Generated 2026-12-03T08:02:37.037Z by scripts/verify-data.ts against a database populated only by the real ingestion pipeline.

## Invariants
- PASS — exchanges discovered: 1811 canonical exchanges
- PASS — at least one genuine traffic time-series ingested: 59 exchanges with measured time-series
- PASS — no negative rates: 0 rows
- PASS — aggregate-only feeds never split into in/out: 0 rows
- PASS — directional feeds never get a synthetic total: 0 rows
- PASS — LIVE only with a real sample < 30 min old: 0 violations
- PASS — no future timestamps: 0 rows
- PASS — unit sanity: no time-series exceeds 100 Tbps: ok
- PASS — no two PeeringDB IXs merged into one exchange: 0 exchanges

## Counts
```json
{
  "exchanges": 1811,
  "refs": 3414,
  "with_coords": 1399,
  "sources": 387,
  "verified_sources": 273,
  "measurements": 90702,
  "exchanges_with_timeseries": 59,
  "memberships": 84935,
  "distinct_asns": 21405,
  "daily_aggregates": 17667,
  "monthly_aggregates": 642,
  "earliest_ts": "2015-02-11 00:00:00+00",
  "latest_ts": "2026-12-03 08:02:11+00"
}
```
## Exchange availability
- METADATA_ONLY: 1309
- RECENT: 234
- HISTORICAL: 212
- LIVE: 48
- UNAVAILABLE: 8

## Sources by provider
| provider | kind | sources | verified | healthy | stale | failing | restricted |
|---|---|---|---|---|---|---|---|
| decix | directory | 1 | 1 | 1 | 0 | 0 | 0 |
| decix | traffic | 25 | 0 | 0 | 0 | 14 | 11 |
| isoc_pulse | enrichment | 1 | 0 | 0 | 0 | 0 | 1 |
| ixf | membership | 285 | 214 | 209 | 0 | 66 | 5 |
| ixpdb | directory | 1 | 1 | 1 | 0 | 0 | 0 |
| ixp_manager | traffic | 72 | 55 | 49 | 1 | 13 | 4 |
| pch | directory | 1 | 1 | 1 | 0 | 0 | 0 |
| peeringdb | directory | 1 | 1 | 1 | 0 | 0 | 0 |

## LIVE exchanges (latest sample)
| exchange | country | provider | sample (UTC) | inbound | outbound | aggregate |
|---|---|---|---|---|---|---|
| GNM-IX | NL | ixp_manager | 2026-12-03 08:00:00+00 | 8.97 Tbps | 9.82 Tbps | N/A |
| NAPAfrica IX Johannesburg | ZA | ixp_manager | 2026-12-03 07:56:23+00 | 4.64 Tbps | 4.65 Tbps | N/A |
| LONAP | GB | ixp_manager | 2026-12-03 08:00:12+00 | 1.64 Tbps | 1.64 Tbps | N/A |
| FL-IX | US | ixp_manager | 2026-12-03 08:00:00+00 | 1.27 Tbps | 1.27 Tbps | N/A |
| Frys-IX | NL | ixp_manager | 2026-12-03 08:00:00+00 | 1.26 Tbps | 1.26 Tbps | N/A |
| NAPAfrica IX Cape Town | ZA | ixp_manager | 2026-12-03 07:56:23+00 | 1.21 Tbps | 1.23 Tbps | N/A |
| Speed-IX | NL | ixp_manager | 2026-12-03 08:00:00+00 | 650.12 Gbps | 648.09 Gbps | N/A |
| BCIX | DE | ixp_manager | 2026-12-03 08:02:05+00 | 597.31 Gbps | 597.63 Gbps | N/A |
| INEX LAN1 | IE | ixp_manager | 2026-12-03 08:01:02+00 | 567.05 Gbps | 567.08 Gbps | N/A |
| Namex Rome | IT | ixp_manager | 2026-12-03 07:55:00+00 | 496.76 Gbps | 497.06 Gbps | N/A |
| BKNIX (Thailand) | TH | ixp_manager | 2026-12-03 08:02:11+00 | 391.11 Gbps | 379.76 Gbps | N/A |
| GR-IX::Athens | GR | ixp_manager | 2026-12-03 07:55:00+00 | 382.45 Gbps | 382.34 Gbps | N/A |
| Ninja-IX Phoenix | US | ixp_manager | 2026-12-03 07:55:00+00 | 351.37 Gbps | 351.22 Gbps | N/A |
| AIX | ID | ixp_manager | 2026-12-03 07:55:00+00 | 321.79 Gbps | 297.61 Gbps | N/A |
| NAPAfrica IX Durban | ZA | ixp_manager | 2026-12-03 07:56:23+00 | 296.61 Gbps | 296.33 Gbps | N/A |
| MINAP Milan | IT | ixp_manager | 2026-12-03 07:55:00+00 | 291.45 Gbps | 291.19 Gbps | N/A |
| CRIX | CR | ixp_manager | 2026-12-03 07:55:00+00 | 206.01 Gbps | 207.20 Gbps | N/A |
| Ohio IX | US | ixp_manager | 2026-12-03 07:55:00+00 | 183.77 Gbps | 181.47 Gbps | N/A |
| INEX LAN2 | IE | ixp_manager | 2026-12-03 08:01:02+00 | 166.83 Gbps | 166.83 Gbps | N/A |
| Hong Kong Global Internet Exchange | HK | ixp_manager | 2026-12-03 07:55:00+00 | 154.30 Gbps | 154.05 Gbps | N/A |
| MMIX Yangon | MM | ixp_manager | 2026-12-03 08:00:00+00 | 141.13 Gbps | 132.17 Gbps | N/A |
| Stuttgart-IX | DE | ixp_manager | 2026-12-03 07:55:00+00 | 141.12 Gbps | 141.18 Gbps | N/A |
| CIX | HR | ixp_manager | 2026-12-03 08:00:00+00 | 111.60 Gbps | 111.54 Gbps | N/A |
| NAP.EC - UIO | EC | ixp_manager | 2026-12-03 07:55:00+00 | 59.43 Gbps | 59.81 Gbps | N/A |
| InteRed Panama | PA | ixp_manager | 2026-12-03 07:58:27+00 | 52.60 Gbps | 51.14 Gbps | N/A |
| PIT DOMINICANO | DO | ixp_manager | 2026-12-03 07:55:00+00 | 52.22 Gbps | 57.35 Gbps | N/A |
| NAPVE CCS | VE | ixp_manager | 2026-12-03 08:00:18+00 | 41.81 Gbps | 41.87 Gbps | N/A |
| UIXP | UG | ixp_manager | 2026-12-03 07:57:40+00 | 30.11 Gbps | 30.13 Gbps | N/A |
| NAP.EC - GYE | EC | ixp_manager | 2026-12-03 07:55:00+00 | 27.54 Gbps | 27.54 Gbps | N/A |
| IX CDE SOCIEDAD ANONIMA | PY | ixp_manager | 2026-12-03 07:55:00+00 | 24.49 Gbps | 24.37 Gbps | N/A |
| Ninja-IX Las Vegas | US | ixp_manager | 2026-12-03 07:55:00+00 | 24.18 Gbps | 24.18 Gbps | N/A |
| DO-IX | DE | ixp_manager | 2026-12-03 07:55:00+00 | 20.77 Gbps | 5.24 Gbps | N/A |
| PIT Bolivia | BO | ixp_manager | 2026-12-03 07:55:00+00 | 11.19 Gbps | 11.16 Gbps | N/A |
| GR-IX::Thessaloniki | GR | ixp_manager | 2026-12-03 07:55:00+00 | 9.68 Gbps | 9.68 Gbps | N/A |
| IXpy | PY | ixp_manager | 2026-12-03 07:55:00+00 | 8.12 Gbps | 6.93 Gbps | N/A |
| NNENIX | US | ixp_manager | 2026-12-03 08:01:16+00 | 4.65 Gbps | 4.64 Gbps | N/A |
| DD-IX | DE | ixp_manager | 2026-12-03 08:00:00+00 | 4.28 Gbps | 4.28 Gbps | N/A |
| STIX.DO | DO | ixp_manager | 2026-12-03 07:50:00+00 | 2.84 Gbps | 4.83 Gbps | N/A |
| NVL-IX | GR | ixp_manager | 2026-12-03 07:55:00+00 | 338.69 Mbps | 540.35 Mbps | N/A |
| Ninja-IX Richmond | US | ixp_manager | 2026-12-03 07:55:00+00 | 323.06 Mbps | 323.07 Mbps | N/A |
| Ninja-IX Dallas | US | ixp_manager | 2026-12-03 07:55:00+00 | 169.48 Mbps | 169.63 Mbps | N/A |
| SBH-IX | BL | ixp_manager | 2026-12-03 07:55:00+00 | 142.07 Mbps | 483.55 Mbps | N/A |
| INEX Cork | IE | ixp_manager | 2026-12-03 08:01:02+00 | 111.15 Mbps | 111.26 Mbps | N/A |
| Harare IX | ZW | ixp_manager | 2026-12-03 07:55:00+00 | 97.14 Mbps | 97.77 Mbps | N/A |
| BKNIX Chiang Mai (Thailand) | TH | ixp_manager | 2026-12-03 08:02:11+00 | 24.80 Mbps | 21.62 Mbps | N/A |
| BFIX Bobo-Dioulasso | BF | ixp_manager | 2026-12-03 07:55:00+00 | 10.05 Mbps | 31.25 Mbps | N/A |
| VIX.VU | VU | ixp_manager | 2026-12-03 07:55:00+00 | 279.86 Kbps | 99.14 Kbps | N/A |
| Ninja-IX Sacramento | US | ixp_manager | 2026-12-03 07:55:00+00 | 48.88 Kbps | 245.54 Kbps | N/A |

## Traffic sources
| source | health | verification | HTTP | newest sample | note |
|---|---|---|---|---|---|
| decix:ASE | restricted | restricted | 403 |  | HTTP 403: access forbidden |
| decix:ATH | failing | unavailable | 400 |  | http: HTTP 400 |
| decix:BCN | failing | unavailable | 400 |  | http: HTTP 400 |
| decix:BGW | failing | unavailable | 400 |  | http: HTTP 400 |
| decix:BWN | failing | unavailable | 400 |  | http: HTTP 400 |
| decix:DFW | restricted | restricted | 403 | 2026-12-03 07:30:00+00 | HTTP 403: access forbidden |
| decix:DUS | restricted | restricted | 403 | 2026-12-03 07:30:00+00 | HTTP 403: access forbidden |
| decix:FRA | failing | unavailable | 400 |  | http: HTTP 400 |
| decix:HAM | restricted | restricted | 403 | 2026-12-03 07:30:00+00 | HTTP 403: access forbidden |
| decix:IST | restricted | restricted | 403 | 2026-12-03 07:30:00+00 | HTTP 403: access forbidden |
| decix:JKT | failing | unavailable | 400 |  | http: HTTP 400 |
| decix:KUL | failing | unavailable | 400 |  | http: HTTP 400 |
| decix:LEJ | failing | unavailable | 400 |  | http: HTTP 400 |
| decix:LIS | restricted | restricted | 403 | 2026-12-03 07:30:00+00 | HTTP 403: access forbidden |
| decix:MAD | restricted | restricted | 403 | 2026-12-03 07:30:00+00 | HTTP 403: access forbidden |
| decix:MRS | failing | unavailable | 400 |  | http: HTTP 400 |
| decix:MUC | restricted | restricted | 403 | 2026-12-03 07:30:00+00 | HTTP 403: access forbidden |
| decix:NYC | restricted | restricted | 403 | 2026-12-03 07:30:00+00 | HTTP 403: access forbidden |
| decix:ORD | failing | unavailable | 400 |  | http: HTTP 400 |
| decix:PEN | failing | unavailable | 400 |  | http: HTTP 400 |
| decix:PHX | failing | unavailable | 400 |  | http: HTTP 400 |
| decix:PMO | failing | unavailable | 400 |  | http: HTTP 400 |
| decix:RIC | failing | unavailable | 400 |  | http: HTTP 400 |
| decix:RIO | restricted | restricted | 403 | 2026-12-03 07:30:00+00 | HTTP 403: access forbidden |
| decix:SAO | restricted | restricted | 403 | 2026-12-03 07:30:00+00 | HTTP 403: access forbidden |
| ixp_manager:aix.area31.id/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:atl.communityix.org/grapher/ixp | restricted | restricted | 403 |  | HTTP 403: access forbidden |
| ixp_manager:bfixmanager.bfix.bf/grapher/infrastructure?id=1 | degraded | verified | 200 |  | endpoint responds but published no non-zero samples (399 zero/empty rows) |
| ixp_manager:bfixmanager.bfix.bf/grapher/infrastructure?id=2 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:hkgix.org/grapher/infrastructure?id=2 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:intwww.cix.hr/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 08:00:00+00 |  |
| ixp_manager:ix.nap.africa/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 07:56:23+00 |  |
| ixp_manager:ix.nap.africa/grapher/infrastructure?id=2 | healthy | verified | 200 | 2026-12-03 07:56:23+00 |  |
| ixp_manager:ix.nap.africa/grapher/infrastructure?id=3 | healthy | verified | 200 | 2026-12-03 07:56:23+00 |  |
| ixp_manager:ixp.exchange7.net/grapher/infrastructure?id=1 | stale | verified | 200 | 2016-02-11 07:03:36+00 | newest sample is 3948 days old |
| ixp_manager:ixp.gabix.ga/grapher/infrastructure?id=2 | restricted | restricted | 403 |  | HTTP 403: access forbidden |
| ixp_manager:ixpmanager.bknix.co.th/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 08:02:11+00 |  |
| ixp_manager:ixpmanager.bknix.co.th/grapher/infrastructure?id=2 | healthy | verified | 200 | 2026-12-03 08:02:11+00 |  |
| ixp_manager:ixpmanager.crix.cr/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:ixpmanager.frys-ix.net/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 08:00:00+00 |  |
| ixp_manager:ixpmanager.gnm-ix.net/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 08:00:00+00 |  |
| ixp_manager:ixpmanager.mm-ix.net:9654/grapher/ixp | healthy | verified | 200 | 2026-12-03 08:00:00+00 |  |
| ixp_manager:ixpmanager.nap.com.ve/grapher/infrastructure?id=2 | healthy | verified | 200 | 2026-12-03 08:00:18+00 |  |
| ixp_manager:ixpmanager.ohioix.net/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:ixpmanager.sbh-ix.fr/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:ixpmng1.aeprovi.org.ec/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:ixpmng1.aeprovi.org.ec/grapher/infrastructure?id=2 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:ixp.nnenix.net/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 08:01:16+00 |  |
| ixp_manager:manage.regpex.tr/grapher/infrastructure?id=1 | failing | unavailable | 503 |  | http: HTTP 503 |
| ixp_manager:manager.minap.it/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:manager.ropnix.com/grapher/infrastructure?id=1 | failing | unavailable |  |  | network: network error: fetch failed |
| ixp_manager:my.fl-ix.net/grapher/ixp | healthy | verified | 200 | 2026-12-03 08:00:00+00 |  |
| ixp_manager:my.namex.it/grapher/ixp?id=1 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:my.speed-ix.net/grapher/ixp?id=1 | healthy | verified | 200 | 2026-12-03 08:00:00+00 |  |
| ixp_manager:nova.communityix.org/grapher/ixp | restricted | restricted | 403 |  | HTTP 403: access forbidden |
| ixp_manager:nvl-ix.com/grapher/ixp?id=1 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:portal.andespark-ixp.net/grapher/infrastructure?id=1 | failing | unavailable |  |  | network: network error: fetch failed |
| ixp_manager:portal.cloudsingularity.exchange/grapher/infrastructure?id=1 | failing | unavailable |  |  | network: network error: fetch failed |
| ixp_manager:portal.dd-ix.net/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 08:00:00+00 |  |
| ixp_manager:portal.do-ix.net/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:portal.gr-ix.gr/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:portal.gr-ix.gr/grapher/infrastructure?id=3 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:portal.hix.org.zw/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:portal.intered.org.pa/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 07:58:27+00 |  |
| ixp_manager:portal.inter-ix.net/grapher/infrastructure?id=1 | restricted | restricted | 403 |  | HTTP 403: access forbidden |
| ixp_manager:portal.inx.net.za/grapher/infrastructure?id=1 | failing | unavailable |  |  | network: network error: fetch failed |
| ixp_manager:portal.inx.net.za/grapher/infrastructure?id=2 | failing | unavailable |  |  | network: network error: fetch failed |
| ixp_manager:portal.inx.net.za/grapher/infrastructure?id=4 | failing | unavailable |  |  | network: network error: fetch failed |
| ixp_manager:portal.ixcde.com.py/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:portal.ixcde.com.py/grapher/ixp?id=1 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:portal.ix.py/grapher/infrastructure?id=2 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:portal.ixsal.sv/grapher/infrastructure?id=1 | failing | unavailable |  |  | network: network error: fetch failed |
| ixp_manager:portal.lonap.net/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 08:00:12+00 |  |
| ixp_manager:portal.ninja-ix.net/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:portal.ninja-ix.net/grapher/infrastructure?id=10 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:portal.ninja-ix.net/grapher/infrastructure?id=13 | degraded | verified | 200 |  | endpoint responds but published no non-zero samples (399 zero/empty rows) |
| ixp_manager:portal.ninja-ix.net/grapher/infrastructure?id=15 | degraded | verified | 200 |  | endpoint responds but published no non-zero samples (399 zero/empty rows) |
| ixp_manager:portal.ninja-ix.net/grapher/infrastructure?id=6 | degraded | verified | 200 |  | endpoint responds but published no non-zero samples (399 zero/empty rows) |
| ixp_manager:portal.ninja-ix.net/grapher/infrastructure?id=7 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:portal.ninja-ix.net/grapher/infrastructure?id=8 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:portal.ninja-ix.net/grapher/infrastructure?id=9 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:portal.pit.bo/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:portal.pitdominicano.com/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:portal.s-ix.de/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:portal.sthix.net/grapher/infrastructure?id=1 | failing | unavailable |  |  | network: network error: fetch failed |
| ixp_manager:portal.sthix.net/grapher/infrastructure?id=3 | failing | unavailable |  |  | network: network error: fetch failed |
| ixp_manager:portal.sthix.net/grapher/infrastructure?id=4 | failing | unavailable |  |  | network: network error: fetch failed |
| ixp_manager:portal.sthix.net/grapher/infrastructure?id=5 | failing | unavailable |  |  | network: network error: fetch failed |
| ixp_manager:portal.stix.do/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 07:50:00+00 |  |
| ixp_manager:portal.thescax.net/grapher/infrastructure?id=1 | failing | unavailable |  |  | network: network error: fetch failed |
| ixp_manager:portal.uixp.co.ug/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 07:57:40+00 |  |
| ixp_manager:portal.vix.vu/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 07:55:00+00 |  |
| ixp_manager:socios.ixgdl.com.mx/grapher/infrastructure?id=1 | degraded | verified | 200 |  | feed not linked to an exchange |
| ixp_manager:www.bcix.de/ixp/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 08:02:05+00 |  |
| ixp_manager:www.inex.ie/ixp/grapher/infrastructure?id=1 | healthy | verified | 200 | 2026-12-03 08:01:02+00 |  |
| ixp_manager:www.inex.ie/ixp/grapher/infrastructure?id=2 | healthy | verified | 200 | 2026-12-03 08:01:02+00 |  |
| ixp_manager:www.inex.ie/ixp/grapher/infrastructure?id=3 | healthy | verified | 200 | 2026-12-03 08:01:02+00 |  |