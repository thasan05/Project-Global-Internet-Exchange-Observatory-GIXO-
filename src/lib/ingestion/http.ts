/**
 * Resilient HTTP for source adapters: timeouts, exponential backoff with jitter,
 * Retry-After support, per-host request spacing (rate limiting), in-flight
 * request de-duplication and a response size cap. Pure w.r.t. clock/sleep so it is testable.
 */
export const USER_AGENT =
  process.env.GIXO_USER_AGENT ??
  "GIXO-Observatory/0.1 (+https://github.com/thasan05/Project-Global-Internet-Exchange-Observatory-GIXO-)";

export type FailureKind = "timeout" | "network" | "http" | "too_large" | "schema" | "circuit_open";

export class SourceError extends Error {
  constructor(
    message: string,
    readonly kind: FailureKind,
    readonly url: string,
    readonly status: number | null = null,
    readonly ms: number | null = null,
    /** The response that caused the failure, when there was one (for the raw-response viewer). */
    readonly response: HttpResponse | null = null,
  ) {
    super(message);
    this.name = "SourceError";
  }
}

export interface HttpResponse {
  url: string;
  status: number;
  contentType: string;
  text: string;
  bytes: number;
  ms: number;
  fetchedAt: Date;
  attempts: number;
}

export interface RequestOptions {
  timeoutMs?: number;
  retries?: number;
  baseDelayMs?: number;
  headers?: Record<string, string>;
  maxBytes?: number;
  method?: "GET" | "POST";
  body?: string;
  /** Do not retry these statuses (e.g. 401/403/404 are permanent). */
  acceptStatuses?: number[];
}

export interface HttpClientDeps {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
  /** Minimum spacing between requests to the same host, in ms. */
  hostSpacingMs?: Record<string, number>;
  defaultHostSpacingMs?: number;
}

const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);

export class HttpClient {
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly hostNext = new Map<string, number>();
  private readonly inflight = new Map<string, Promise<HttpResponse>>();
  private readonly spacing: Record<string, number>;
  private readonly defaultSpacing: number;
  requestCount = 0;

  constructor(deps: HttpClientDeps = {}) {
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = deps.now ?? Date.now;
    this.random = deps.random ?? Math.random;
    this.spacing = deps.hostSpacingMs ?? {};
    this.defaultSpacing = deps.defaultHostSpacingMs ?? 250;
  }

  /** Reserve the next slot for `host`, honouring the configured spacing. */
  private async throttle(host: string): Promise<void> {
    const spacing = this.spacing[host] ?? this.defaultSpacing;
    const t = this.now();
    const next = this.hostNext.get(host) ?? 0;
    const slot = Math.max(t, next);
    this.hostNext.set(host, slot + spacing);
    if (slot > t) await this.sleep(slot - t);
  }

  /** Penalise a host after a 429 so concurrent callers also back off. */
  private penalise(host: string, ms: number) {
    this.hostNext.set(host, Math.max(this.hostNext.get(host) ?? 0, this.now() + ms));
  }

  request(url: string, opts: RequestOptions = {}): Promise<HttpResponse> {
    const key = `${opts.method ?? "GET"} ${url} ${opts.body ?? ""}`;
    const existing = this.inflight.get(key);
    if (existing) return existing; // de-duplicate identical concurrent requests
    const p = this.doRequest(url, opts).finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  private async doRequest(url: string, opts: RequestOptions): Promise<HttpResponse> {
    const retries = opts.retries ?? 2;
    const base = opts.baseDelayMs ?? 1000;
    const timeoutMs = opts.timeoutMs ?? 20_000;
    const maxBytes = opts.maxBytes ?? 80 * 1024 * 1024;
    const host = new URL(url).host;
    let lastErr: SourceError | null = null;

    for (let attempt = 0; attempt <= retries; attempt++) {
      if (attempt > 0) {
        const backoff = base * 2 ** (attempt - 1);
        await this.sleep(backoff + Math.floor(this.random() * base * 0.25));
      }
      await this.throttle(host);
      const started = this.now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      this.requestCount++;
      try {
        const res = await this.fetchImpl(url, {
          method: opts.method ?? "GET",
          body: opts.body,
          headers: { "User-Agent": USER_AGENT, Accept: "application/json, text/plain;q=0.9, */*;q=0.5", ...(opts.headers ?? {}) },
          signal: ctrl.signal,
          redirect: "follow",
        });
        const declared = Number(res.headers.get("content-length") ?? "0");
        if (declared > maxBytes) {
          throw new SourceError(`response too large (${declared} bytes)`, "too_large", url, res.status, this.now() - started);
        }
        const text = await res.text();
        const ms = this.now() - started;
        const bytes = Buffer.byteLength(text);
        if (bytes > maxBytes) throw new SourceError(`response too large (${bytes} bytes)`, "too_large", url, res.status, ms);
        if (res.ok || opts.acceptStatuses?.includes(res.status)) {
          return {
            url,
            status: res.status,
            contentType: res.headers.get("content-type") ?? "",
            text,
            bytes,
            ms,
            fetchedAt: new Date(this.now()),
            attempts: attempt + 1,
          };
        }
        lastErr = new SourceError(`HTTP ${res.status}`, "http", url, res.status, ms, {
          url,
          status: res.status,
          contentType: res.headers.get("content-type") ?? "",
          text,
          bytes,
          ms,
          fetchedAt: new Date(this.now()),
          attempts: attempt + 1,
        });
        if (res.status === 429) {
          const ra = Number(res.headers.get("retry-after"));
          this.penalise(host, Number.isFinite(ra) && ra > 0 ? Math.min(ra, 120) * 1000 : base * 4);
        }
        if (!RETRYABLE.has(res.status)) throw lastErr;
      } catch (e) {
        if (e instanceof SourceError) {
          lastErr = e;
          if (e.kind === "too_large" || (e.kind === "http" && !RETRYABLE.has(e.status ?? 0))) throw e;
        } else {
          const ms = this.now() - started;
          const aborted = (e as Error)?.name === "AbortError";
          lastErr = new SourceError(
            aborted ? `timeout after ${timeoutMs} ms` : `network error: ${(e as Error)?.message ?? String(e)}`,
            aborted ? "timeout" : "network",
            url,
            null,
            ms,
          );
        }
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastErr ?? new SourceError("request failed", "network", url);
  }

  async json<T = unknown>(url: string, opts: RequestOptions = {}): Promise<{ data: T; res: HttpResponse }> {
    const res = await this.request(url, opts);
    try {
      return { data: JSON.parse(res.text) as T, res };
    } catch {
      throw new SourceError(`response is not valid JSON (content-type: ${res.contentType || "unknown"})`, "schema", url, res.status, res.ms, res);
    }
  }
}

// ---------------------------------------------------------------------------
// Circuit breaker — state persisted per source in data_sources.
// ---------------------------------------------------------------------------
export interface CircuitState {
  circuit_state: "closed" | "open" | "half_open";
  consecutive_failures: number;
  last_attempt_at: Date | null;
}

export const CIRCUIT_FAILURE_THRESHOLD = 3;
const CIRCUIT_BASE_COOLDOWN_S = 15 * 60;
const CIRCUIT_MAX_COOLDOWN_S = 24 * 3600;

export function circuitCooldownSeconds(failures: number): number {
  const over = Math.max(0, failures - CIRCUIT_FAILURE_THRESHOLD);
  return Math.min(CIRCUIT_BASE_COOLDOWN_S * 2 ** over, CIRCUIT_MAX_COOLDOWN_S);
}

/** Should we attempt this source now? Returns the state to use for the attempt. */
export function circuitDecision(s: CircuitState, now: Date): { attempt: boolean; state: CircuitState["circuit_state"] } {
  if (s.circuit_state !== "open") return { attempt: true, state: s.circuit_state };
  const last = s.last_attempt_at?.getTime() ?? 0;
  const elapsed = (now.getTime() - last) / 1000;
  if (elapsed >= circuitCooldownSeconds(s.consecutive_failures)) return { attempt: true, state: "half_open" };
  return { attempt: false, state: "open" };
}

export function circuitAfter(s: CircuitState, success: boolean): Pick<CircuitState, "circuit_state" | "consecutive_failures"> {
  if (success) return { circuit_state: "closed", consecutive_failures: 0 };
  const failures = s.consecutive_failures + 1;
  return { circuit_state: failures >= CIRCUIT_FAILURE_THRESHOLD ? "open" : "closed", consecutive_failures: failures };
}
