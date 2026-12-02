import fs from "node:fs";

const UA = "GIXO-Observatory-Audit/1.0";

async function main() {
  const out = {};

  // 1. IXP Manager Mrtg.php exact unit logic
  const mrtg = await (
    await fetch("https://raw.githubusercontent.com/inex/IXP-Manager/main/app/Services/Grapher/Backend/Mrtg.php", {
      headers: { "User-Agent": UA },
    })
  ).text();
  const idx = mrtg.indexOf("public function data");
  out.mrtgDataMethod = mrtg.slice(idx, idx + 2500);

  // Also check app/Services/Grapher/Renderer/... or Log/Mrtg.php
  const graphPhp = await (
    await fetch("https://raw.githubusercontent.com/inex/IXP-Manager/main/app/Services/Grapher/Graph.php", {
      headers: { "User-Agent": UA },
    })
  ).text();
  const gIdx = graphPhp.indexOf("public function data");
  out.graphDataMethod = graphPhp.slice(gIdx, gIdx + 1800);

  // 2. DE-CIX trafficgraph.js & webstats API
  const decixJs = await (
    await fetch("https://www.de-cix.net/_Resources/Static/Packages/Decix.DecixNet/Scripts/trafficgraph.js", {
      headers: { "User-Agent": UA },
    })
  ).text();
  out.decixJsPreview = decixJs.slice(0, 2200);

  out.probes = [];
  for (const u of [
    "https://webstats.de-cix.net/api/traffic/FRA/2days",
    "https://www.de-cix.net/api/traffic/FRA/2days",
    "https://webstats.de-cix.net/",
    "https://stats.ams-ix.net/",
    "https://www.ams-ix.net/api/v1/stats",
    "https://ix.br/trafego/agregado/sp",
    "https://publicdata.caida.org/datasets/ixps/ixps_v2/",
    "https://www.linx.net/about/our-network/network-stats/",
    "https://stats.linx.net/",
    "https://portal.linx.net/",
  ]) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 12000);
      const r = await fetch(u, { headers: { "User-Agent": UA }, signal: ctrl.signal });
      const text = await r.text();
      clearTimeout(t);
      out.probes.push({
        url: u,
        status: r.status,
        ct: r.headers.get("content-type"),
        len: text.length,
        preview: text.slice(0, 400).replace(/\s+/g, " "),
      });
    } catch (e) {
      out.probes.push({ url: u, error: e?.message ?? String(e) });
    }
  }

  fs.writeFileSync("scripts/audit-extra.json", JSON.stringify(out, null, 2));
  console.log("=== Mrtg.php data() ===");
  console.log(out.mrtgDataMethod);
  console.log("=== DE-CIX trafficgraph.js ===");
  console.log(out.decixJsPreview);
  console.log("=== Probes ===");
  console.log(JSON.stringify(out.probes, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
