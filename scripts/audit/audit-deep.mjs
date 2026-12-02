import fs from "node:fs";

const UA = "GIXO-Observatory-Audit/1.0 (+https://github.com/thasan05/Project-Global-Internet-Exchange-Observatory-GIXO-)";

async function fetchText(url, opts = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 20000);
  const start = Date.now();
  try {
    const res = await fetch(url, {
      method: opts.method ?? "GET",
      headers: { "User-Agent": UA, ...(opts.headers ?? {}) },
      body: opts.body,
      signal: ctrl.signal,
    });
    const text = await res.text();
    clearTimeout(t);
    return { ok: res.ok, status: res.status, ms: Date.now() - start, ct: res.headers.get("content-type") ?? "", text };
  } catch (e) {
    clearTimeout(t);
    return { ok: false, status: 0, ms: Date.now() - start, ct: "", error: e?.message ?? String(e), text: "" };
  }
}

async function main() {
  const out = {};

  // 1. IXP Manager Grapher exact units in inex/IXP-Manager source
  const mrtgPaths = [
    "app/Services/Grapher/Backend/Mrtg.php",
    "app/Services/Grapher/Renderer/Json.php",
    "app/Http/Controllers/Services/Grapher/ApiController.php",
    "app/Http/Controllers/Services/Grapher.php",
    "app/Services/Grapher/Graph.php",
    "app/Services/Grapher/Graph/Infrastructure.php",
  ];
  out.ixpManagerSource = {};
  for (const p of mrtgPaths) {
    const r = await fetchText(`https://raw.githubusercontent.com/inex/IXP-Manager/master/${p}`);
    if (r.ok) {
      out.ixpManagerSource[p] = {
        status: r.status,
        len: r.text.length,
        multiplierMatches: r.text.match(/.{0,100}(\*\s*8|bits|bytes|log\(|data\().{0,100}/gi)?.slice(0, 12) ?? [],
      };
    } else {
      const rMain = await fetchText(`https://raw.githubusercontent.com/inex/IXP-Manager/main/${p}`);
      out.ixpManagerSource[p] = {
        status: rMain.status,
        len: rMain.text.length,
        multiplierMatches: rMain.text.match(/.{0,100}(\*\s*8|bits|bytes|log\(|data\().{0,100}/gi)?.slice(0, 12) ?? [],
      };
    }
  }

  // Also check INEX grapher MRTG doc page directly & INEX public HTML page
  const inexHtml = await fetchText("https://www.inex.ie/ixp/statistics/ixp");
  out.inexHtmlNumbers = inexHtml.text.match(/[\d.,]+\s*(?:Gbps|Tbps|Mbps|b\/s|B\/s)/gi)?.slice(0, 20) ?? [];
  const mrtgDocs = await fetchText("https://docs.ixpmanager.org/latest/grapher/mrtg/");
  out.ixpManagerMrtgDocs = {
    status: mrtgDocs.status,
    snippets: mrtgDocs.text.match(/.{0,120}(bits|bytes|log|json|multiplier).{0,120}/gi)?.slice(0, 10) ?? [],
  };

  // 2. ISOC Pulse OpenAPI full paths
  const pulse = await fetchText("https://pulse.internetsociety.org/api/openapi.json");
  if (pulse.ok) {
    const spec = JSON.parse(pulse.text);
    out.isocPulse = {
      title: spec.info?.title,
      version: spec.info?.version,
      securitySchemes: spec.components?.securitySchemes,
      allPaths: Object.keys(spec.paths ?? {}),
      ixpSchemas: Object.fromEntries(
        Object.entries(spec.paths ?? {}).filter(([k]) => k.includes("ixp"))
      ),
    };
  }

  // 3. PeeringDB ixlan check (first 100) for IX-F URLs
  const ixlan = await fetchText("https://www.peeringdb.com/api/ixlan?limit=250");
  if (ixlan.ok) {
    const rows = JSON.parse(ixlan.text).data ?? [];
    out.peeringDbIxlanSample = {
      count: rows.length,
      keys: rows[0] ? Object.keys(rows[0]) : [],
      importEnabledCount: rows.filter((r) => r.ixf_ixp_import_enabled).length,
      urlVisibleCount: rows.filter((r) => r.ixf_ixp_member_list_url_visible).length,
    };
  }

  // 4. Operator APIs & public stats discovery (AMS-IX, DE-CIX, IX.br, LINX, CAIDA, RIPEstat, RouteViews)
  const amsHtml = await fetchText("https://www.ams-ix.net/ams/documentation/total-stats");
  const amsNext = amsHtml.text.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  out.amsIxProbe = {
    status: amsHtml.status,
    hasNextData: Boolean(amsNext),
    nextDataPreview: amsNext ? amsNext[1].slice(0, 800) : "",
    apiUrls: [...new Set(amsHtml.text.match(/https?:\/\/[^\s"'<>\\]+(?:api|stats|traffic|json)[^\s"'<>\\]*/gi) ?? [])].slice(0, 20),
  };

  const decixHtml = await fetchText("https://www.de-cix.net/en/locations/frankfurt/statistics");
  out.decixProbe = {
    status: decixHtml.status,
    apiUrls: [...new Set(decixHtml.text.match(/(?:https?:\/\/|\/)[^\s"'<>\\]*(?:stats|traffic|json|api|grafana|chart)[^\s"'<>\\]*/gi) ?? [])].slice(0, 25),
  };

  const ixbrHtml = await fetchText("https://ix.br/trafego/agregado/");
  out.ixbrProbe = {
    status: ixbrHtml.status,
    apiUrls: [...new Set(ixbrHtml.text.match(/(?:https?:\/\/|\/)[^\s"'<>\\]*(?:json|api|trafego|agregado|ptt|img|rrd)[^\s"'<>\\]*/gi) ?? [])].slice(0, 25),
  };

  const caidaFiles = await fetchText("https://publicdata.caida.org/datasets/ixps/");
  out.caidaIxps = {
    status: caidaFiles.status,
    links: [...new Set(Array.from(caidaFiles.text.matchAll(/href="([^"]+)"/g), (m) => m[1]))],
  };

  const ripeOverview = await fetchText("https://stat.ripe.net/data/as-overview/data.json?resource=AS1200", { timeoutMs: 25000 });
  const ripeJedi = await fetchText("https://stat.ripe.net/data/ixp-country-jedi/data.json?country=NL", { timeoutMs: 25000 });
  const ripeRis = await fetchText("https://stat.ripe.net/data/ris-peers/data.json?resource=193.0.0.0/21", { timeoutMs: 25000 });
  out.ripestat = {
    asOverview: { status: ripeOverview.status, ms: ripeOverview.ms, error: ripeOverview.error, preview: ripeOverview.text.slice(0, 220) },
    ixpCountryJedi: { status: ripeJedi.status, ms: ripeJedi.ms, error: ripeJedi.error, preview: ripeJedi.text.slice(0, 220) },
    risPeers: { status: ripeRis.status, ms: ripeRis.ms, error: ripeRis.error, preview: ripeRis.text.slice(0, 220) },
  };

  // Test IX-F / Grapher sample from IXPDB (inex, bcix, bknix, nap.africa, uixp, namex, gr-ix)
  const grapherCheck = await fetchText("https://www.inex.ie/ixp/grapher/infrastructure?id=1&type=png&period=day");
  const inexWeek = await fetchText("https://www.inex.ie/ixp/grapher/infrastructure?id=1&type=log&period=week");
  out.inexPeriods = {
    pngStatus: grapherCheck.status,
    pngCt: grapherCheck.ct,
    weekLogCount: inexWeek.ok ? JSON.parse(inexWeek.text).length : 0,
    weekSample: inexWeek.ok ? JSON.parse(inexWeek.text).slice(-3) : [],
  };

  fs.writeFileSync("scripts/audit-deep.json", JSON.stringify(out, null, 2));
  console.log("Wrote scripts/audit-deep.json");
  console.log("IXP Manager source:", JSON.stringify(out.ixpManagerSource, null, 2));
  console.log("INEX HTML numbers:", out.inexHtmlNumbers);
  console.log("INEX week sample:", out.inexPeriods);
  console.log("ISOC Pulse paths:", out.isocPulse?.allPaths);
  console.log("AMS-IX probe:", out.amsIxProbe);
  console.log("DE-CIX probe:", out.decixProbe);
  console.log("IX.br probe:", out.ixbrProbe);
  console.log("CAIDA IXP links:", out.caidaIxps);
  console.log("RIPEstat:", out.ripestat);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
