"use client";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="max-w-xl">
      <h1 className="font-cond text-2xl font-semibold">This page could not load its data</h1>
      <p className="mt-2 text-muted">The database query failed{error.digest ? ` (reference ${error.digest})` : ""}. No partial or substitute figures are shown.</p>
      <button type="button" onClick={reset} className="mt-4 rounded-md bg-panel-2 px-3 py-1.5 text-sm hover:bg-rule">Try again</button>
    </div>
  );
}
