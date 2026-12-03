"use client";
import { geoNaturalEarth1, geoPath } from "d3-geo";
import { feature } from "topojson-client";
import { useMemo } from "react";
import type { GeometryCollection, Topology } from "topojson-specification";
import world from "world-atlas/countries-110m.json";
import { STATUS_COLOR, STATUS_LABEL, formatBps } from "@/lib/format";
import type { MapPoint } from "@/lib/queries";

const W = 960;
const H = 470;

export function WorldMap({
  points,
  selectedId,
  onSelect,
  maxThroughput,
  compact = false,
}: {
  points: MapPoint[];
  selectedId?: number | null;
  onSelect?: (p: MapPoint) => void;
  maxThroughput?: number;
  compact?: boolean;
}) {
  const { land, projection } = useMemo(() => {
    const topo = world as unknown as Topology<{ countries: GeometryCollection }>;
    const countries = feature(topo, topo.objects.countries);
    const projection = geoNaturalEarth1().fitExtent([[4, 4], [W - 4, H - 4]], { type: "Sphere" });
    const path = geoPath(projection);
    return { land: path(countries) ?? "", projection, sphere: path({ type: "Sphere" }) };
  }, []);
  const maxT = maxThroughput ?? Math.max(1, ...points.map((p) => p.throughputBps ?? 0));
  // Draw unmeasured points first so measured ones sit on top.
  const ordered = useMemo(() => [...points].sort((a, b) => (a.throughputBps ?? -1) - (b.throughputBps ?? -1)), [points]);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="group" aria-label="World map of internet exchange locations">
      <path d={land} fill="#10213b" stroke="#1d3253" strokeWidth={0.6} />
      {ordered.map((p) => {
        const xy = projection([p.lon, p.lat]);
        if (!xy) return null;
        const measured = p.throughputBps !== null && p.throughputBps > 0;
        const r = measured ? 2.6 + 15 * Math.sqrt(p.throughputBps! / maxT) : compact ? 1.4 : 1.8;
        const color = STATUS_COLOR[p.status] ?? STATUS_COLOR.UNKNOWN;
        const sel = selectedId === p.id;
        const label = `${p.name}${p.city ? `, ${p.city}` : ""} — ${STATUS_LABEL[p.status] ?? p.status}${measured ? `, ${formatBps(p.throughputBps)}` : ""}`;
        return (
          <circle
            key={p.id}
            cx={xy[0]}
            cy={xy[1]}
            r={sel ? r + 2 : r}
            fill={color}
            fillOpacity={measured ? 0.32 : 0.85}
            stroke={measured || sel ? color : "none"}
            strokeWidth={sel ? 2 : 1.1}
            className={onSelect ? "cursor-pointer outline-none" : undefined}
            tabIndex={onSelect && measured ? 0 : -1}
            role={onSelect ? "button" : undefined}
            aria-label={onSelect ? label : undefined}
            onClick={onSelect ? () => onSelect(p) : undefined}
            onKeyDown={onSelect ? (e) => (e.key === "Enter" || e.key === " ") && onSelect(p) : undefined}
          >
            <title>{label}</title>
          </circle>
        );
      })}
    </svg>
  );
}
