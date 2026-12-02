/**
 * Record REAL provider responses as test fixtures, with provenance.
 * Run in an environment with open internet access (CI does this in .github/workflows/live-verification.yml).
 * Each fixture: tests/fixtures/recorded/<name>.json = { provenance, body }.
 * Large directory responses are recorded through provider-side filters (e.g. PeeringDB ?country__in=)
 * so the fixture is still a byte-for-byte provider response, never hand-edited.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { USER_AGENT } from "../src/lib/ingestion/http";

const OUT = path.join(process.cwd(), "tests", "fixtures", "recorded");
fs.mkdirSync(OUT, { recursive: true });

interface Provenance {
  url: string;
  fetched_at: string;
  http_status: number | null;
  content_type: string | null;
  bytes: number;
  sha256: string;
  note?: string;
  error?: string;
}

async function record(name: string, url: string, opts: { note?: string; headers?: Record<string, string>; asText?: boolean } = {}) {
  const fetched_at = new Date().toISOString();
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 45_000);
    const res = await fetch(url, { headers: { "User-Agent": USER_AGENT, ...(opts.headers ?? {}) }, signal: ctrl.signal });
    clearTimeout(t);
    const text = await res.text();
    let body: unknown = text;
    if (!opts.asText) {
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    }
    const provenance: Provenance = {
      url,
      fetched_at,
      http_status: res.status,
      content_type: res.headers.get("content-type"),
      bytes: Buffer.byteLength(text),
      sha256: createHash("sha256").update(text).digest("hex"),
      note: opts.note,
    };
    fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify({ provenance, body }, null, 1));
    console.log(`${res.status} ${name} ${provenance.bytes}B`);
    return { status: res.status, body };
  } catch (e) {
    const provenance: Provenance = { url, fetched_at, http_status: null, content_type: null, bytes: 0, sha256: "", error: (e as Error).message };
    fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify({ provenance, body: null }, null, 1));
    console.log(`ERR ${name} ${(e as Error).message}`);
    return { status: 0, body: null };
  }
}

const pdb = "https://www.peeringdb.com/api";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // Euro-IX IXPDB
  await record("ixpdb-provider-list", "https://api.ixpdb.net/v1/provider/list");
  const tl = await record("ixpdb-traffic-list", "https://api.ixpdb.net/v1/traffic/list");

  // PeeringDB — provider-side filtered to a few countries to keep fixtures small.
  const ix = await record("peeringdb-ix-IE-ZA-NZ", `${pdb}/ix?status=ok&country__in=IE,ZA,NZ`);
  await sleep(4000);
  const ids = ((ix.body as { data?: { id: number }[] })?.data ?? []).map((x) => x.id).join(",");
  if (ids) {
    await record("peeringdb-ixfac-IE-ZA-NZ", `${pdb}/ixfac?status=ok&fields=ix_id,fac_id&ix_id__in=${ids}`);
    await sleep(4000);
    await record("peeringdb-netixlan-IE-ZA-NZ", `${pdb}/netixlan?status=ok&fields=ix_id,net_id,asn,speed,is_rs_peer,operational&ix_id__in=${ids}`);
    await sleep(4000);
  }
  await record("peeringdb-fac-IE-ZA-NZ", `${pdb}/fac?status=ok&fields=id,name,city,country,latitude,longitude&country__in=IE,ZA,NZ`);

  // PCH (CC BY-NC-SA 3.0, © Packet Clearing House) — full active directory.
  await record("pch-directory-active", "https://www.pch.net/api/ixp/directory/Active", { note: "CC BY-NC-SA 3.0 Unported, (c) Packet Clearing House" });

  // IXP Manager grapher: a live feed at several periods, a stale feed, and failure cases from the traffic list.
  await record("grapher-inex-infra1-day", "https://www.inex.ie/ixp/grapher/infrastructure?id=1&type=log&category=bits&period=day");
  await record("grapher-inex-infra1-week", "https://www.inex.ie/ixp/grapher/infrastructure?id=1&type=log&category=bits&period=week");
  await record("grapher-inex-infra1-year", "https://www.inex.ie/ixp/grapher/infrastructure?id=1&type=log&category=bits&period=year");
  await record("grapher-napafrica-infra1-day", "https://ix.nap.africa/grapher/infrastructure?id=1&type=log&category=bits&period=day");
  await record("grapher-exchange7-day", "https://ixp.exchange7.net/grapher/infrastructure?id=1&type=log&category=bits&period=day", { note: "audited 2026-12-01 as returning 2016 timestamps (stale feed)" });
  await record("grapher-gabix-infra2-day", "https://ixp.gabix.ga/grapher/infrastructure?id=2&type=log&category=bits&period=day", { note: "audited 2026-12-01 as HTTP 403" });
  // Every grapher URL from the IXPDB traffic list: status only (for the audit), body not kept.
  const probes: { url: string; status: number | null; points: number | null; newest: number | null; error?: string }[] = [];
  for (const t of (tl.body as { url: string }[]) ?? []) {
    const url = t.url.includes("category=") ? t.url : `${t.url}&category=bits`;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 20_000);
      const r = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal: ctrl.signal });
      clearTimeout(timer);
      const txt = await r.text();
      let points: number | null = null;
      let newest: number | null = null;
      try {
        const j = JSON.parse(txt);
        if (Array.isArray(j)) {
          points = j.length;
          newest = Math.max(...j.map((row: number[]) => Number(row[0])).filter(Number.isFinite));
        }
      } catch {
        /* not json */
      }
      probes.push({ url, status: r.status, points, newest });
    } catch (e) {
      probes.push({ url, status: null, points: null, newest: null, error: (e as Error).message });
    }
  }
  fs.writeFileSync(path.join(OUT, "grapher-traffic-list-probe.json"), JSON.stringify({ provenance: { fetched_at: new Date().toISOString(), note: "status of every IXPDB traffic-list URL" }, body: probes }, null, 1));

  // DE-CIX
  await record("decix-fra-2days", "https://www.de-cix.net/api/traffic/FRA/2days");
  await record("decix-fra-1year", "https://www.de-cix.net/api/traffic/FRA/1year");
  await record("decix-locations-html", "https://www.de-cix.net/en/locations", { asText: true });
  await record("decix-frankfurt-statistics-html", "https://www.de-cix.net/en/locations/frankfurt/statistics", { asText: true });

  // IX-F member exports (small ones).
  await record("ixf-3am", "https://3am.network/export.json");
  await record("ixf-ix-nz", "https://portal.ix.nz/api/participants.json");

  // ISOC Pulse without credentials (documents the 401).
  await record("isoc-pulse-ixp-stats-noauth", "https://pulse.internetsociety.org/api/ixp/stats");
  await record("isoc-pulse-openapi", "https://pulse.internetsociety.org/api/openapi.json");

  // IXP Manager source code used to verify the grapher unit (bits = bytes * 8).
  await record("ixpmanager-mrtg-php", "https://raw.githubusercontent.com/inex/IXP-Manager/main/app/Utils/Grapher/Mrtg.php", { asText: true });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
