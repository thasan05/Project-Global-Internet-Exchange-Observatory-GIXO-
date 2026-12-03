"use client";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatBps, formatInt } from "@/lib/format";

const tip = { contentStyle: { background: "#0f1e36", border: "1px solid #1c2f4d", borderRadius: 6, fontSize: 13 } };
const PALETTE = ["#45d3c7", "#f0b44c", "#8db6ff", "#a897d9", "#e57a6e", "#7fd38a", "#d58fc4", "#c9d36b"];

export function MultiLine({ data, keys, unit = "bps", height = 280 }: { data: Record<string, unknown>[]; keys: string[]; unit?: "bps" | "count"; height?: number }) {
  if (!data.length) return <div style={{ height }} className="grid place-items-center rounded-md border border-dashed border-rule text-sm text-muted">No observations yet.</div>;
  const fmt = (v: number) => (unit === "bps" ? formatBps(v, 0) : formatInt(v));
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 8 }}>
          <CartesianGrid stroke="#1c2f4d" strokeDasharray="2 4" vertical={false} />
          <XAxis dataKey="x" stroke="#5b6c88" tick={{ fontSize: 12 }} minTickGap={30} />
          <YAxis stroke="#5b6c88" tick={{ fontSize: 12 }} tickFormatter={fmt} width={72} />
          <Tooltip {...tip} formatter={(v) => fmt(Number(v))} />
          {keys.map((k, i) => (
            <Line key={k} dataKey={k} name={k} stroke={PALETTE[i % PALETTE.length]} strokeWidth={1.6} dot={data.length < 20} connectNulls={false} isAnimationActive={false} />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function Bars({ data, unit = "bps", height = 280 }: { data: { x: string; y: number }[]; unit?: "bps" | "pct"; height?: number }) {
  if (!data.length) return <div style={{ height }} className="grid place-items-center rounded-md border border-dashed border-rule text-sm text-muted">No observations yet.</div>;
  const fmt = (v: number) => (unit === "bps" ? formatBps(v, 0) : `${(v * 100).toFixed(0)}%`);
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 8 }}>
          <CartesianGrid stroke="#1c2f4d" strokeDasharray="2 4" vertical={false} />
          <XAxis dataKey="x" stroke="#5b6c88" tick={{ fontSize: 11 }} interval={0} angle={-35} textAnchor="end" height={70} />
          <YAxis stroke="#5b6c88" tick={{ fontSize: 12 }} tickFormatter={fmt} width={72} />
          <Tooltip {...tip} formatter={(v) => fmt(Number(v))} />
          <Bar dataKey="y" fill="#45d3c7" fillOpacity={0.75} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
