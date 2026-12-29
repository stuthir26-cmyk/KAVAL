"use client";

// The lasting fix for a bad release: what Gemini changed, how it was checked, and Ship.
// Uses the incident sheet's existing styles. Shows nothing when there is no code fix.

import { useEffect, useState } from "react";
import type { CodeFix } from "@/lib/live/codefix";
import { rupees } from "./CostBox";
import Diff from "./Diff";

const WORDS: Record<CodeFix["state"], string> = {
  writing: "Gemini is writing a patch",
  ready: "Patch ready, waiting for approval",
  gave_up: "No patch",
  shipping: "Building and shipping",
  checking: "Shipped, checking it stays healthy",
  live: "Fixed release is live",
  not_healthy: "Needs a person",
};

export default function CodeFixPanel({ id, recovered, approver }: { id: string; recovered: boolean; approver: boolean }) {
  const [fix, setFix] = useState<CodeFix | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let on = true;
    const load = () =>
      fetch(`/api/live/incidents/${id}/codefix`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => on && j && setFix(j.fix))
        .catch(() => {});
    void load();
    const t = setInterval(load, 2000);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, [id]);

  if (!fix) return null;
  const ship = async () => {
    setBusy(true);
    setErr(null);
    const r = await fetch(`/api/live/incidents/${id}/codefix`, { method: "POST" }).catch(() => null);
    const j = await r?.json().catch(() => null);
    if (r?.ok) setFix(j.fix);
    else setErr(j?.error ?? "Kaval did not answer. Try again.");
    setBusy(false);
  };

  return (
    <section className="live-panel live-fix" aria-labelledby="live-code">
      <h2 id="live-code">Code fix, written by Gemini</h2>
      <p role="status" className="live-lead">
        {WORDS[fix.state]}
      </p>
      {fix.explanation && <p>{fix.explanation}</p>}
      {fix.error && <p className="live-note bad">{fix.error}</p>}
      {fix.diff && <Diff text={fix.diff} />}
      {fix.checks.length > 0 && (
        <ul className="live-hyps">
          {fix.checks.map((c) => (
            <li key={c.name}>
              <span className={`state ${c.ok ? "survives" : "out"}`}>{c.ok ? "Passed" : "Failed"}</span>
              <p>{c.name}</p>
            </li>
          ))}
        </ul>
      )}
      {fix.test && (
        <details>
          <summary>Read Gemini&rsquo;s test</summary>
          <pre className="live-cmd mono">{fix.test}</pre>
        </details>
      )}
      {fix.state === "ready" &&
        (!approver ? (
          <p className="live-note">Only approvers can ship a code fix.</p>
        ) : recovered ? (
          <div className="live-approve">
            <button className="btn btn-primary btn-xl" onClick={ship} disabled={busy} aria-busy={busy}>
              {busy ? "Shipping…" : "Approve patch and ship"}
            </button>
          </div>
        ) : (
          <p className="live-note">First approve the undo above. Once the service has recovered, you can ship this patch.</p>
        ))}
      {err && (
        <p className="live-note bad" role="alert">
          {err}
        </p>
      )}
      <details>
        <summary>How the patch was made</summary>
        <ol className="live-log">
          {fix.log.map((l, i) => (
            <li key={i}>
              <span className="mono muted">{new Date(l.ts).toLocaleTimeString([], { hour12: false })}</span>
              <span>{l.text}</span>
            </li>
          ))}
        </ol>
      </details>
      <p className="t-small muted">
        {fix.model}, attempt {fix.attempts}.{fix.usage?.log?.length ? ` This patch cost about ${rupees(fix.usage.log.reduce((n, c) => n + c.inr, 0))} on top of the investigation.` : ""} Tests ran in a container with no
        network. Kaval ships only the exact code that passed.
      </p>
    </section>
  );
}
