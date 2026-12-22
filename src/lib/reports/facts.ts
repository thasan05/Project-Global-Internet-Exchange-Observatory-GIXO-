/**
 * Facts for the weekly "what changed" report.
 *
 * Every fact is computed here, in SQL and TypeScript, from rows stored before the week ended. A fact
 * carries its finished sentence (`statement`) and the rows behind it (`evidence`: table, key, timestamp),
 * so the report can be read, and checked, without any AI. When GIXO cannot know something, the fact says
 * N/A; it never turns a missing reading into "nothing changed". See docs/METHODOLOGY.md, section 10.
 */
import type { Db } from "../db";
import { PROVIDER_LABEL, formatBps, formatInt, formatUtc } from "../format";
import { countryName } from "../geo/countries";
import { stripSecrets } from "../ingestion/store";

const DAY = 86400_000;

/** At most this many items are written out per list; the rest are counted, with their rows still in the evidence. */
export const LISTED = 10;
/** A stored peak is only called a record when the feed's stored history starts at least this long before the week. */
export const RECORD_MIN_HISTORY_DAYS = 28;
/** A record more than this many times both neighbouring samples is reported as a possible counter error. */
export const SPIKE_RATIO = 1.5;
/** A traffic feed is stale after a day without a new sample; daily sources after three missed days. */
export const STALE_TRAFFIC_HOURS = 24;
export const STALE_DAILY_DAYS = 3;

export const SECTIONS = [
  { id: "overview", title: "At a glance" },
  { id: "exchanges", title: "New and delisted exchanges" },
  { id: "membership", title: "Membership changes" },
  { id: "traffic", title: "Traffic records" },
  { id: "sources", title: "Sources that went stale" },
  { id: "coverage", title: "How complete this week's data is" },
] as const;
export type SectionId = (typeof SECTIONS)[number]["id"];

export interface Evidence {
  table: string;
  /** Primary key of the stored row. */
  key?: Record<string, string | number>;
  /** For a fact computed from many rows: the SQL condition that selects them, and how many there were. */
  where?: string;
  rows?: number;
  /** Timestamp stored on the row, or the newest one in the set. */
  at: string | null;
}

export interface SourceLink {
  label: string;
  href: string;
}

export interface Fact {
  id: string;
  section: SectionId;
  /** The finished sentence. The only wording and the only figures a rewrite may use. */
  statement: string;
  /** Exchange, network and source names used in the statement, the subject first. */
  names: string[];
  evidence: Evidence[];
  links: SourceLink[];
}

export interface Period {
  start: Date;
  end: Date;
}

/** The latest Monday-to-Monday week (UTC) that is over at `now`. */
export function lastCompleteWeek(now: Date): Period {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const end = today - ((now.getUTCDay() + 6) % 7) * DAY;
  return { start: new Date(end - 7 * DAY), end: new Date(end) };
}

/** The week starting on `monday` (YYYY-MM-DD). Throws unless it is a real Monday. */
export function weekStarting(monday: string): Period {
  const start = /^\d{4}-\d{2}-\d{2}$/.test(monday) ? new Date(`${monday}T00:00:00Z`) : new Date(NaN);
  if (Number.isNaN(start.getTime()) || start.toISOString().slice(0, 10) !== monday || start.getUTCDay() !== 1)
    throw new Error(`${monday} is not a Monday (expected YYYY-MM-DD)`);
  return { start, end: new Date(start.getTime() + 7 * DAY) };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const iso = (v: unknown) => new Date(v as string).toISOString();
const isoOrNull = (v: unknown) => (v === null || v === undefined ? null : iso(v));
const day = (v: unknown) => formatUtc(v as string, false);
const time = (v: unknown) => formatUtc(v as string);
const plural = (n: number, one: string, many = `${one}s`) => `${formatInt(n)} ${n === 1 ? one : many}`;
const list = (items: string[], last = "and") => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} ${last} ${items[items.length - 1]}`);
const provider = (id: string) => PROVIDER_LABEL[id] ?? id;
const nameOf = (s: string) => s.replace(/\s+/g, " ").trim();
const place = (x: { city: string | null; country: string | null }) => [x.city, countryName(x.country)].filter(Boolean).join(", ") || "location N/A";

const exchangeLink = (slug: string): SourceLink => ({ label: "Exchange record", href: `/exchanges/${slug}` });
const sourceLink = (id: string, label: string): SourceLink => ({ label, href: `/sources/view?id=${encodeURIComponent(id)}` });
/** A link out to the provider, only when the stored reference is one plain web address. */
const externalLink = (url: string | null, label: string): SourceLink[] => (url && /^https?:\/\/[^\s{}]+$/.test(url) ? [{ label, href: stripSecrets(url) }] : []);
const peeringDbLink = (externalId: string | null): SourceLink[] => (externalId ? [{ label: "PeeringDB page", href: `https://www.peeringdb.com/ix/${encodeURIComponent(externalId)}` }] : []);

/** Two rates with enough decimals to tell them apart. */
function formatRates(a: number, b: number): [string, string] {
  for (let digits = 2; digits < 6; digits++) if (formatBps(a, digits) !== formatBps(b, digits)) return [formatBps(a, digits), formatBps(b, digits)];
  return [formatBps(a, 6), formatBps(b, 6)];
}

const INTERVAL_LABEL: Record<number, string> = { 300: "5-minute", 1800: "30-minute", 3600: "1-hour", 7200: "2-hour", 86400: "1-day" };
const intervalLabel = (s: number) => INTERVAL_LABEL[s] ?? `${s}-second`;

// ---------------------------------------------------------------------------
// Directory reads: when each exchange directory was read successfully
// ---------------------------------------------------------------------------

const DIRECTORIES = ["peeringdb", "ixpdb", "pch"] as const;

interface Read {
  logId: number;
  /** Start of the ingestion job. A row the read touched has last_seen_at at or after this. */
  startedAt: Date;
  /** End of the read. */
  at: Date;
}

interface DirectoryReads {
  provider: string;
  /** The first read ever. Everything listed then is the starting point, not news. */
  first: Read | null;
  /** The last read before the week. */
  before: Read | null;
  during: Read[];
}

async function directoryReads(db: Db, p: Period): Promise<DirectoryReads[]> {
  const r = await db.query<{ id: number; source_id: string; at: string; started_at: string }>(
    `select l.id, l.source_id, l.at, j.started_at
     from ingestion_logs l join ingestion_jobs j on j.id = l.job_id
     where l.source_id = any($1::text[]) and l.message like 'ok:%' and l.at < $2 order by l.at, l.id`,
    [DIRECTORIES.map((d) => `${d}:directory`), p.end],
  );
  return DIRECTORIES.map((d) => {
    const reads = r.rows
      .filter((x) => x.source_id === `${d}:directory`)
      .map((x) => ({ logId: Number(x.id), startedAt: new Date(x.started_at), at: new Date(x.at) }));
    const before = reads.filter((x) => x.at < p.start);
    return { provider: d, first: reads[0] ?? null, before: before[before.length - 1] ?? null, during: reads.filter((x) => x.at >= p.start) };
  });
}

const readEvidence = (r: Read): Evidence => ({ table: "ingestion_logs", key: { id: r.logId }, at: r.at.toISOString() });
const lastRead = (d: DirectoryReads): Read | null => d.during[d.during.length - 1] ?? d.before;

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

async function overviewFacts(db: Db, p: Period): Promise<Fact[]> {
  const r = (
    await db.query<Record<string, unknown>>(
      `select (select count(*)::int from exchanges where created_at < $2) as known,
              (select max(created_at) from exchanges where created_at < $2) as newest,
              count(distinct exchange_id)::int as publishing, count(*)::int as samples, max(ts) as latest
       from traffic_measurements where ts >= $1 and ts < $2 and measurement_type <> 'periodic_snapshot'`,
      [p.start, p.end],
    )
  ).rows[0];
  const known = Number(r.known);
  const publishing = Number(r.publishing);
  return [
    {
      id: "known",
      section: "overview",
      statement: known ? `GIXO held records of ${plural(known, "exchange")} at the end of the week.` : "GIXO held no exchange records at the end of the week.",
      names: [],
      evidence: [{ table: "exchanges", where: `created_at < '${p.end.toISOString()}'`, rows: known, at: isoOrNull(r.newest) }],
      links: [{ label: "Exchanges", href: "/exchanges" }],
    },
    {
      id: "publishing",
      section: "overview",
      statement: publishing
        ? `GIXO stored ${plural(Number(r.samples), "traffic sample")} dated in the week, from ${plural(publishing, "exchange")}.`
        : "Traffic in the week: N/A. GIXO holds no traffic sample dated in it.",
      names: [],
      evidence: [
        {
          table: "traffic_measurements",
          where: `ts >= '${p.start.toISOString()}' and ts < '${p.end.toISOString()}' and measurement_type <> 'periodic_snapshot'`,
          rows: Number(r.samples),
          at: isoOrNull(r.latest),
        },
      ],
      links: [{ label: "Traffic analytics", href: "/traffic" }],
    },
  ];
}

interface ExchangeRow {
  id: number;
  slug: string;
  name: string;
  city: string | null;
  country: string | null;
}

async function exchangeFacts(db: Db, p: Period, reads: DirectoryReads[]): Promise<Fact[]> {
  // A directory can only be compared when the week's last read of it was not the first ever.
  const read = reads.filter((d) => d.during.length && d.during[d.during.length - 1].logId !== d.first!.logId);
  if (!read.length)
    return [
      {
        id: "exchanges-unknown",
        section: "exchanges",
        statement: reads.some((d) => d.during.length)
          ? "New and delisted exchanges: N/A. The directories read in the week were read for the first time, so there is no earlier read to compare with."
          : "New and delisted exchanges: N/A. GIXO did not read any exchange directory successfully in the week, so it cannot tell.",
        names: [],
        evidence: reads.flatMap((d) => (lastRead(d) ? [readEvidence(lastRead(d)!)] : [])),
        links: reads.map((d) => sourceLink(`${d.provider}:directory`, `${provider(d.provider)} source record`)),
      },
    ];
  const comparedReads = read.flatMap((d) => [...(d.before ? [d.before] : []), ...d.during].map(readEvidence));
  const comparedNames = list(read.map((d) => provider(d.provider)), "or");
  const readLinks = read.map((d) => sourceLink(`${d.provider}:directory`, `${provider(d.provider)} source record`));

  // New: recorded for the first time in the week, and not part of the provider's very first read.
  const firstRead = new Map(reads.map((d) => [d.provider, d.first]));
  const created = (
    await db.query<ExchangeRow & { primary_source: string; created_at: string; external_id: string | null; first_seen_at: string | null }>(
      `select e.id, e.slug, e.name, e.city, e.country, e.primary_source, e.created_at, r.external_id, r.first_seen_at
       from exchanges e left join exchange_source_refs r on r.exchange_id = e.id and r.provider = e.primary_source and r.match_method = 'origin'
       where e.created_at >= $1 and e.created_at < $2 order by e.created_at, e.name, e.id`,
      [p.start, p.end],
    )
  ).rows.filter((e) => {
    const first = firstRead.get(e.primary_source);
    return first ? new Date(e.created_at) > first.at : false;
  });
  const newEvidence = (e: (typeof created)[number]): Evidence[] => [
    { table: "exchanges", key: { id: Number(e.id) }, at: iso(e.created_at) },
    ...(e.external_id && e.first_seen_at ? [{ table: "exchange_source_refs", key: { provider: e.primary_source, external_id: e.external_id }, at: iso(e.first_seen_at) }] : []),
  ];
  const facts: Fact[] = created.slice(0, LISTED).map((e, i) => ({
    id: `new-${i + 1}`,
    section: "exchanges",
    statement: `${nameOf(e.name)} (${place(e)}) was recorded for the first time on ${day(e.created_at)}, from ${provider(e.primary_source)}.`,
    names: [nameOf(e.name)],
    evidence: newEvidence(e),
    links: [
      exchangeLink(e.slug),
      ...(e.primary_source === "peeringdb" ? peeringDbLink(e.external_id) : []),
      sourceLink(`${e.primary_source}:directory`, `${provider(e.primary_source)} source record`),
    ],
  }));
  if (created.length > LISTED)
    facts.push({
      id: "new-more",
      section: "exchanges",
      statement: `${plural(created.length - LISTED, "more exchange was", "more exchanges were")} recorded for the first time in the week.`,
      names: [],
      evidence: created.slice(LISTED).flatMap(newEvidence),
      links: readLinks,
    });
  if (!created.length)
    facts.push({
      id: "new-none",
      section: "exchanges",
      statement: `In the week, no new exchange appeared in ${comparedNames}.`,
      names: [],
      evidence: comparedReads,
      links: readLinks,
    });

  // Delisted: listed in the last read before the week or in a read during it, and missing from the week's last read.
  const gone: (ExchangeRow & { provider: string; external_id: string; last_seen_at: string; read: Read })[] = [];
  for (const d of read) {
    const last = d.during[d.during.length - 1];
    const from = d.before ?? d.first!;
    const r = await db.query<ExchangeRow & { external_id: string; last_seen_at: string }>(
      `select e.id, e.slug, e.name, e.city, e.country, r.external_id, r.last_seen_at
       from exchange_source_refs r join exchanges e on e.id = r.exchange_id
       where r.provider = $1 and r.last_seen_at >= $2 and r.last_seen_at < $3 order by e.name, e.id, r.external_id`,
      [d.provider, from.startedAt, last.startedAt],
    );
    gone.push(...r.rows.map((x) => ({ ...x, provider: d.provider, read: last })));
  }
  const others = gone.length
    ? (
        await db.query<{ exchange_id: number; provider: string; last_seen_at: string }>(
          "select exchange_id, provider, max(last_seen_at) as last_seen_at from exchange_source_refs where exchange_id = any($1::bigint[]) group by 1, 2 order by 1, 2",
          [gone.map((g) => Number(g.id))],
        )
      ).rows
    : [];
  const stillListedBy = (g: (typeof gone)[number]) =>
    others
      .filter((o) => Number(o.exchange_id) === Number(g.id))
      .filter((o) => {
        const d = reads.find((x) => x.provider === o.provider);
        const last = d ? lastRead(d) : null;
        return last !== null && new Date(o.last_seen_at) >= last.startedAt;
      })
      .map((o) => o.provider);
  // Two entries of one provider can belong to the same exchange; losing one of them is not a delisting.
  const delisted = gone.map((g) => ({ ...g, listedBy: stillListedBy(g) })).filter((g) => !g.listedBy.includes(g.provider));
  const goneEvidence = (g: (typeof delisted)[number]): Evidence[] => [
    { table: "exchange_source_refs", key: { provider: g.provider, external_id: g.external_id }, at: iso(g.last_seen_at) },
    readEvidence(g.read),
  ];
  facts.push(
    ...delisted.slice(0, LISTED).map((g, i): Fact => ({
      id: `delisted-${i + 1}`,
      section: "exchanges",
      statement:
        `${nameOf(g.name)} (${place(g)}) was missing from ${provider(g.provider)} when GIXO read it on ${day(g.read.at)}; it was last listed there on ${day(g.last_seen_at)}. ` +
        (g.listedBy.length ? `It is still listed by ${list(g.listedBy.map(provider))}.` : "No other directory GIXO reads lists it, which does not prove that the exchange has closed."),
      names: [nameOf(g.name)],
      evidence: goneEvidence(g),
      links: [exchangeLink(g.slug), sourceLink(`${g.provider}:directory`, `${provider(g.provider)} source record`)],
    })),
  );
  if (delisted.length > LISTED)
    facts.push({
      id: "delisted-more",
      section: "exchanges",
      statement: `${plural(delisted.length - LISTED, "more exchange was", "more exchanges were")} missing from a directory that had listed them before.`,
      names: [],
      evidence: delisted.slice(LISTED).flatMap(goneEvidence),
      links: readLinks,
    });
  if (!delisted.length)
    facts.push({
      id: "delisted-none",
      section: "exchanges",
      statement: `In the week, no exchange disappeared from ${comparedNames}.`,
      names: [],
      evidence: comparedReads,
      links: readLinks,
    });
  return facts;
}

const MEMBER_SOURCE = "peeringdb:directory";
const MEMBER_METRIC = "peeringdb_member_asn_count";

/** Net change between two stored PeeringDB counts: the last before the week and the last in it. */
async function membershipFacts(db: Db, p: Period, reads: DirectoryReads[]): Promise<Fact[]> {
  const links = [sourceLink(MEMBER_SOURCE, "PeeringDB source record")];
  const [start, end] = [day(p.start), day(p.end)];
  const days = (
    await db.query<{ before: string | null; after: string | null }>(
      `select max(observed_on) filter (where observed_on < $3::date)::text as before, max(observed_on) filter (where observed_on >= $3::date)::text as after
       from exchange_metadata where source_id = $1 and metric = $2 and observed_on >= $3::date - 7 and observed_on < $4::date`,
      [MEMBER_SOURCE, MEMBER_METRIC, start, end],
    )
  ).rows[0];
  const setOf = (on: string, rows: number, at: string | null): Evidence => ({
    table: "exchange_metadata",
    where: `source_id = '${MEMBER_SOURCE}' and metric = '${MEMBER_METRIC}' and observed_on = '${on}'`,
    rows,
    at,
  });
  if (!days?.before || !days.after)
    return [
      {
        id: "members-unknown",
        section: "membership",
        statement: `Membership changes: N/A. GIXO has no PeeringDB member counts from ${!days?.after ? "the week" : "the seven days before the week"}, so there is nothing to compare.`,
        names: [],
        evidence: reads.filter((d) => d.provider === "peeringdb").flatMap((d) => (lastRead(d) ? [readEvidence(lastRead(d)!)] : [])),
        links,
      },
    ];

  const { before, after } = days as { before: string; after: string };
  const rows = (
    await db.query<ExchangeRow & { was: number; now: number; was_at: string; now_at: string; external_id: string | null; before_rows: number; after_rows: number }>(
      `select e.id, e.slug, e.name, e.city, e.country, b.value_numeric as was, a.value_numeric as now, b.observed_at as was_at, a.observed_at as now_at,
              (select min(r.external_id) from exchange_source_refs r where r.exchange_id = e.id and r.provider = 'peeringdb') as external_id,
              (select count(*)::int from exchange_metadata x where x.source_id = $1 and x.metric = $2 and x.observed_on = $3::date) as before_rows,
              (select count(*)::int from exchange_metadata x where x.source_id = $1 and x.metric = $2 and x.observed_on = $4::date) as after_rows
       from exchange_metadata b join exchange_metadata a on a.exchange_id = b.exchange_id and a.source_id = b.source_id and a.metric = b.metric
       join exchanges e on e.id = b.exchange_id
       where b.source_id = $1 and b.metric = $2 and b.observed_on = $3::date and a.observed_on = $4::date order by e.name, e.id`,
      [MEMBER_SOURCE, MEMBER_METRIC, before, after],
    )
  ).rows.map((r) => ({ ...r, id: Number(r.id), was: Number(r.was), now: Number(r.now), change: Number(r.now) - Number(r.was) }));
  if (!rows.length)
    return [
      {
        id: "members-unknown",
        section: "membership",
        statement: `Membership changes: N/A. No exchange has a PeeringDB member count for both ${before} and ${after}.`,
        names: [],
        evidence: [],
        links,
      },
    ];

  const newest = (k: "was_at" | "now_at") => iso(Math.max(...rows.map((r) => new Date(r[k]).getTime())));
  const bothSets = [setOf(before, Number(rows[0].before_rows), newest("was_at")), setOf(after, Number(rows[0].after_rows), newest("now_at"))];
  const was = rows.reduce((a, r) => a + r.was, 0);
  const now = rows.reduce((a, r) => a + r.now, 0);
  const gained = rows.filter((r) => r.change > 0).length;
  const lost = rows.filter((r) => r.change < 0).length;
  const compared = `At the ${plural(rows.length, "exchange")} counted in PeeringDB on both ${before} and ${after}, memberships (one per network per exchange)`;
  const facts: Fact[] = [
    {
      id: "members-total",
      section: "membership",
      statement:
        (now === was ? `${compared} stayed at ${formatInt(was)} in total. ` : `${compared} went from ${formatInt(was)} to ${formatInt(now)}, ${formatInt(Math.abs(now - was))} ${now > was ? "more" : "fewer"}. `) +
        `The count rose at ${plural(gained, "exchange")} and fell at ${formatInt(lost)}.`,
      names: [],
      evidence: bothSets,
      links,
    },
  ];

  const changed = rows.filter((r) => r.change !== 0).sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || a.name.localeCompare(b.name) || a.id - b.id);
  const shown = changed.slice(0, LISTED);
  // Networks whose membership row was first stored after the last read before the week. Departures cannot be
  // named: ingestion deletes a membership row when the provider stops listing it.
  const since = reads.find((d) => d.provider === "peeringdb")?.before?.at ?? p.start;
  const joined = shown.length
    ? (
        await db.query<{ exchange_id: number; asn: number; name: string | null; first_seen_at: string }>(
          `select m.exchange_id, m.asn, coalesce(a.name, m.member_name) as name, m.first_seen_at
           from exchange_members m left join autonomous_systems a on a.asn = m.asn
           where m.provider = 'peeringdb' and m.exchange_id = any($1::bigint[]) and m.first_seen_at > $2 and m.first_seen_at < $3
           order by m.first_seen_at, m.asn`,
          [shown.map((r) => r.id), since, p.end],
        )
      ).rows
    : [];
  shown.forEach((r, i) => {
    const here = joined.filter((j) => Number(j.exchange_id) === r.id);
    const named = here.slice(0, 3);
    const label = (j: (typeof here)[number]) => (j.name ? `${nameOf(j.name)} (AS${j.asn})` : `AS${j.asn}`);
    const joinedText = here.length ? ` First recorded there in that time: ${list([...named.map(label), ...(here.length > 3 ? [`${formatInt(here.length - 3)} more`] : [])])}.` : "";
    facts.push({
      id: `members-${i + 1}`,
      section: "membership",
      statement: `${nameOf(r.name)} (${place(r)}) went from ${plural(r.was, "network")} on ${before} to ${formatInt(r.now)} on ${after}, ${formatInt(Math.abs(r.change))} ${r.change > 0 ? "more" : "fewer"}.${joinedText}`,
      names: [nameOf(r.name), ...named.flatMap((j) => (j.name ? [nameOf(j.name)] : []))],
      evidence: [
        { table: "exchange_metadata", key: { exchange_id: r.id, source_id: MEMBER_SOURCE, metric: MEMBER_METRIC, observed_on: before }, at: iso(r.was_at) },
        { table: "exchange_metadata", key: { exchange_id: r.id, source_id: MEMBER_SOURCE, metric: MEMBER_METRIC, observed_on: after }, at: iso(r.now_at) },
        ...here.map((j) => ({ table: "exchange_members", key: { exchange_id: r.id, asn: Number(j.asn), provider: "peeringdb" }, at: iso(j.first_seen_at) })),
      ],
      links: [exchangeLink(r.slug), ...peeringDbLink(r.external_id), ...links],
    });
  });
  if (changed.length > LISTED)
    facts.push({
      id: "members-more",
      section: "membership",
      statement: `The count changed at ${plural(changed.length - LISTED, "other exchange")} too, by ${plural(Math.abs(changed[LISTED].change), "network")} or fewer each.`,
      names: [],
      evidence: bothSets,
      links,
    });
  return facts;
}

async function trafficFacts(db: Db, p: Period): Promise<Fact[]> {
  const facts: Fact[] = [];

  // 1. All-time peaks published by the exchange itself (DE-CIX), when the published figure went up.
  const published = (
    await db.query<ExchangeRow & { source_id: string; page: string | null; was: number; now: number; was_on: string; now_on: string; was_at: string; now_at: string }>(
      `with m as (select * from exchange_metadata where metric = 'reported_all_time_peak_bps' and value_numeric is not null and observed_on < $2::date),
       b as (select distinct on (exchange_id, source_id) * from m where observed_on < $1::date order by exchange_id, source_id, observed_on desc),
       a as (select distinct on (exchange_id, source_id) * from m where observed_on >= $1::date order by exchange_id, source_id, observed_on desc)
       select e.id, e.slug, e.name, e.city, e.country, s.id as source_id, s.discovered_via as page, b.value_numeric as was, a.value_numeric as now,
              b.observed_on::text as was_on, a.observed_on::text as now_on, b.observed_at as was_at, a.observed_at as now_at
       from a join b using (exchange_id, source_id) join exchanges e on e.id = a.exchange_id join data_sources s on s.id = a.source_id
       where a.value_numeric > b.value_numeric order by a.value_numeric desc, e.id`,
      [day(p.start), day(p.end)],
    )
  ).rows;
  for (const r of published) {
    const [was, now] = formatRates(Number(r.was), Number(r.now));
    const key = (on: string) => ({ exchange_id: Number(r.id), source_id: r.source_id, metric: "reported_all_time_peak_bps", observed_on: on });
    facts.push({
      id: "",
      section: "traffic",
      statement: `The all-time peak that ${nameOf(r.name)} (${place(r)}) publishes rose from ${was} (read on ${r.was_on}) to ${now} (read on ${r.now_on}).`,
      names: [nameOf(r.name)],
      evidence: [
        { table: "exchange_metadata", key: key(r.was_on), at: iso(r.was_at) },
        { table: "exchange_metadata", key: key(r.now_on), at: iso(r.now_at) },
      ],
      links: [exchangeLink(r.slug), ...externalLink(r.page, "Published statistics"), sourceLink(r.source_id, "Source record")],
    });
  }

  // 2. Highest stored rate of a directional feed. Older samples are consolidated to 30 minutes, 2 hours or a
  // day. Some feeds keep the peak 5-minute rate in them, so those stay comparable. The others keep
  // only the average, which a new 5-minute sample would beat without being a record: for them, 5-minute samples
  // are compared only with 5-minute samples. Aggregate feeds (DE-CIX) are covered by case 1.
  const neighbour = (cmp: "<" | ">", dir: "asc" | "desc") =>
    `(select greatest(n.peak_inbound_bps, n.peak_outbound_bps, n.inbound_bps, n.outbound_bps) from traffic_measurements n
      where n.exchange_id = cur.exchange_id and n.source_id = cur.source_id and n.interval_seconds = cur.interval_seconds and n.ts ${cmp} cur.ts and n.ts < $2 order by n.ts ${dir} limit 1)`;
  const stored = (
    await db.query<ExchangeRow & Record<"source_id" | "source_reference" | "ts" | "prev_ts" | "since", string> & Record<"measurement_id" | "interval_seconds" | "v" | "prev_id" | "prev_v", number> & { keeps_peaks: boolean; left_v: number | null; right_v: number | null }>(
      `with all_samples as (
         select id, exchange_id, source_id, ts, interval_seconds, source_reference, greatest(inbound_bps, outbound_bps) as average,
                greatest(peak_inbound_bps, peak_outbound_bps, inbound_bps, outbound_bps) as v
         from traffic_measurements where measurement_type = 'measured_directional' and quality_flags = '{}' and ts < $2),
       feed as (select exchange_id, source_id, bool_or(interval_seconds > 300 and v > average) as keeps_peaks from all_samples group by 1, 2),
       m as (select s.*, f.keeps_peaks from all_samples s join feed f using (exchange_id, source_id) where f.keeps_peaks or s.interval_seconds = 300),
       cur as (select distinct on (exchange_id, source_id) * from m where ts >= $1 order by exchange_id, source_id, v desc, interval_seconds, ts),
       prev as (select distinct on (exchange_id, source_id) * from m where ts < $1 order by exchange_id, source_id, v desc, interval_seconds, ts),
       hist as (select exchange_id, source_id, min(ts) as since from m group by 1, 2)
       select e.id, e.slug, e.name, e.city, e.country, cur.source_id, cur.source_reference, cur.id as measurement_id, cur.ts, cur.interval_seconds, cur.v, cur.keeps_peaks,
              prev.id as prev_id, prev.ts as prev_ts, prev.v as prev_v, hist.since,
              ${neighbour("<", "desc")} as left_v, ${neighbour(">", "asc")} as right_v
       from cur join prev using (exchange_id, source_id) join hist using (exchange_id, source_id) join exchanges e on e.id = cur.exchange_id
       where cur.v > prev.v and hist.since <= $1::timestamptz - make_interval(days => $3)
       order by cur.v desc, e.id, cur.source_id`,
      [p.start, p.end, RECORD_MIN_HISTORY_DAYS],
    )
  ).rows;
  for (const r of stored) {
    const [prev, now] = formatRates(Number(r.prev_v), Number(r.v));
    const spike = r.left_v !== null && r.right_v !== null && Number(r.v) > SPIKE_RATIO * Math.max(Number(r.left_v), Number(r.right_v));
    facts.push({
      id: "",
      section: "traffic",
      statement:
        `${nameOf(r.name)} (${place(r)}) reached ${now} in the ${intervalLabel(Number(r.interval_seconds))} sample of ${time(r.ts)}, the highest ${r.keeps_peaks ? "rate" : "5-minute sample"} GIXO holds for this feed since ${day(r.since)}; the previous highest was ${prev} on ${day(r.prev_ts)}.` +
        (spike ? ` The samples on either side were ${formatBps(Number(r.left_v))} and ${formatBps(Number(r.right_v))}, so this may be a counter error in the published data.` : ""),
      names: [nameOf(r.name)],
      evidence: [
        { table: "traffic_measurements", key: { id: Number(r.measurement_id) }, at: iso(r.ts) },
        { table: "traffic_measurements", key: { id: Number(r.prev_id) }, at: iso(r.prev_ts) },
      ],
      links: [exchangeLink(r.slug), ...externalLink(r.source_reference, "Published feed"), sourceLink(r.source_id, "Source record")],
    });
  }

  if (!facts.length) {
    const w = (
      await db.query<{ n: number; latest: string | null }>("select count(*)::int as n, max(ts) as latest from traffic_measurements where ts >= $1 and ts < $2 and measurement_type <> 'periodic_snapshot'", [p.start, p.end])
    ).rows[0];
    return [
      {
        id: "peak-none",
        section: "traffic",
        statement: Number(w.n)
          ? "No feed with enough stored history set a traffic record in the week."
          : "Traffic records: N/A. GIXO holds no traffic sample dated in the week.",
        names: [],
        evidence: [
          {
            table: "traffic_measurements",
            where: `ts >= '${p.start.toISOString()}' and ts < '${p.end.toISOString()}' and measurement_type <> 'periodic_snapshot'`,
            rows: Number(w.n),
            at: isoOrNull(w.latest),
          },
        ],
        links: [{ label: "Traffic analytics", href: "/traffic" }],
      },
    ];
  }
  const out = facts.slice(0, LISTED).map((f, i) => ({ ...f, id: `peak-${i + 1}` }));
  if (facts.length > LISTED)
    out.push({
      id: "peak-more",
      section: "traffic",
      statement: `${plural(facts.length - LISTED, "more feed")} also set a traffic record in the week.`,
      names: [],
      evidence: facts.slice(LISTED).flatMap((f) => f.evidence),
      links: [{ label: "Traffic analytics", href: "/traffic" }],
    });
  return out;
}

/**
 * Sources that stopped delivering in the week and had not recovered by its end. A source is only listed when
 * GIXO was still calling it: an outage of GIXO's own worker must not be blamed on the source.
 */
async function sourceFacts(db: Db, p: Period): Promise<Fact[]> {
  const trafficCut = new Date(p.end.getTime() - STALE_TRAFFIC_HOURS * 3600_000);
  const dailyCut = new Date(p.end.getTime() - STALE_DAILY_DAYS * DAY);
  type Row = { id: string; name: string; endpoint: string; at: string; record_id: number; log_id: number; log_at: string; message: string; http_status: number | null };
  const lastLog = `join lateral (select l.id as log_id, l.at as log_at, l.message, l.http_status from ingestion_logs l where l.source_id = s.id and l.at < $2 order by l.at desc, l.id desc limit 1) l on true`;
  const traffic = (
    await db.query<Row>(
      `with newest as (
         select source_id, max(ts) as ts from traffic_measurements
         where ts >= $1::timestamptz - make_interval(hours => $4) and ts < $2 and measurement_type <> 'periodic_snapshot' group by source_id having max(ts) < $3)
       select s.id, s.name, s.endpoint, n.ts as at, (select min(t.id) from traffic_measurements t where t.source_id = s.id and t.ts = n.ts) as record_id, l.*
       from newest n join data_sources s on s.id = n.source_id ${lastLog}
       where l.log_at >= $3 order by n.ts, s.id`,
      [p.start, p.end, trafficCut, STALE_TRAFFIC_HOURS],
    )
  ).rows;
  const daily = (
    await db.query<Row>(
      `select s.id, s.name, s.endpoint, o.at, o.id as record_id, l.*
       from data_sources s
       join lateral (select id, at from ingestion_logs x where x.source_id = s.id and x.message like 'ok:%' and x.at < $2 order by x.at desc, x.id desc limit 1) o on true
       ${lastLog}
       where s.kind <> 'traffic' and o.at >= $1::timestamptz - make_interval(days => $4) and o.at < $3 and l.log_at >= $3 order by o.at, s.id`,
      [p.start, p.end, dailyCut, STALE_DAILY_DAYS],
    )
  ).rows;

  const outcome = (r: Row) =>
    r.message.startsWith("ok:")
      ? "the source answered but had no newer sample"
      : r.http_status !== null && Number(r.http_status) >= 400
        ? `the source answered HTTP ${r.http_status}`
        : r.message.startsWith("circuit open")
          ? "GIXO had paused calls after repeated failures"
          : "the call failed";
  const facts = [...traffic.map((r) => ({ r, kind: "traffic" as const })), ...daily.map((r) => ({ r, kind: "daily" as const }))].map(
    ({ r, kind }): Fact => ({
      id: "",
      section: "sources",
      statement: `${nameOf(r.name)}: ${kind === "traffic" ? "the newest sample is from" : "the last successful read was"} ${time(r.at)}. At GIXO's last attempt in the week, on ${time(r.log_at)}, ${outcome(r)}.`,
      names: [nameOf(r.name)],
      evidence: [
        { table: kind === "traffic" ? "traffic_measurements" : "ingestion_logs", key: { id: Number(r.record_id) }, at: iso(r.at) },
        { table: "ingestion_logs", key: { id: Number(r.log_id) }, at: iso(r.log_at) },
      ],
      links: [sourceLink(r.id, "Source record"), ...externalLink(r.endpoint, "Endpoint")],
    }),
  );
  const out = facts.slice(0, LISTED).map((f, i) => ({ ...f, id: `stale-${i + 1}` }));
  if (facts.length > LISTED)
    out.push({
      id: "stale-more",
      section: "sources",
      statement: `${plural(facts.length - LISTED, "more source")} also went stale in the week.`,
      names: [],
      evidence: facts.slice(LISTED).flatMap((f) => f.evidence),
      links: [{ label: "Data sources", href: "/sources" }],
    });
  if (!facts.length) {
    const w = (
      await db.query<{ n: number; latest: string | null }>("select count(*)::int as n, max(at) as latest from ingestion_logs where source_id is not null and at >= $1 and at < $2", [trafficCut, p.end])
    ).rows[0];
    out.push({
      id: "stale-none",
      section: "sources",
      statement: Number(w.n)
        ? "No source that was delivering when the week began had gone stale by the end of it."
        : "Stale sources: N/A. GIXO called no source on the last day of the week, so it cannot tell which ones had stopped.",
      names: [],
      evidence: [{ table: "ingestion_logs", where: `source_id is not null and at >= '${trafficCut.toISOString()}' and at < '${p.end.toISOString()}'`, rows: Number(w.n), at: isoOrNull(w.latest) }],
      links: [{ label: "Data sources", href: "/sources" }],
    });
  }
  return out;
}

async function coverageFacts(db: Db, p: Period, reads: DirectoryReads[]): Promise<Fact[]> {
  const jobs = (
    await db.query<{ job_type: string; n: number; failed: number; partial: number; latest: string }>(
      `select job_type, count(*)::int as n, count(*) filter (where status = 'failed')::int as failed, count(*) filter (where status = 'partial')::int as partial, max(started_at) as latest
       from ingestion_jobs where started_at >= $1 and started_at < $2 and finished_at is not null group by job_type order by n desc, job_type`,
      [p.start, p.end],
    )
  ).rows;
  const total = jobs.reduce((a, j) => a + Number(j.n), 0);
  const failed = jobs.reduce((a, j) => a + Number(j.failed), 0);
  const partial = jobs.reduce((a, j) => a + Number(j.partial), 0);
  const facts: Fact[] = [
    {
      id: "jobs",
      section: "coverage",
      statement: total
        ? `GIXO finished ${list(jobs.map((j) => plural(Number(j.n), `${j.job_type} run`)))} in the week; ${formatInt(partial)} finished with some sources unavailable and ${formatInt(failed)} failed.`
        : "GIXO finished no ingestion run in the week, so this report cannot say what changed.",
      names: [],
      evidence: [
        {
          table: "ingestion_jobs",
          where: `started_at >= '${p.start.toISOString()}' and started_at < '${p.end.toISOString()}' and finished_at is not null`,
          rows: total,
          at: jobs.length ? iso(Math.max(...jobs.map((j) => new Date(j.latest).getTime()))) : null,
        },
      ],
      links: [{ label: "System health", href: "/health" }],
    },
  ];
  for (const d of reads) {
    const last = d.during[d.during.length - 1];
    const isFirst = Boolean(d.first && d.during.some((r) => r.logId === d.first!.logId));
    facts.push({
      id: `read-${d.provider}`,
      section: "coverage",
      statement: last
        ? `${provider(d.provider)} was read successfully ${plural(d.during.length, "time")} in the week, most recently on ${time(last.at)}.` +
          (isFirst ? ` The read on ${day(d.first!.at)} was the first ever, so what it listed is the starting point and is not reported as new.` : "")
        : `${provider(d.provider)} was not read successfully in the week, so changes there are unknown.`,
      names: [provider(d.provider)],
      evidence: last ? d.during.map(readEvidence) : d.before ? [readEvidence(d.before)] : [],
      links: [sourceLink(`${d.provider}:directory`, `${provider(d.provider)} source record`)],
    });
  }
  return facts;
}

/** Every fact of the week, in reading order. Uses only rows stored in the database; `p` decides the week, never the clock. */
export async function computeFacts(db: Db, p: Period): Promise<Fact[]> {
  const reads = await directoryReads(db, p);
  return [
    ...(await overviewFacts(db, p)),
    ...(await exchangeFacts(db, p, reads)),
    ...(await membershipFacts(db, p, reads)),
    ...(await trafficFacts(db, p)),
    ...(await sourceFacts(db, p)),
    ...(await coverageFacts(db, p, reads)),
  ];
}
