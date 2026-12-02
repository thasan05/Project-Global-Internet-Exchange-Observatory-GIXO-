import { describe, expect, it } from "vitest";
import { classifyExchange, classifyMeasurement, THRESHOLDS } from "../src/lib/ingestion/freshness";
import { countryCode, regionFor } from "../src/lib/geo/countries";

const now = new Date("2026-12-02T12:00:00Z");
const ago = (s: number) => new Date(now.getTime() - s * 1000);

describe("freshness", () => {
  it("classifies grapher samples by age", () => {
    expect(classifyMeasurement(ago(600), THRESHOLDS.ixp_manager, now)).toBe("LIVE");
    expect(classifyMeasurement(ago(3600), THRESHOLDS.ixp_manager, now)).toBe("RECENT");
    expect(classifyMeasurement(new Date("2016-02-11T07:03:36Z"), THRESHOLDS.ixp_manager, now)).toBe("HISTORICAL");
  });
  it("never classifies PCH snapshots as LIVE, even when dated today", () => {
    expect(classifyMeasurement(ago(60), THRESHOLDS.pch, now)).toBe("RECENT");
  });
  it("distrusts future timestamps", () => {
    expect(classifyMeasurement(new Date(now.getTime() + 3600_000), THRESHOLDS.ixp_manager, now)).toBeNull();
  });
  it("does not call an exchange LIVE just because its API responded", () => {
    const r = classifyExchange({ traffic: [], hasMetadata: true, trafficSourcesAllFailing: false, trafficSourceCount: 1 }, now);
    expect(r.status).toBe("METADATA_ONLY");
  });
  it("marks failing configured feeds as UNAVAILABLE", () => {
    expect(classifyExchange({ traffic: [], hasMetadata: true, trafficSourcesAllFailing: true, trafficSourceCount: 2 }, now).status).toBe("UNAVAILABLE");
  });
  it("uses the best evidence across providers", () => {
    const r = classifyExchange({ traffic: [{ provider: "pch", latest: ago(86400) }, { provider: "decix", latest: ago(300) }], hasMetadata: true, trafficSourcesAllFailing: false, trafficSourceCount: 2 }, now);
    expect(r.status).toBe("LIVE");
  });
  it("is UNKNOWN with no evidence", () => {
    expect(classifyExchange({ traffic: [], hasMetadata: false, trafficSourcesAllFailing: false, trafficSourceCount: 0 }, now).status).toBe("UNKNOWN");
  });
});

describe("countries", () => {
  it("maps provider country names to ISO codes", () => {
    expect(countryCode("Argentina")).toBe("AR");
    expect(countryCode("United States")).toBe("US");
    expect(countryCode("Korea, Republic of")).toBe("KR");
    expect(countryCode("Côte d'Ivoire")).toBe("CI");
    expect(countryCode("de")).toBe("DE");
    expect(countryCode("Atlantis")).toBeNull();
  });
  it("maps to the seven regions, preferring PeeringDB's own label", () => {
    expect(regionFor("BD")).toBe("Asia Pacific");
    expect(regionFor("AE")).toBe("Middle East");
    expect(regionFor("NZ")).toBe("Oceania");
    expect(regionFor("AU", "Australia")).toBe("Oceania");
    expect(regionFor("TR", "Middle East")).toBe("Middle East");
    expect(regionFor(null)).toBeNull();
  });
});
