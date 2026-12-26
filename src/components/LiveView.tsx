"use client";

// Live view: real incidents from the cluster, above the replay list. Polls every 2 s
// (the free tunnel has no server-sent events). Shows the state in words with times, the
// verdict with struck-out suspects, evidence that links to the shop's own dashboards,
// one large Approve button that works on a phone, and the error rate falling after the fix.

import { useCallback, useEffect, useRef, useState } from "react";
import type { Incident, IncidentState } from "@/lib/live/incidents";
import { evidenceLink } from "@/lib/live/links";
import type { Verdict } from "@/lib/types";

export interface Person {
  name: string;
  role: "approver" | "viewer";
}
export interface LiveData {
  live: boolean;
  me: Person | null;
  problem?: string | null;
  incidents: Incident[];
  shop_url?: string | null;
  watcher?: { running: boolean; last_poll: string | null; error: string | null; changes: number };
  server_time?: string;
}

const CLOSED: IncidentState[] = ["recovered", "failed", "closed"];

export const STATE_WORDS: Record<IncidentState, string> = {
  open: "Alert received",
  investigating: "Investigating",
  awaiting_approval: "Waiting for approval",
  handed_over: "Handed over to a person",
  applying: "Applying the fix",
  checking: "Checking recovery",
  recovered: "Recovered",
  not_recovered: "Not recovered",
  failed: "Failed",
  closed: "Closed",
};

const clock = (ts?: string) => (ts ? new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }) : "");
function mmss(s: number) {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.max(0, Math.floor(s % 60))).padStart(2, "0")}`;
}
const since = (from?: string, to?: string) => (from && to ? (Date.parse(to) - Date.parse(from)) / 1000 : null);

async function call<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, body === undefined ? { cache: "no-store" } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}

/** Polls the live incident list every 2 s while the tab is visible. Off (one call) when live mode is off. */
export function useLive(): { data: LiveData | null; refresh: () => void } {
  const [data, setData] = useState<LiveData | null>(null);
  const refresh = useCallback(() => {
    call<LiveData>("/api/live/incidents")
      .then(setData)
      .catch(() => {});
  }, []);
  useEffect(() => {
    refresh();
  }, [refresh]);
  useEffect(() => {
    if (!data?.live) return;
    const t = setInterval(() => {
      if (!document.hidden) refresh();
    }, 2000);
    return () => clearInterval(t);
  }, [data?.live, refresh]);
  return { data, refresh };
}

function SignIn({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="live-signin"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setErr(null);
        try {
          await call("/api/auth/login", { code });
          setCode("");
          onDone();
        } catch (x) {
          setErr((x as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label htmlFor="live-code" className="t-small">
        Sign in with your access code to see live incidents
      </label>
      <div className="live-signin-row">
        <input id="live-code" type="password" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} maxLength={100} />
        <button className="btn btn-primary" disabled={!code.trim() || busy} aria-busy={busy}>
          Sign in
        </button>
      </div>
      {err && (
        <p className="t-small live-err" role="alert">
          {err}
        </p>
      )}
    </form>
  );
}

/** The Live group at the top of the incident list. Renders nothing when live mode is off. */
export function LiveInbox({ data, selected, onSelect, refresh }: { data: LiveData | null; selected: string | null; onSelect: (id: string) => void; refresh: () => void }) {
  if (!data?.live) return null;
  const list = data.incidents;
  return (
    <section className="inbox-group live-group" aria-labelledby="inbox-live">
      <h3 id="inbox-live" className="t-label inbox-group-h">
        <span className="live-dot" aria-hidden="true" /> Live · {data.me ? list.length : "sign in"}
      </h3>
      {!data.me ? (
        <SignIn onDone={refresh} />
      ) : (
        <>
          <p className="t-small live-me">
            {data.me.name} ({data.me.role === "approver" ? "can approve" : "view only"}) ·{" "}
            <button
              className="linklike"
              onClick={async () => {
                await call("/api/auth/logout", {});
                refresh();
              }}
            >
              Sign out
            </button>
          </p>
          {data.problem && (
            <p className="t-small live-err" role="alert">
              {data.problem}
            </p>
          )}
          {!list.length && <p className="t-small live-quiet">No live incidents. The shop is quiet.</p>}
          <ul className="inbox-list">
            {list.map((i) => (
              <li key={i.id}>
                <button className="inbox-item" aria-current={i.id === selected} onClick={() => onSelect(i.id)} title={i.title}>
                  <span className="sid">{clock(i.times.alert_at).slice(0, 5)}</span>
                  <span className="title">{i.title || "Alert"}</span>
                  <span className={`done live-state s-${i.state}`}>{STATE_WORDS[i.state]}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

const STEPS: { key: keyof Incident["times"]; label: string }[] = [
  { key: "alert_at", label: "Alert" },
  { key: "investigate_at", label: "Investigating" },
  { key: "verdict_at", label: "Verdict" },
  { key: "approved_at", label: "Approval" },
  { key: "applied_at", label: "Fixed" },
  { key: "recovered_at", label: "Recovered" },
];

function StateStrip({ inc, now }: { inc: Incident; now: number }) {
  const handed = inc.state === "handed_over" || inc.state === "not_recovered" || inc.state === "failed";
  const steps = handed && !inc.times.approved_at ? STEPS.slice(0, 3) : STEPS;
  const doneUntil = steps.reduce((n, s, i) => (inc.times[s.key] ? i : n), -1);
  const t = CLOSED.includes(inc.state) || inc.state === "handed_over" || inc.state === "not_recovered" ? (inc.times.recovered_at ?? inc.times.closed_at ?? inc.times.verdict_at ?? new Date(now).toISOString()) : new Date(now).toISOString();
  const total = since(inc.times.alert_at, t) ?? 0;
  return (
    <div className="live-strip-wrap">
      <p className="live-status">
        <b>{STATE_WORDS[inc.state]}</b>
        <span className="muted"> · {mmss(total)} since the alert</span>
      </p>
      <ol className="live-strip" aria-label="Incident progress">
        {steps.map((s, i) => {
          const at = inc.times[s.key];
          const status = at ? "done" : i === doneUntil + 1 && !CLOSED.includes(inc.state) && !handed ? "now" : "todo";
          const off = since(inc.times.alert_at, at);
          return (
            <li key={s.key} className={`step ${status}`} aria-current={status === "now" ? "step" : undefined}>
              <span className="step-mark" aria-hidden="true">
                {status === "done" ? "✓" : status === "now" ? "•" : ""}
              </span>
              <span className="step-label">{s.key === "approved_at" && at ? "Approved" : s.label}</span>
              <span className="step-time mono">{at ? (i === 0 ? clock(at) : `+${mmss(off ?? 0)}`) : status === "now" ? "waiting" : "–"}</span>
              <span className="sr-only">{status === "done" ? "done" : status === "now" ? "in progress" : "not yet"}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function ErrorChart({ inc }: { inc: Incident }) {
  const w = inc.watch;
  if (!w || w.points.length < 2) return null;
  const pts = w.points;
  const W = 560;
  const H = 150;
  const P = { l: 8, r: 64, t: 16, b: 24 };
  const isErr = w.metric === "error_rate";
  const nums = pts.map((p) => p.v).filter((v): v is number => typeof v === "number");
  const max = Math.max(...nums, w.baseline, isErr ? 0.1 : 1) * 1.15;
  const t0 = Date.parse(pts[0].ts);
  const t1 = Date.parse(pts[pts.length - 1].ts);
  const x = (ts: string) => P.l + ((Date.parse(ts) - t0) / Math.max(1, t1 - t0)) * (W - P.l - P.r);
  const y = (v: number) => P.t + (1 - v / max) * (H - P.t - P.b);
  let d = "";
  pts.forEach((p, i) => {
    if (typeof p.v !== "number") return;
    d += `${i && typeof pts[i - 1].v === "number" ? "L" : "M"}${x(p.ts).toFixed(1)},${y(p.v).toFixed(1)}`;
  });
  const fmt = (v: number) => (isErr ? `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%` : `${Math.round(v)} ms`);
  const last = [...pts].reverse().find((p) => typeof p.v === "number");
  const fixX = inc.times.applied_at ? x(inc.times.applied_at) : null;
  const rec = inc.recovery?.recovered_in_s;
  return (
    <figure className="live-chart">
      <figcaption className="t-label">
        {isErr ? "Error rate" : "Slowest 5% of responses"} on <span className="mono">{w.service}</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${isErr ? "Error rate" : "Response time"} on ${w.service}, latest ${last?.v != null ? fmt(last.v) : "unknown"}${rec != null ? `, recovered ${rec} seconds after the fix` : ""}`}>
        <line x1={P.l} x2={W - P.r} y1={y(0)} y2={y(0)} className="axis" />
        <line x1={P.l} x2={W - P.r} y1={y(w.baseline)} y2={y(w.baseline)} className="baseline" />
        <text x={P.l} y={y(w.baseline) - 6} className="lbl">
          normal
        </text>
        {fixX !== null && (
          <>
            <line x1={fixX} x2={fixX} y1={P.t - 8} y2={H - P.b} className="fix-mark" />
            <text x={fixX + 4} y={P.t - 2} className="lbl">
              fix applied
            </text>
          </>
        )}
        <path d={d} className="series" />
        {last && typeof last.v === "number" && (
          <>
            <circle cx={x(last.ts)} cy={y(last.v)} r={4} className="dot" />
            <text x={W - P.r + 6} y={y(last.v) + 4} className="val">
              {fmt(last.v)}
            </text>
          </>
        )}
        <text x={P.l} y={H - 6} className="lbl">
          {clock(pts[0].ts)}
        </text>
        <text x={W - P.r} y={H - 6} textAnchor="end" className="lbl">
          {clock(pts[pts.length - 1].ts)}
        </text>
      </svg>
      {rec != null && inc.state === "recovered" && (
        <p className="live-recovered">
          <span aria-hidden="true">✓ </span>Recovered in {mmss(rec)} after the fix
        </p>
      )}
      {inc.state === "not_recovered" && <p className="live-notrec">✗ {inc.recovery?.note}</p>}
    </figure>
  );
}

/** The live incident sheet in the main pane. */
export function LiveSheet({ id, data, refresh }: { id: string; data: LiveData; refresh: () => void }) {
  const inc = data.incidents.find((i) => i.id === id);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [limits, setLimits] = useState<{ command: string; refused: boolean; output: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const skew = useRef(0);

  useEffect(() => {
    if (data.server_time) skew.current = Date.parse(data.server_time) - Date.now();
  }, [data.server_time]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() + skew.current), 1000);
    return () => clearInterval(t);
  }, []);
  const invId = inc?.investigation_id;
  useEffect(() => {
    if (!invId) return; // the sheet is keyed by incident, so a new incident starts empty
    call<{ verdict: Verdict | null }>(`/api/live/incidents/${id}`)
      .then((r) => setVerdict(r.verdict))
      .catch(() => {});
  }, [id, invId]);

  if (!inc) return <p className="empty">This incident is no longer in the list.</p>;
  const approver = data.me?.role === "approver";
  const act = async (what: "approve" | "block" | "undo" | "close") => {
    setBusy(what);
    setErr(null);
    try {
      await call(`/api/live/incidents/${id}`, { do: what });
      refresh();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const a = inc.action;
  const evidence = verdict?.evidence ?? [];
  const cited = new Set(verdict?.claims.flatMap((c) => c.evidence_ids) ?? []);
  const shown = evidence.filter((e) => cited.has(e.id) || verdict?.hypotheses.some((h) => h.tests.some((t) => t.evidence_ids.includes(e.id)))).slice(0, 8);

  return (
    <div className="case live-case" id="live-sheet">
      <header className="case-head">
        <div className="case-title">
          <span className="t-label">
            Incident {inc.id} · <b>Live</b> · from the shop&rsquo;s own alerts
          </span>
          <h1 className="t-display">{inc.title || "Alert"}</h1>
          <p className="muted measure">
            {inc.alerts.map((x, i) => (
              <span key={`${x.name}-${x.service}`}>
                {i ? "; " : ""}
                <span className="mono">{x.name}</span> on <span className="mono">{x.service}</span>
                {x.count > 1 ? ` (${x.count} times)` : ""}
                {x.status === "resolved" ? ", now resolved" : ""}
              </span>
            ))}
            . Nobody clicked anything: Kaval started by itself.
          </p>
        </div>
      </header>

      <StateStrip inc={inc} now={now} />

      {inc.state === "awaiting_approval" && a && approver && (
        <div className="live-sticky">
          <span className="t-small">
            Fix ready: <b>{a.title}</b>
          </span>
          <button className="btn btn-primary btn-xl" onClick={() => act("approve")} disabled={busy !== null} aria-busy={busy === "approve"}>
            {busy === "approve" ? "Applying…" : "Approve and apply"}
          </button>
          <a href="#live-fix" className="t-small">
            See the exact command first
          </a>
        </div>
      )}

      {inc.verdict && (
        <section className="live-block" aria-labelledby="live-verdict">
          <h2 id="live-verdict" className="t-label">
            Verdict
          </h2>
          {inc.verdict.top ? (
            <p className="live-verdict">
              Kaval names <b className="mono">{inc.verdict.top.service}</b> ({inc.verdict.top.cause_type.replace("_", " ")}), {Math.round(inc.verdict.confidence * 100)}% confidence,{" "}
              {inc.verdict.mode === "gemini" ? "checked by Gemini" : "rules only (Gemini unavailable; confidence capped)"}. {inc.verdict.evidence_count} evidence items, {(inc.verdict.elapsed_ms / 1000).toFixed(1)} s.
            </p>
          ) : (
            <p className="live-verdict">Kaval could not name one service with evidence.</p>
          )}
          {verdict && (
            <ul className="live-hyps">
              {verdict.hypotheses.map((h) => (
                <li key={h.id} className={h.status === "ruled_out" ? "out" : "holds"}>
                  <span className={`state ${h.status === "ruled_out" ? "out" : "survives"}`}>{h.status === "ruled_out" ? "Ruled out" : "Holds"}</span>{" "}
                  <span className={h.status === "ruled_out" ? "strike-text" : ""}>
                    <span className="mono">{h.service}</span>: {h.cause}
                  </span>
                  {h.ruled_out_reason && <span className="muted t-small"> {h.ruled_out_reason}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {inc.state !== "open" && inc.state !== "investigating" && (
        <section className="live-block live-fix" aria-labelledby="live-fix">
          <h2 id="live-fix" className="t-label">
            Fix
          </h2>
          {!a ? (
            <p>
              <b>No fix proposed.</b> {inc.verdict?.top ? `Nothing recorded changed on ${inc.verdict.top.service} before it broke, so there is nothing safe to undo.` : ""} Handed over to a person.
            </p>
          ) : (
            <>
              <p>
                <b>{a.title}</b>
              </p>
              <pre className="live-cmd mono">{a.apply_command}</pre>
              <pre className="diff mono">{a.diff}</pre>
              <p className="t-small muted">
                Kaval runs a trial on the cluster first and refuses if {a.target?.deployment ?? "the service"} changed after this proposal. Kaval&rsquo;s own account cannot delete anything.
              </p>
              {inc.state === "awaiting_approval" &&
                (approver ? (
                  <div className="live-approve">
                    <button className="btn btn-primary btn-xl" onClick={() => act("approve")} disabled={busy !== null} aria-busy={busy === "approve"}>
                      {busy === "approve" ? "Applying…" : "Approve and apply"}
                    </button>
                    <button className="btn" onClick={() => act("block")} disabled={busy !== null}>
                      Block
                    </button>
                  </div>
                ) : (
                  <p className="live-note">Only approvers can apply a fix. You are signed in as {data.me?.name}, view only.</p>
                ))}
              {inc.approval && (
                <p className="t-small">
                  Approved by <b>{inc.approval.by}</b> at {clock(inc.approval.at)}.
                </p>
              )}
              {inc.apply?.dry_run && <p className="t-small muted mono">Trial run: {inc.apply.dry_run}</p>}
              {inc.apply?.error && (
                <p className="live-note bad" role="alert">
                  The cluster refused: {inc.apply.error}
                </p>
              )}
              {inc.state === "not_recovered" && inc.undo && !inc.undo.at && approver && (
                <button className="btn btn-lg" onClick={() => act("undo")} disabled={busy !== null}>
                  Undo Kaval&rsquo;s fix
                </button>
              )}
            </>
          )}
          {err && (
            <p className="live-note bad" role="alert">
              {err}
            </p>
          )}
        </section>
      )}

      <ErrorChart inc={inc} />

      {shown.length > 0 && (
        <section className="live-block" aria-labelledby="live-ev">
          <h2 id="live-ev" className="t-label">
            Evidence, with links to check it in the shop&rsquo;s own tools
          </h2>
          <ul className="live-ev">
            {shown.map((e) => {
              const link = evidenceLink(e, data.shop_url);
              return (
                <li key={e.id}>
                  <span className="tag">{e.id}</span> <span>{e.text}</span>{" "}
                  {link && (
                    <a href={link.href} target="_blank" rel="noreferrer">
                      {link.label}
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="live-block" aria-labelledby="live-log">
        <h2 id="live-log" className="t-label">
          What happened
        </h2>
        <ol className="live-log">
          {inc.log.map((l, i) => (
            <li key={i}>
              <span className="mono muted">{clock(l.ts)}</span> {l.text}
            </li>
          ))}
        </ol>
        <div className="live-foot">
          <button
            className="btn"
            onClick={async () => {
              setLimits(await call<{ command: string; refused: boolean; output: string }>("/api/live/limits", {}).catch((x) => ({ command: "", refused: false, output: (x as Error).message })));
            }}
          >
            Ask the cluster to let Kaval delete payment
          </button>
          {approver && !CLOSED.includes(inc.state) && (
            <button className="btn btn-quiet" onClick={() => act("close")} disabled={busy !== null}>
              Close incident
            </button>
          )}
        </div>
        {limits && (
          <p className={`live-note ${limits.refused ? "good" : "bad"}`} role="status">
            <b>{limits.refused ? "Refused by the cluster." : "Not refused."}</b> <span className="mono t-small">{limits.output}</span>
          </p>
        )}
      </section>
    </div>
  );
}
