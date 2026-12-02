import fs from "node:fs";

const UA = "GIXO-Observatory-Audit/1.0";

async function get(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 12000);
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA }, signal: ctrl.signal });
    const text = await r.text();
    clearTimeout(t);
    return { ok: r.ok, status: r.status, ct: r.headers.get("content-type") ?? "", text };
  } catch (e) {
    clearTimeout(t);
    return { ok: false, status: 0, ct: "", error: e?.message ?? String(e), text: "" };
  }
}

async function main() {
  // 1. Check Backend/Mrtg.php imports to find MrtgFile & RrdUtil, then inspect data() conversion (* 8)
  const mrtgPhp = await get("https://raw.githubusercontent.com/inex/IXP-Manager/main/app/Services/Grapher/Backend/Mrtg.php");
  const imports = mrtgPhp.text.match(/use IXP\\[^;]+;/g) ?? [];
  console.log("Mrtg.php imports:", imports);

  for (const rel of [
    "app/Services/Grapher/Renderer/Grapher.php",
    "app/Utils/Mrtg/File.php",
    "app/Services/Grapher/Backend/MrtgFile.php",
    "app/Utils/Graph/Mrtg.php",
    "app/Services/Grapher/MrtgFile.php",
    "app/Services/Mrtg/File.php",
  ]) {
    const r = await get(`https://raw.githubusercontent.com/inex/IXP-Manager/main/${rel}`);
    if (r.ok) console.log("FOUND:", rel, r.text.slice(0, 600));
  }

  // Search tree via GitHub API for MrtgFile / RrdUtil in inex/IXP-Manager
  const ghSearch = await get("https://api.github.com/repos/inex/IXP-Manager/git/trees/main?recursive=1");
  if (ghSearch.ok) {
    const tree = JSON.parse(ghSearch.text).tree ?? [];
    const grapherFiles = tree.filter((f) => /Mrtg|Rrd|Grapher/i.test(f.path)).map((f) => f.path);
    console.log("IXP-Manager Grapher/Mrtg files:", grapherFiles);
    const mrtgFilePath = grapherFiles.find((p) => /MrtgFile\.php$/i.test(p) || /Mrtg\/File\.php$/i.test(p) || /Services\/Mrtg/i.test(p));
    if (mrtgFilePath) {
      const content = (await get(`https://raw.githubusercontent.com/inex/IXP-Manager/main/${mrtgFilePath}`)).text;
      console.log(`=== ${mrtgFilePath} ===`);
      console.log(content.match(/.{0,100}(\* 8|\*8|bits|bytes|data\()[\s\S]{0,600}/i)?.[0] ?? content.slice(0, 1500));
    }
  }

  // 2. Discover ALL DE-CIX locations & test /api/traffic/{code}/2days
  const decixLocs = await get("https://www.de-cix.net/en/locations");
  const locSlugs = [...new Set(Array.from(decixLocs.text.matchAll(/href="(\/en\/locations\/[a-z0-9-]+)"/gi), (m) => m[1]))];
  console.log("DE-CIX location pages:", locSlugs.length, locSlugs.slice(0, 20));
  const decixCodes = new Set(["FRA"]);
  for (const slug of locSlugs) {
    const page = await get(`https://www.de-cix.net${slug}/statistics`);
    const matches = page.text.match(/\/api\/traffic\/([A-Z0-9_-]+)\//gi) ?? [];
    for (const m of matches) {
      const code = m.split("/")[3];
      if (code) decixCodes.add(code);
    }
  }
  console.log("DE-CIX verified traffic codes:", [...decixCodes]);
  const decixCheck = [];
  for (const code of decixCodes) {
    const r = await get(`https://www.de-cix.net/api/traffic/${code}/2days`);
    let meta = null;
    if (r.ok) {
      try { meta = JSON.parse(r.text).meta; } catch {}
    }
    decixCheck.push({ code, status: r.status, meta });
  }
  console.log("DE-CIX endpoints check:", JSON.stringify(decixCheck, null, 2));

  // 3. Check IX.br SP HTML for graph data / JSON / PNGs & AMS-IX stats.ams-ix.net HTML & CAIDA v2 directory
  const ixbrSp = await get("https://ix.br/trafego/agregado/sp");
  console.log("IX.br SP scripts/imgs:", [...new Set(ixbrSp.text.match(/(?:src|href|url|fetch)[^>\n]{0,120}/gi) ?? [])].filter((s) => /graf|json|api|stat|pix|img|png|rrd/i.test(s)).slice(0, 20));

  const amsStats = await get("https://stats.ams-ix.net/");
  console.log("stats.ams-ix.net imgs/links:", [...new Set(amsStats.text.match(/(?:src|href)="([^"]+)"/gi) ?? [])].slice(0, 20));

  const caidaV2 = await get("https://publicdata.caida.org/datasets/ixps/ixps_v2/");
  console.log("CAIDA ixps_v2 files:", [...new Set(Array.from(caidaV2.text.matchAll(/href="([^"]+)"/g), (m) => m[1]))]);

  // 4. Summarize scripts/audit-report.json Grapher endpoints
  if (fs.existsSync("scripts/audit-report.json")) {
    const rep = JSON.parse(fs.readFileSync("scripts/audit-report.json", "utf8"));
    const failed = rep.ixpManagerGrapher.results.filter((r) => r.kind !== "mrtg_json_array" || r.points === 0);
    console.log(`IXPDB Grapher summary: ok=${rep.ixpManagerGrapher.validMrtgJsonCount}/${rep.ixpManagerGrapher.totalTested}`);
    console.log("Failed/Non-MRTG Grapher endpoints:", JSON.stringify(failed.map((f) => ({ ixp: f.ixp, url: f.url, status: f.status, kind: f.kind, error: f.error })), null, 2));
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
