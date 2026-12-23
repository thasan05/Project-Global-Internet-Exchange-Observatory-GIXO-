"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";

interface Draft {
  revision: number;
  status: string;
  model: string | null;
  sentences: { text: string; factIds: string[]; origin: string }[];
  rejected: { text: string; reason: string }[];
}

/** Read the AI-worded version of a report and decide whether visitors may see it. Needs the admin token. */
export function ReportReview({ id }: { id: number }) {
  const router = useRouter();
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const post = async (action: "preview" | "approve" | "reject") => {
    setBusy(true);
    setMessage(null);
    try {
      const r = await fetch("/api/reports/action", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ id, action, revision: draft?.revision }) });
      const j = await r.json();
      if (!r.ok) setMessage(String(j.error ?? `HTTP ${r.status}`));
      else if (action === "preview") setDraft(j as Draft);
      else {
        setDraft(null);
        setMessage(action === "approve" ? "Approved. Visitors now see the AI wording." : "Rejected. Visitors see the template wording.");
        router.refresh();
      }
    } catch (e) {
      setMessage(`Request failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  const button = "rounded-md bg-panel-2 px-3 py-1.5 text-sm hover:bg-rule disabled:opacity-50";
  return (
    <div className="space-y-3">
      <label className="block text-sm">
        <span className="mb-1 block text-muted">Admin token</span>
        <input type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" className="w-64 max-w-full rounded-md border border-rule bg-panel px-2.5 py-1.5 text-sm" />
      </label>
      <button type="button" disabled={!token || busy} onClick={() => post("preview")} className={button}>
        {busy && !draft ? "Loading…" : "Read the AI wording"}
      </button>
      {draft && (
        <div className="space-y-3">
          <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed">
            {draft.sentences.map((s, i) => (
              <li key={i}>
                {s.text} <span className="text-xs text-faint">({s.origin === "model" ? "AI wording" : "template"}: {s.factIds.join(", ")})</span>
              </li>
            ))}
          </ol>
          {draft.rejected.length > 0 && (
            <details className="text-sm text-muted">
              <summary className="cursor-pointer">Replaced by the template ({draft.rejected.length})</summary>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {draft.rejected.map((r, i) => (
                  <li key={i}>{r.text} <span className="text-unavailable">({r.reason})</span></li>
                ))}
              </ul>
            </details>
          )}
          <div className="flex gap-2">
            <button type="button" disabled={busy || draft.status === "approved"} onClick={() => post("approve")} className={button}>Approve and show</button>
            <button type="button" disabled={busy || draft.status === "rejected"} onClick={() => post("reject")} className={button}>Reject</button>
          </div>
        </div>
      )}
      <p className="text-sm text-muted" aria-live="polite">{message}</p>
    </div>
  );
}
