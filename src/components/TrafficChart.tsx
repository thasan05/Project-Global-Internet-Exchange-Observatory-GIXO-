"use client";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatBps, formatUtc } from "@/lib/format";

export interface ChartPoint {
  t: string;
  inbound?: number | null;
  outbound?: number | null;
  total?: number | null;
  peakIn?: number | null;
  peakOut?: number | null;
  peakTotal?: number | null;
  throughput?: number | null;
  reporting?: number;
}

function tickTime(t: string, spanSeconds: number) {
  const d = new Date(t);
  const iso = d.toISOString();
  if (spanSeconds <= 2 * 86400) return iso.slice(11, 16);
  if (spanSeconds <= 95 * 86400) return iso.slice(5, 10);
  return iso.slice(0, 7);
}

/** Axis label with one decimal where needed, so neighbouring ticks never read the same (1.6 and 2.4 Tbps were both "2 Tbps"). */
function axisBps(v: number): string {
  return formatBps(v, 1).replace(/\.0 /, " ");
}

/** A sample-total bucket is drawn only if at least this share of the window's peak reporting count contributed to it. */
export const MIN_REPORTING_SHARE = 0.5;

/**
 * Gap-aware traffic chart: buckets without observations are null and render as breaks
 * (connectNulls is off everywhere). Inbound and outbound are always separate series.
 */
export function TrafficChart({
  data: input,
  mode,
  spanSeconds,
  height = 300,
}: {
  data: ChartPoint[];
  mode: "directional" | "aggregate" | "sample";
  spanSeconds: number;
  height?: number;
}) {
  // A sum over the monitored sample is only comparable between buckets with similar coverage. When
  // only a few exchanges reported (typically the newest minutes, before slower feeds catch up), the
  // sum drops for reasons that have nothing to do with traffic, so those buckets are left as gaps.
  const peakReporting =
    mode === "sample" ? Math.max(0, ...input.map((d) => d.reporting ?? 0)) : 0;
  let masked = 0;
  const data =
    mode === "sample" && peakReporting > 1
      ? input.map((d) => {
          if ((d.reporting ?? 0) >= peakReporting * MIN_REPORTING_SHARE)
            return d;
          if (d.throughput != null || d.inbound != null || d.outbound != null)
            masked++;
          return { ...d, throughput: null, inbound: null, outbound: null };
        })
      : input;
  const hasData = data.some(
    (d) =>
      d.inbound != null ||
      d.outbound != null ||
      d.total != null ||
      d.throughput != null,
  );
  if (!hasData) {
    return (
      <div
        style={{ height }}
        className="grid place-items-center rounded-md border border-dashed border-rule text-sm text-muted"
      >
        No observations stored for this period.
      </div>
    );
  }
  return (
    <div className="w-full">
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={data}
            margin={{ top: 8, right: 8, bottom: 0, left: 8 }}
          >
            <CartesianGrid
              stroke="#1c2f4d"
              strokeDasharray="2 4"
              vertical={false}
            />
            <XAxis
              dataKey="t"
              tickFormatter={(t) => tickTime(t, spanSeconds)}
              stroke="#5b6c88"
              tick={{ fontSize: 12 }}
              minTickGap={40}
            />
            <YAxis
              tickFormatter={(v) => axisBps(v)}
              stroke="#5b6c88"
              tick={{ fontSize: 12 }}
              width={72}
            />
            <Tooltip
              contentStyle={{
                background: "#0f1e36",
                border: "1px solid #1c2f4d",
                borderRadius: 6,
                fontSize: 13,
              }}
              labelFormatter={(t) => formatUtc(String(t))}
              formatter={(v, name) => [
                name === "Exchanges reporting"
                  ? String(v)
                  : formatBps(v as number),
                name,
              ]}
            />
            {mode === "directional" && (
              <>
                <Area
                  type="monotone"
                  dataKey="peakIn"
                  name="Peak inbound"
                  stroke="none"
                  fill="#45d3c7"
                  fillOpacity={0.12}
                  connectNulls={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="inbound"
                  name="Inbound"
                  stroke="#45d3c7"
                  strokeWidth={1.6}
                  dot={false}
                  connectNulls={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="outbound"
                  name="Outbound"
                  stroke="#f0b44c"
                  strokeWidth={1.6}
                  dot={false}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              </>
            )}
            {mode === "aggregate" && (
              <Line
                type="monotone"
                dataKey="total"
                name="Aggregate (source-published)"
                stroke="#8db6ff"
                strokeWidth={1.6}
                dot={false}
                connectNulls={false}
                isAnimationActive={false}
              />
            )}
            {mode === "sample" && (
              <>
                <Line
                  type="monotone"
                  dataKey="throughput"
                  name="Throughput, monitored sample"
                  stroke="#dce6f3"
                  strokeWidth={1.6}
                  dot={false}
                  connectNulls={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="inbound"
                  name="Inbound (directional feeds)"
                  stroke="#45d3c7"
                  strokeWidth={1.2}
                  dot={false}
                  connectNulls={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="outbound"
                  name="Outbound (directional feeds)"
                  stroke="#f0b44c"
                  strokeWidth={1.2}
                  dot={false}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              </>
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {masked > 0 && (
        <p className="mt-1 text-xs text-faint">
          {masked} bucket{masked === 1 ? "" : "s"} not drawn: fewer than{" "}
          {Math.ceil(peakReporting * MIN_REPORTING_SHARE)} of the{" "}
          {peakReporting} exchanges seen in this window reported in{" "}
          {masked === 1 ? "it" : "them"}, so the sum is not comparable. The
          strip below shows every bucket.
        </p>
      )}
    </div>
  );
}

export function ReportingBar({
  data,
  height = 70,
}: {
  data: ChartPoint[];
  height?: number;
}) {
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart
          data={data}
          margin={{ top: 4, right: 8, bottom: 0, left: 8 }}
        >
          <XAxis dataKey="t" hide />
          <YAxis
            width={72}
            stroke="#5b6c88"
            tick={{ fontSize: 11 }}
            allowDecimals={false}
          />
          <Tooltip
            contentStyle={{
              background: "#0f1e36",
              border: "1px solid #1c2f4d",
              borderRadius: 6,
              fontSize: 13,
            }}
            labelFormatter={(t) => formatUtc(String(t))}
          />
          <Area
            type="stepAfter"
            dataKey="reporting"
            name="Exchanges reporting"
            stroke="#56698a"
            fill="#56698a"
            fillOpacity={0.35}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
