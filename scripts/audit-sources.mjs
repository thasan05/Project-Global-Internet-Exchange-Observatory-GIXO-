import fs from "node:fs";

// Phase 1 Public API & Feed Audit Script for GIXO
// Probes all public IXP directories, IX-F exports, IXP Manager Grapher endpoints, and additional telemetry sources.

const UA = "GIXO-Observatory-Audit/1.0 (+https://github.com/thasan05/Project-Global-Internet-Exchange-Observatory-GIXO-)";

async function fetchWithMeta(url, options = {}) {
  const timeoutMs = options.timeoutMs ?? 15000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  try {
    const res = await fetch(url, {
      method: options.method ?? "GET",
      headers: {
        "User-Agent": UA,
        Accept: "application/json, text/plain, text/html, */*",
        ...(options.headers ?? {}),
      },
      body: options.body,
      signal: controller.signal,
      redirect: "follow",
    });
    const text = await res.text();
    clearTimeout(timer);
    return {
      url,
      ok: res.ok,
      status: res.status,
      contentType: res.headers.get("content-type") ?? "",
      ms: Date.now() - started,
      bytes: Buffer.byteLength(text, "utf8"),
      text,
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      url,
      ok: false,
      status: 0,
      contentType: "",
      ms: Date.now() - started,
      bytes: 0,
      error: err?.name === "AbortError" ? `Timeout after ${timeoutMs}ms` : (err?.message ?? String(err)),
      text: "",
    };
  }
}

async function runBatch(items, concurrency, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

async function main() {
  const report = { auditedAt: new Date().toISOString() };

  // A. Euro-IX IXPDB
  console.log("=== A. Euro-IX IXPDB ===");
  const ixpdbProv = await fetchWithMeta("https://api.ixpdb.net/v1/provider/list", { timeoutMs: 25000 });
  const providers = ixpdbProv.ok ? JSON.parse(ixpdbProv.text) : [];
  const withIxf = providers.filter((p) => p.apis?.ixfexport);
  const withTraffic = providers.filter((p) => p.apis?.traffic);
  const provSample = providers.find((p) => p.participant_count > 0) ?? providers[0];
  const ixpdbDetail = provSample ? await fetchWithMeta(`https://api.ixpdb.net/v1/provider/${provSample.id}`) : null;
  const ixpdbParts = provSample ? await fetchWithMeta(`https://api.ixpdb.net/v1/provider/${provSample.id}/participants`) : null;
  const ixpdbAllParts = await fetchWithMeta("https://api.ixpdb.net/v1/participant/list", { timeoutMs: 25000 });
  const ixpdbTrafficList = await fetchWithMeta("https://api.ixpdb.net/v1/traffic/list");
  const trafficEntries = ixpdbTrafficList.ok ? JSON.parse(ixpdbTrafficList.text) : [];
  const ixpdbDocs = await fetchWithMeta("https://api.ixpdb.net/docs/");
  report.ixpdb = {
    providerListStatus: ixpdbProv.status,
    providerCount: providers.length,
    withIxfExport: withIxf.length,
    withTrafficUrl: withTraffic.length,
    trafficListCount: trafficEntries.length,
    providerKeys: providers[0] ? Object.keys(providers[0]) : [],
    detailStatus: ixpdbDetail?.status,
    detailKeys: ixpdbDetail?.ok ? Object.keys(JSON.parse(ixpdbDetail.text)) : [],
    participantsSampleStatus: ixpdbParts?.status,
    participantsSampleKeys: ixpdbParts?.ok ? Object.keys(JSON.parse(ixpdbParts.text)[0] ?? {}) : [],
    allParticipantsStatus: ixpdbAllParts.status,
    allParticipantsCount: ixpdbAllParts.ok ? JSON.parse(ixpdbAllParts.text).length : 0,
    docsStatus: ixpdbDocs.status,
  };
  console.log(JSON.stringify(report.ixpdb, null, 2));

  // B. PeeringDB
  console.log("=== B. PeeringDB ===");
  const pdbIxAll = await fetchWithMeta("https://www.peeringdb.com/api/ix?limit=2000", { timeoutMs: 25000 });
  const pdbIxList = pdbIxAll.ok ? (JSON.parse(pdbIxAll.text).data ?? []) : [];
  const pdbWithUrlStats = pdbIxList.filter((x) => x.url_stats && x.url_stats.trim() !== "");
  const pdbWithIxf = pdbIxList.filter((x) => x.ixf_ixp_member_list_url && x.ixf_ixp_member_list_url.trim() !== "");
  const pdbOther = {};
  for (const ep of ["ixlan", "netixlan", "net", "ixfac", "fac", "org"]) {
    const r = await fetchWithMeta(`https://www.peeringdb.com/api/${ep}?limit=2`);
    pdbOther[ep] = {
      status: r.status,
      ms: r.ms,
      keys: r.ok ? Object.keys(JSON.parse(r.text).data?.[0] ?? {}) : [],
      err: r.ok ? undefined : r.text.slice(0, 140),
    };
  }
  report.peeringdb = {
    ixStatus: pdbIxAll.status,
    ixCount: pdbIxList.length,
    withUrlStats: pdbWithUrlStats.length,
    withIxfUrl: pdbWithIxf.length,
    ixKeys: pdbIxList[0] ? Object.keys(pdbIxList[0]) : [],
    endpoints: pdbOther,
    sampleUrlStats: pdbWithUrlStats.slice(0, 8).map((x) => ({ id: x.id, name: x.name, url_stats: x.url_stats })),
  };
  console.log(JSON.stringify(report.peeringdb, null, 2));

  // C. PCH
  console.log("=== C. PCH ===");
  const pchHtml = await fetchWithMeta("https://www.pch.net/ixp/data");
  const pchEndpoints = [...new Set([...pchHtml.text.matchAll(/https?:\/\/www\.pch\.net\/api\/[^\s"'<>)]+|\/api\/[^\s"'<>)]+/g)].map((m) => m[0]))];
  const pchActive = await fetchWithMeta("https://www.pch.net/api/ixp/directory/Active", { timeoutMs: 25000 });
  const pchRows = pchActive.ok ? JSON.parse(pchActive.text) : [];
  const pchDetailTest = pchRows[0] ? await fetchWithMeta(`https://www.pch.net/api/ixp/directory/id/${pchRows[0].id}`) : null;
  const pchSubnetsTest = pchRows[0] ? await fetchWithMeta(`https://www.pch.net/api/ixp/subnet_details/${pchRows[0].id}`) : null;
  report.pch = {
    docsStatus: pchHtml.status,
    discoveredApiLinks: pchEndpoints,
    activeStatus: pchActive.status,
    activeCount: pchRows.length,
    sampleKeys: pchRows[0] ? Object.keys(pchRows[0]) : [],
    sampleRow: pchRows[0],
    detailStatus: pchDetailTest?.status,
    subnetsStatus: pchSubnetsTest?.status,
    withTrafficCount: pchRows.filter((r) => r.traf && Number(r.traf) > 0).length,
  };
  console.log(JSON.stringify(report.pch, null, 2));

  // D. ISOC Pulse
  console.log("=== D. ISOC Pulse ===");
  const pulseEndpoints = {};
  for (const p of ["/api/docs", "/api/openapi.json", "/api/ixp/stats", "/api/ixp/", "/api/ixps"]) {
    const r = await fetchWithMeta(`https://pulse.internetsociety.org${p}`);
    pulseEndpoints[p] = { status: r.status, ct: r.contentType, preview: r.text.slice(0, 220).replace(/\s+/g, " ") };
  }
  report.isocPulse = pulseEndpoints;
  console.log(JSON.stringify(report.isocPulse, null, 2));

  // E. IX-F JSON sample (12 endpoints from IXPDB)
  console.log("=== E. IX-F JSON Sample ===");
  const ixfSample = withIxf.slice(0, 12);
  const ixfResults = await runBatch(ixfSample, 6, async (p) => {
    const r = await fetchWithMeta(p.apis.ixfexport, { timeoutMs: 10000 });
    let parsed = null;
    if (r.ok) {
      try {
        const j = JSON.parse(r.text);
        parsed = {
          version: j.version,
          timestamp: j.timestamp,
          ixpCount: j.ixp_list?.length ?? 0,
          memberCount: j.member_list?.length ?? 0,
          sampleMemberKeys: j.member_list?.[0] ? Object.keys(j.member_list[0]) : [],
        };
      } catch (e) {
        parsed = { parseError: e.message };
      }
    }
    return { ixpId: p.id, name: p.name, url: p.apis.ixfexport, status: r.status, ms: r.ms, error: r.error, parsed };
  });
  report.ixfSample = ixfResults;
  console.log(JSON.stringify(ixfResults, null, 2));

  // F. IXP Manager Grapher API — ALL 68 entries in IXPDB /traffic/list
  console.log("=== F. IXP Manager Grapher API (all 68 IXPDB traffic endpoints) ===");
  const grapherResults = await runBatch(trafficEntries, 8, async (entry) => {
    const r = await fetchWithMeta(entry.url, { timeoutMs: 12000 });
    let kind = "unknown";
    let points = 0;
    let latestPoint = null;
    let earliestPoint = null;
    if (r.ok) {
      const trimmed = r.text.trim();
      if (trimmed.startsWith("[")) {
        try {
          const arr = JSON.parse(trimmed);
          kind = "mrtg_json_array";
          points = arr.length;
          if (arr.length > 0) {
            earliestPoint = arr[0];
            latestPoint = arr[arr.length - 1];
          }
        } catch {
          kind = "invalid_json";
        }
      } else if (trimmed.startsWith("{")) {
        kind = "json_object";
      } else if (trimmed.startsWith("<")) {
        kind = "html_or_xml";
      }
    }
    return {
      ixp: entry.ixp,
      url: entry.url,
      ok: r.ok,
      status: r.status,
      ms: r.ms,
      ct: r.contentType,
      kind,
      points,
      earliestTs: Array.isArray(earliestPoint) ? earliestPoint[0] : null,
      latestPoint,
      error: r.error,
    };
  });
  const okGrapher = grapherResults.filter((x) => x.kind === "mrtg_json_array" && x.points > 0);
  report.ixpManagerGrapher = {
    totalTested: grapherResults.length,
    http200Count: grapherResults.filter((x) => x.ok).length,
    validMrtgJsonCount: okGrapher.length,
    failedOrNonJsonCount: grapherResults.length - okGrapher.length,
    results: grapherResults,
  };
  console.log(`Grapher valid MRTG JSON: ${okGrapher.length} / ${grapherResults.length}`);
  console.log(JSON.stringify(grapherResults.slice(0, 15), null, 2));

  // Verify IXP Manager Grapher units from docs + live INEX html
  const grapherDocs = await fetchWithMeta("https://docs.ixpmanager.org/latest/features/grapher/");
  const inexHtml = await fetchWithMeta("https://www.inex.ie/ixp/statistics/ixp");
  report.grapherUnitCheck = {
    docsStatus: grapherDocs.status,
    docsSnippet: grapherDocs.text.match(/.{0,140}(bits|bytes|type=log|mrtg).{0,140}/gi)?.slice(0, 8) ?? [],
    inexHtmlStatus: inexHtml.status,
    inexSnippet: inexHtml.text.match(/.{0,120}(Gbps|Tbps|Mbps|bits\/s|bytes\/s|Current|Max|Peak).{0,120}/gi)?.slice(0, 8) ?? [],
  };
  console.log("Grapher unit clues:", JSON.stringify(report.grapherUnitCheck, null, 2));

  // G. Additional Sources
  console.log("=== G. Additional Sources ===");
  const extras = [
    { name: "RIPEstat country-resource-list", url: "https://stat.ripe.net/data/country-resource-list/data.json?resource=NL" },
    { name: "RIPEstat ixp-country-jedi", url: "https://stat.ripe.net/data/ixp-country-jedi/data.json?country=NL" },
    { name: "RIPEstat as-overview", url: "https://stat.ripe.net/data/as-overview/data.json?resource=AS1200" },
    { name: "RIPE RIS peers", url: "https://stat.ripe.net/data/ris-peers/data.json?resource=AS1200" },
    { name: "CAIDA AS Rank GraphQL", url: "https://api.asrank.caida.org/v2/graphql", method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: "{ asns(first:2){ totalCount edges{ node{ asn asnName country{ iso } } } } }" }) },
    { name: "CAIDA IXP datasets", url: "https://publicdata.caida.org/datasets/ixps/" },
    { name: "RouteViews", url: "https://www.routeviews.org/routeviews/" },
    { name: "MANRS IXP page", url: "https://manrs.org/ixps/" },
    { name: "RIPE NCC delegated stats", url: "https://ftp.ripe.net/pub/stats/ripencc/delegated-ripencc-latest", timeoutMs: 15000 },
    { name: "IX.br JSON/API probe", url: "https://ix.br/trafego/agregado/" },
    { name: "AMS-IX stats probe", url: "https://www.ams-ix.net/ams/documentation/total-stats" },
    { name: "DE-CIX stats probe", url: "https://www.de-cix.net/en/locations/frankfurt/statistics" },
    { name: "BKNIX stats probe", url: "https://bknix.co.th/en/statistics/traffic/" },
    { name: "LONAP stats probe", url: "https://www.lonap.net/stats/" },
  ];
  const extraResults = await runBatch(extras, 5, async (s) => {
    const r = await fetchWithMeta(s.url, { method: s.method, headers: s.headers, body: s.body, timeoutMs: s.timeoutMs ?? 15000 });
    return {
      name: s.name,
      url: s.url,
      ok: r.ok,
      status: r.status,
      ms: r.ms,
      ct: r.contentType,
      bytes: r.bytes,
      error: r.error,
      preview: r.text.slice(0, 220).replace(/\s+/g, " "),
    };
  });
  report.additionalSources = extraResults;
  console.log(JSON.stringify(extraResults, null, 2));

  fs.writeFileSync("scripts/audit-report.json", JSON.stringify(report, null, 2));
  console.log("Saved full report to scripts/audit-report.json");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
