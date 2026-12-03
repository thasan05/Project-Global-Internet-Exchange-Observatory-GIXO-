import { describe, expect, it } from "vitest";
import { HttpClient, SourceError, circuitAfter, circuitDecision, circuitCooldownSeconds } from "../src/lib/ingestion/http";

function fakeClock() {
  let t = 1_000_000;
  const sleeps: number[] = [];
  return {
    now: () => t,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      t += ms;
    },
    sleeps,
  };
}

function respond(status: number, body: string, headers: Record<string, string> = {}) {
  return new Response(body, { status, headers });
}

describe("HttpClient", () => {
  it("retries 503 with exponential backoff then succeeds", async () => {
    const clock = fakeClock();
    const seq = [respond(503, "x"), respond(503, "x"), respond(200, "[]", { "content-type": "application/json" })];
    let calls = 0;
    const c = new HttpClient({ fetchImpl: (async () => seq[calls++]) as typeof fetch, ...clock, random: () => 0, defaultHostSpacingMs: 0 });
    const r = await c.json("https://example.org/a", { retries: 2, baseDelayMs: 100 });
    expect(r.data).toEqual([]);
    expect(r.res.attempts).toBe(3);
    expect(clock.sleeps).toEqual([100, 200]);
  });

  it("does not retry permanent failures such as 401/403/404", async () => {
    let calls = 0;
    const c = new HttpClient({ fetchImpl: (async () => (calls++, respond(403, "no"))) as typeof fetch, ...fakeClock(), defaultHostSpacingMs: 0 });
    await expect(c.request("https://example.org/a", { retries: 3 })).rejects.toMatchObject({ kind: "http", status: 403 });
    expect(calls).toBe(1);
  });

  it("honours Retry-After on 429 (rate-limit test)", async () => {
    const clock = fakeClock();
    const seq = [respond(429, "slow down", { "retry-after": "7" }), respond(200, "{}")];
    let calls = 0;
    const c = new HttpClient({ fetchImpl: (async () => seq[calls++]) as typeof fetch, ...clock, random: () => 0, defaultHostSpacingMs: 0 });
    await c.json("https://api.example.org/x", { retries: 1, baseDelayMs: 10 });
    // backoff (10ms) + wait until the penalised slot (7s after the 429)
    expect(clock.sleeps.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(7000);
  });

  it("spaces requests to the same host", async () => {
    const clock = fakeClock();
    const c = new HttpClient({ fetchImpl: (async () => respond(200, "{}")) as typeof fetch, ...clock, hostSpacingMs: { "pdb.example": 3000 } });
    await c.request("https://pdb.example/1");
    await c.request("https://pdb.example/2");
    await c.request("https://pdb.example/3");
    expect(clock.sleeps).toEqual([3000, 3000]);
  });

  it("de-duplicates identical in-flight requests", async () => {
    let calls = 0;
    const c = new HttpClient({
      fetchImpl: (async () => {
        calls++;
        await new Promise((r) => setTimeout(r, 5));
        return respond(200, "{}");
      }) as typeof fetch,
      defaultHostSpacingMs: 0,
    });
    await Promise.all([c.request("https://e.org/x"), c.request("https://e.org/x"), c.request("https://e.org/x")]);
    expect(calls).toBe(1);
  });

  it("reports timeouts (API timeout test)", async () => {
    const c = new HttpClient({
      fetchImpl: ((_u: string, init: RequestInit) =>
        new Promise((_r, rej) => init.signal!.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" }))))) as unknown as typeof fetch,
      sleep: async () => undefined,
      defaultHostSpacingMs: 0,
    });
    await expect(c.request("https://slow.example/x", { timeoutMs: 20, retries: 1 })).rejects.toMatchObject({ kind: "timeout" });
  });

  it("reports network failures (API unavailable test)", async () => {
    const c = new HttpClient({ fetchImpl: (async () => { throw new TypeError("fetch failed"); }) as typeof fetch, sleep: async () => undefined, defaultHostSpacingMs: 0 });
    const err = await c.request("https://down.example/x", { retries: 2 }).catch((e) => e);
    expect(err).toBeInstanceOf(SourceError);
    expect(err.kind).toBe("network");
  });

  it("rejects malformed JSON as a schema failure", async () => {
    const c = new HttpClient({ fetchImpl: (async () => respond(200, "<html>dashboard</html>", { "content-type": "text/html" })) as typeof fetch, defaultHostSpacingMs: 0 });
    await expect(c.json("https://e.org/stats")).rejects.toMatchObject({ kind: "schema" });
  });

  it("enforces a response size cap", async () => {
    const c = new HttpClient({ fetchImpl: (async () => respond(200, "x".repeat(2000))) as typeof fetch, defaultHostSpacingMs: 0 });
    await expect(c.request("https://e.org/big", { maxBytes: 1000 })).rejects.toMatchObject({ kind: "too_large" });
  });
});

describe("circuit breaker", () => {
  const now = new Date("2026-12-02T12:00:00Z");
  it("opens after repeated failures and closes on success", () => {
    let s = { circuit_state: "closed" as const, consecutive_failures: 0, last_attempt_at: null };
    let st: { circuit_state: "closed" | "open" | "half_open"; consecutive_failures: number } = s;
    for (let i = 0; i < 3; i++) st = circuitAfter({ ...st, last_attempt_at: now }, false);
    expect(st).toEqual({ circuit_state: "open", consecutive_failures: 3 });
    expect(circuitAfter({ ...st, last_attempt_at: now }, true)).toEqual({ circuit_state: "closed", consecutive_failures: 0 });
  });
  it("skips open circuits until the cooldown elapses, then half-opens", () => {
    const open = { circuit_state: "open" as const, consecutive_failures: 3, last_attempt_at: new Date(now.getTime() - 60_000) };
    expect(circuitDecision(open, now)).toEqual({ attempt: false, state: "open" });
    const later = new Date(now.getTime() + circuitCooldownSeconds(3) * 1000);
    expect(circuitDecision(open, later)).toEqual({ attempt: true, state: "half_open" });
  });
  it("caps cooldown growth at 24h", () => {
    expect(circuitCooldownSeconds(50)).toBe(86400);
  });
});
