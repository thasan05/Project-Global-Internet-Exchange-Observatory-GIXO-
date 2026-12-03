"use client";
import { useState } from "react";

export function SourceActions({ id, disabledReason }: { id: string; disabledReason?: string | null }) {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  if (disabledReason) return <p className="text-sm text-muted">{disabledReason}</p>;
  const run = async (action: "test" | "refresh") => {
    setBusy(action);
    setResult(null);
    try {
      const r = await fetch("/api/sources/action", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ id, action }) });
      const j = await r.json();
      setResult(JSON.stringify(j, null, 2));
    } catch (e) {
      setResult(`Request failed: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="space-y-2">
      <label className="block text-sm">
        <span className="mb-1 block text-muted">Admin token</span>
        <input type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" className="w-64 rounded-md border border-rule bg-panel px-2.5 py-1.5 text-sm" />
      </label>
      <div className="flex gap-2">
        <button type="button" disabled={!token || !!busy} onClick={() => run("test")} className="rounded-md bg-panel-2 px-3 py-1.5 text-sm hover:bg-rule disabled:opacity-50">
          {busy === "test" ? "Testing…" : "Test source"}
        </button>
        <button type="button" disabled={!token || !!busy} onClick={() => run("refresh")} className="rounded-md bg-panel-2 px-3 py-1.5 text-sm hover:bg-rule disabled:opacity-50">
          {busy === "refresh" ? "Refreshing…" : "Refresh source"}
        </button>
      </div>
      <p className="text-xs text-faint">Test fetches and validates without storing. Refresh runs the full ingestion for this source and records the outcome.</p>
      {result && <pre className="max-h-60 overflow-auto rounded-md bg-abyss p-3 text-xs" aria-live="polite">{result}</pre>}
    </div>
  );
}
