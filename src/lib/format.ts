export { formatBps } from "./ingestion/units";

export const STATUS_ORDER = ["LIVE", "RECENT", "HISTORICAL", "METADATA_ONLY", "UNAVAILABLE", "UNKNOWN"] as const;

export const STATUS_LABEL: Record<string, string> = {
  LIVE: "Live",
  RECENT: "Recent",
  HISTORICAL: "Historical",
  METADATA_ONLY: "Metadata only",
  UNAVAILABLE: "Unavailable",
  UNKNOWN: "Unknown",
};

export const STATUS_HELP: Record<string, string> = {
  LIVE: "A real traffic sample less than 30 minutes old",
  RECENT: "Real traffic measurements exist, but the newest is older than the live window",
  HISTORICAL: "Only older traffic measurements are available",
  METADATA_ONLY: "Directory and membership data only; no public traffic feed found",
  UNAVAILABLE: "A traffic source is configured but could not be reached",
  UNKNOWN: "Not yet validated",
};

export const STATUS_COLOR: Record<string, string> = {
  LIVE: "var(--color-live)",
  RECENT: "var(--color-recent)",
  HISTORICAL: "var(--color-historical)",
  METADATA_ONLY: "var(--color-metadata)",
  UNAVAILABLE: "var(--color-unavailable)",
  UNKNOWN: "var(--color-unknown)",
};

export const PROVIDER_LABEL: Record<string, string> = {
  peeringdb: "PeeringDB",
  ixpdb: "Euro-IX IXPDB",
  pch: "Packet Clearing House",
  ixf: "IX-F member export",
  ixp_manager: "IXP Manager grapher",
  decix: "DE-CIX traffic API",
  isoc_pulse: "Internet Society Pulse",
};

export function formatUtc(v: string | Date | null | undefined, withTime = true): string {
  if (!v) return "N/A";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "N/A";
  const s = d.toISOString();
  return withTime ? `${s.slice(0, 10)} ${s.slice(11, 16)} UTC` : s.slice(0, 10);
}

export function formatAge(v: string | Date | null | undefined, now = Date.now()): string {
  if (!v) return "never";
  const s = Math.round((now - new Date(v).getTime()) / 1000);
  if (s < 0) return "in the future";
  if (s < 90) return `${s}s ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 172800) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 60) return `${Math.round(s / 86400)} days ago`;
  return `${Math.round(s / (86400 * 30.4))} months ago`;
}

export function formatInt(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "N/A";
  return new Intl.NumberFormat("en-US").format(n);
}

export function formatPct(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "N/A";
  return `${(n * 100).toFixed(digits)}%`;
}

export function flagEmoji(cc: string | null | undefined): string {
  if (!cc || !/^[A-Z]{2}$/i.test(cc)) return "";
  return String.fromCodePoint(...cc.toUpperCase().split("").map((c) => 0x1f1a5 + c.charCodeAt(0)));
}
