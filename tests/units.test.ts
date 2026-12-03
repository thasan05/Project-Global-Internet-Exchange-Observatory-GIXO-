import { describe, expect, it } from "vitest";
import { formatBps, fromUnixMillis, fromUnixSeconds, inferIntervals, parseUtc, toBps } from "../src/lib/ingestion/units";

describe("toBps", () => {
  it("pins every provider multiplier", () => {
    // IXP Manager Grapher JSON (category=bits) is already bps.
    expect(toBps(860690528264, "bps")).toBe(860690528264);
    // PCH directory traf/avg/trgh are kbps (DE-CIX FRA: 21,284,069,804 kbps ≈ 21.3 Tbps).
    expect(toBps("21284069804", "kbps")).toBe(21_284_069_804_000);
    // PeeringDB netixlan.speed and IX-F if_speed are Mbps.
    expect(toBps(100000, "Mbps")).toBe(100_000_000_000);
    // Raw MRTG .log files store bytes/s.
    expect(toBps(125, "bytes_per_second")).toBe(1000);
  });
  it("rejects missing, negative and non-numeric values instead of inventing zeros", () => {
    expect(toBps(null, "bps")).toBeNull();
    expect(toBps(undefined, "bps")).toBeNull();
    expect(toBps("", "bps")).toBeNull();
    expect(toBps(-1, "bps")).toBeNull();
    expect(toBps("abc", "bps")).toBeNull();
    expect(toBps(Number.NaN, "bps")).toBeNull();
    expect(toBps(0, "bps")).toBe(0);
  });
});

describe("timestamps", () => {
  it("parses unix seconds and millis as UTC", () => {
    expect(fromUnixSeconds(1796155287)!.toISOString()).toBe("2026-12-01T20:01:27.000Z");
    expect(fromUnixMillis(1795982400000)!.toISOString()).toBe("2026-11-29T20:00:00.000Z");
  });
  it("refuses unit mix-ups", () => {
    expect(fromUnixSeconds(1795982400000)).toBeNull();
    expect(fromUnixMillis(1796155287)).toBeNull();
    expect(fromUnixSeconds(0)).toBeNull();
  });
  it("treats provider date strings as UTC", () => {
    expect(parseUtc("2026-11-30")!.toISOString()).toBe("2026-11-30T00:00:00.000Z");
    expect(parseUtc("19980401")!.toISOString()).toBe("1998-04-01T00:00:00.000Z");
    expect(parseUtc("2024-07-26T15:34:35Z")!.toISOString()).toBe("2024-07-26T15:34:35.000Z");
    expect(parseUtc("2026-12-01 16:06:42")!.toISOString()).toBe("2026-12-01T16:06:42.000Z");
    expect(parseUtc("")).toBeNull();
    expect(parseUtc("not a date")).toBeNull();
  });
});

describe("inferIntervals", () => {
  it("detects mixed MRTG resolutions", () => {
    const ts = [0, 86400, 86400 + 7200, 86400 + 9000, 86400 + 9300, 86400 + 9600];
    expect(inferIntervals(ts)).toEqual([86400, 86400, 7200, 1800, 300, 300]);
  });
});

describe("formatBps", () => {
  it("formats and shows N/A for missing", () => {
    expect(formatBps(20315448903030)).toBe("20.32 Tbps");
    expect(formatBps(null)).toBe("N/A");
  });
});

describe("inferIntervals clamps sub-step deltas", () => {
  it("treats poll-time head rows as the 300 s MRTG step", () => {
    expect(inferIntervals([1796154900, 1796154987, 1796155287])).toEqual([300, 300, 300]);
  });
});
