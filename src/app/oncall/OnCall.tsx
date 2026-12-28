"use client";

// The on-call screen: the customer's site on the left, Kaval on the right.
// Kaval polls once a second. Detection, investigation and the proposed fix happen
// without a click; applying the fix always waits for a signed-in approver.

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ExternalLink, Bell, BellOff, CircleCheck, CircleAlert, LoaderCircle, RotateCcw, ShieldCheck, Plug, GitCommitHorizontal, X } from "lucide-react";
import { Mark } from "@/components/Brand";
import { SuspectRow, Stat } from "@/components/Workspace";
import EvidencePanel from "@/components/EvidencePanel";
import type { Verdict } from "@/lib/types";
import type { Incident } from "@/lib/atlas/oncall";
import type { Release, BlockedRelease } from "@/lib/atlas/atlas";

type Shown = Omit<Incident, "rules" | "gemini"> & { verdict?: Verdict; rules_ms?: number; gemini_ms?: number };
interface Tick {
  me: { name: string; role: string };
  store: string;
  atlas: { remote: boolean; error: string | null };
  release: Release | null;
  releases: Release[];
  blocked: BlockedRelease[];
  checks: { ts: string; checkout: number; issuance: number; gateway: number }[];
  healthy_run: number;
  service: { id: string; name: string; last_event_at?: string };
  incident: Shown | null;
}

const BASELINE = 30;
const ist = (ts?: string) =>
  ts ? new Date(ts).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true }) : "";
const dur = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
};
const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

// ---------- alarm: three loud two-tone pulses, generated (no audio file to load)

function useAlarm() {
  const ctx = useRef<AudioContext | null>(null);
  const [on, setOn] = useState(false);
  const enable = async () => {
    ctx.current ??= new AudioContext();
    await ctx.current.resume();
    setOn(true);
    if ("Notification" in window && Notification.permission === "default") Notification.requestPermission().catch(() => {});
  };
  const ring = useCallback(() => {
    const c = ctx.current;
    if (!c || c.state !== "running") return;
    const t0 = c.currentTime + 0.05;
    for (let p = 0; p < 3; p++) {
      for (const [i, f] of [880, 1320].entries()) {
        const o = c.createOscillator();
        const g = c.createGain();
        o.type = "square";
        o.frequency.value = f;
        const s = t0 + p * 0.7 + i * 0.18;
        g.gain.setValueAtTime(0, s);
        g.gain.linearRampToValueAtTime(0.9, s + 0.01);
        g.gain.setValueAtTime(0.9, s + 0.14);
        g.gain.linearRampToValueAtTime(0, s + 0.17);
        o.connect(g).connect(c.destination);
        o.start(s);
        o.stop(s + 0.2);
      }
    }
  }, []);
  return { on, enable, off: () => setOn(false), ring };
}

async function act(body: Record<string, string>) {
  const r = await fetch("/api/oncall/act", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.ok === false) throw new Error(j.error ?? j.reason ?? `Kaval returned ${r.status}`);
  return j;
}

export default function OnCall({ me, atlasUrl }: { me: { name: string; role: string }; atlasUrl: string }) {
  // Two separate apps (Vercel): Atlas opens in its own tab. One app (laptop): side by side.
  const split = !/^https?:\/\//.test(atlasUrl);
  const [tick, setTick] = useState<Tick | null>(null);
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [evidence, setEvidence] = useState<string | null>(null);
  const [panel, setPanel] = useState(false);
  const [showCase, setShowCase] = useState(false);
  const [connect, setConnect] = useState(false);
  const [atlasKey, setAtlasKey] = useState(0);
  const alarm = useAlarm();
  const seen = useRef<string | null>(null);
  const ringRef = useRef(alarm.ring);
  useEffect(() => {
    ringRef.current = alarm.ring;
  }, [alarm.ring]);
  const first = useRef(true);

  // Every database read counts against the free plan, so check every 3 s when all is
  // quiet, every second otherwise.
  const lastPoll = useRef(0);
  const active = useRef(false);
  const poll = useCallback(async () => {
    if (!active.current && Date.now() - lastPoll.current < 2900) return;
    lastPoll.current = Date.now();
    try {
      const r = await fetch("/api/oncall/tick", { cache: "no-store" });
      if (r.status === 401) {
        window.location.replace("/login?next=/oncall");
        return;
      }
      const t = (await r.json()) as Tick;
      // Fast while learning normal (30 checks) and while an incident is open.
      active.current = Boolean(t.incident && t.incident.status !== "resolved") || t.healthy_run < 30;
      setTick(t);
      setOffline(false);
      const id = t.incident && t.incident.status !== "resolved" ? t.incident.id : null;
      if (id && seen.current !== id) {
        seen.current = id;
        if (!first.current) {
          ringRef.current();
          setToast(`${t.incident!.id} · ${t.incident!.title}`);
          if ("Notification" in window && Notification.permission === "granted") new Notification(`Kaval · ${t.incident!.id}`, { body: t.incident!.title });
        }
      }
      first.current = false;
    } catch {
      setOffline(true);
    }
  }, []);
  useEffect(() => {
    const first = setTimeout(poll, 0);
    // Browsers slow timers in a background tab to once a minute after a while. The
    // presenter sits on the Atlas tab, so the once-a-second beat comes from a small
    // worker, whose timers keep running.
    let worker: Worker | null = null;
    let t: ReturnType<typeof setInterval> | null = null;
    try {
      const src = URL.createObjectURL(new Blob(["setInterval(()=>postMessage(0),1000)"], { type: "text/javascript" }));
      worker = new Worker(src);
      worker.onmessage = () => void poll();
      URL.revokeObjectURL(src);
    } catch {
      t = setInterval(poll, 1000);
    }
    return () => {
      clearTimeout(first);
      worker?.terminate();
      if (t) clearInterval(t);
    };
  }, [poll]);

  const startOver = async () => {
    await run("reset", { action: "reset" });
    seen.current = null;
    setShowCase(false);
    setToast(null);
    setAtlasKey((k) => k + 1);
  };
  const run = async (name: string, body: Record<string, string>) => {
    if (busy) return;
    setBusy(name);
    setErr("");
    try {
      await act(body);
      await poll();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(null);
  };

  const inc = tick?.incident ?? null;
  const v = inc?.verdict;
  const approver = me.role === "approver";
  const healthy = tick?.checks[0] ? tick.checks[0].checkout === 200 && tick.checks[0].issuance === 200 : true;
  const baselineReady = (tick?.healthy_run ?? 0) >= BASELINE;

  return (
    <div className="oc">
      <header className="oc-bar">
        <Link className="k-brand" href="/" aria-label="Kaval home">
          <Mark /> Kaval
        </Link>
        <span className="oc-crumb">On-call · {tick?.service.name ?? "Atlas Travel · checkout"}</span>
        <div className="oc-bar-end">
          {!split && (
            <a className="btn btn-quiet" href={atlasUrl} target="_blank" rel="noreferrer">
              <ExternalLink size={16} /> Open Atlas
            </a>
          )}
          {!split && (
            <a className="btn btn-quiet" href={atlasUrl.replace(/\/atlas$/, "/atlas/releases")} target="_blank" rel="noreferrer">
              <GitCommitHorizontal size={16} /> Atlas releases
            </a>
          )}
          <button className="btn btn-quiet" onClick={() => setConnect(true)}>
            <Plug size={16} /> Integration
          </button>
          <button className={`btn ${alarm.on ? "btn-quiet" : "btn-strong"}`} onClick={alarm.on ? alarm.off : alarm.enable} aria-pressed={alarm.on}>
            {alarm.on ? <Bell size={16} /> : <BellOff size={16} />} {alarm.on ? "Sound on" : "Turn on sound"}
          </button>
          {alarm.on && (
            <button className="btn btn-quiet" onClick={alarm.ring}>
              Test
            </button>
          )}
          {approver && inc && inc.status !== "resolved" && (
            <button className="btn btn-quiet" onClick={() => void startOver()} disabled={busy !== null}>
              <RotateCcw size={16} /> Start over
            </button>
          )}
          <span className="oc-me">
            {me.name} · {me.role}
          </span>
          <button
            className="btn btn-quiet"
            onClick={async () => {
              await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
              window.location.replace("/login?next=/oncall");
            }}
          >
            Sign out
          </button>
        </div>
      </header>

      <div className={split ? "oc-split" : "oc-solo"}>
        {split && (
        <section className="oc-site" aria-label="Customer site">
          <div className="oc-pane-label">
            <span>Customer view</span>
            <a href={atlasUrl} target="_blank" rel="noreferrer" className="mono">
              {atlasUrl.replace(/^https?:\/\//, "").replace(/\/atlas$/, "") || "atlas (same app)"}
            </a>
          </div>
          <iframe key={atlasKey} src={atlasUrl} title="Atlas Travel customer site" />
        </section>
        )}

        <main className="oc-kaval" aria-label="Kaval">
          {toast && inc?.status !== "resolved" && (
            <div className="oc-toast" role="alert">
              <CircleAlert size={18} />
              <span>
                <b>New incident</b> · {toast}
              </span>
              <button className="btn btn-quiet" aria-label="Dismiss" onClick={() => setToast(null)}>
                <X size={16} />
              </button>
            </div>
          )}
          {offline && (
            <div className="banner danger" role="status">
              <CircleAlert size={16} /> Can’t reach Kaval. Retrying every second.
            </div>
          )}
          {tick?.atlas.error && (
            <div className="banner danger" role="status">
              <CircleAlert size={16} /> Atlas didn’t answer: {tick.atlas.error}
            </div>
          )}
          {err && (
            <div className="banner danger" role="alert">
              <CircleAlert size={16} /> {err}
            </div>
          )}

          {!tick ? (
            <p className="muted">Connecting to Atlas…</p>
          ) : !inc ? (
            <Idle tick={tick} healthy={healthy} baselineReady={baselineReady} approver={approver} busy={busy} onShip={() => run("ship", { action: "ship_bad" })} remote={!split} releasesUrl={split ? null : atlasUrl.replace(/\/atlas$/, "/atlas/releases")} />
          ) : inc.status === "resolved" && !showCase ? (
            <Resolved
              inc={inc}
              tick={tick}
              busy={busy}
              approver={approver}
              onCase={() => setShowCase(true)}
              onPrevent={() => run("prevent", { action: "prevent", incident_id: inc.id })}
              onRetryBad={() => run("retry", { action: "retry_bad", incident_id: inc.id })}
              onReset={startOver}
            />
          ) : (
            <>
              <IncidentHead inc={inc} tick={tick} />
              {inc.status === "resolved" && (
                <button className="btn" onClick={() => setShowCase(false)}>
                  Back to the summary
                </button>
              )}
              {!v ? (
                <section className="oc-card oc-working" role="status">
                  <LoaderCircle className="spin" size={18} />
                  <div>
                    <b>Investigating</b>
                    <p className="muted t-small">Reading Atlas’s checks, purchase logs, traces and release history.</p>
                  </div>
                </section>
              ) : (
                <>
                  <section className="oc-card oc-verdict" aria-label="Kaval’s answer">
                    <div className="oc-verdict-top">
                      <span className="t-label">Most likely cause</span>
                      <span className="muted t-small">
                        {v.mode === "gemini" ? `Gemini ${v.model?.replace("gemini-", "") ?? ""} · ${((inc.gemini_ms ?? 0) / 1000).toFixed(1)} s` : `Rules · ${inc.rules_ms ?? 0} ms`}
                        {inc.gemini_state === "pending" && " · Gemini reviewing…"}
                      </span>
                    </div>
                    <p className="oc-cause">{v.top ? v.top.summary : "No surviving suspect. Handed to the on-call engineer."}</p>
                    <p className="muted t-small">
                      Confidence {Math.round(v.confidence * 100)}%{v.confidence_notes[0] ? ` · ${v.confidence_notes[0]}` : ""}
                    </p>
                    {inc.gemini_note && <p className="muted t-small">{inc.gemini_note}</p>}
                  </section>

                  <div className="case-cols oc-cols">
                    <div className="col-main">
                      <section className="section" aria-labelledby="board-h">
                        <div className="section-head">
                          <h2 id="board-h" className="t-title">
                            Suspects and the tests they faced
                          </h2>
                          <span className="muted t-small num">
                            {v.hypotheses.filter((h) => h.status === "surviving").length} survived · {v.hypotheses.filter((h) => h.status === "ruled_out").length} ruled out
                          </span>
                        </div>
                        <ol className="board">
                          {[...v.hypotheses.filter((h) => h.status === "surviving"), ...v.hypotheses.filter((h) => h.status === "ruled_out")].map((h) => (
                            <SuspectRow
                              key={h.id}
                              h={h}
                              selected={panel ? evidence : null}
                              onOpen={(id) => {
                                setEvidence(id);
                                setPanel(true);
                              }}
                            />
                          ))}
                        </ol>
                      </section>
                      <Customers inc={inc} />
                    </div>
                    <div className="col-side">
                      <FixGate
                        atlasUrl={atlasUrl}
                        inc={inc}
                        v={v}
                        busy={busy}
                        approver={approver}
                        onApprove={() => run("approve", { action: "approve", incident_id: inc.id })}
                        onBlock={() => run("block", { action: "block", incident_id: inc.id })}
                        onReopen={() => run("reopen", { action: "reopen", incident_id: inc.id })}
                      />
                      <section className="stats" aria-label="Investigation effort">
                        <Stat label="Alerts in" value={`${inc.alerts_in}`} sub="grouped into 1 incident" />
                        <Stat label="Evidence" value={`${v.stats.evidence_items} items`} sub={`of ${v.stats.raw_items.toLocaleString("en-US")} raw`} />
                        <Stat label="Time" value={`${(v.stats.elapsed_ms / 1000).toFixed(1)}s`} sub="alert to answer" />
                      </section>
                      <Timeline inc={inc} />
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </main>
      </div>

      <button className={`scrim${panel ? " open" : ""}`} aria-label="Close panel" tabIndex={-1} onClick={() => setPanel(false)} />
      <EvidencePanel
        evidence={v?.evidence ?? []}
        selected={evidence}
        onSelect={setEvidence}
        tab="evidence"
        onTab={() => {}}
        audit={null}
        auditError={null}
        auditStore={undefined}
        open={panel}
        onClose={() => setPanel(false)}
      />

      {connect && tick && <Integration onClose={() => setConnect(false)} tick={tick} approver={approver} />}
    </div>
  );
}

// ---------- pieces

function Checks({ checks }: { checks: Tick["checks"] }) {
  const list = [...checks].reverse();
  return (
    <div className="oc-checks" role="img" aria-label={`Last ${list.length} checks: ${list.filter((c) => c.checkout !== 200).length} failed`}>
      {list.map((c, i) => (
        <span key={i} className={c.checkout === 200 && c.issuance === 200 ? "ok" : "bad"} title={`${ist(c.ts)} · checkout ${c.checkout}`} />
      ))}
    </div>
  );
}

function Idle({ tick, healthy, baselineReady, approver, busy, onShip, remote, releasesUrl }: { tick: Tick; healthy: boolean; baselineReady: boolean; approver: boolean; busy: string | null; onShip: () => void; remote: boolean; releasesUrl: string | null }) {
  return (
    <>
      <section className="oc-card">
        <div className="oc-row">
          <h1 className="t-title">Atlas Travel · checkout</h1>
          <span className={`oc-state ${healthy ? "ok" : "bad"}`}>
            {healthy ? <CircleCheck size={16} /> : <CircleAlert size={16} />} {healthy ? "Healthy" : "Failing"}
          </span>
        </div>
        <Checks checks={tick.checks} />
        <div className="oc-row muted t-small">
          <span>One test-mode check per second · never issues a policy</span>
          <span>{baselineReady ? "Baseline ready" : `Learning normal: ${Math.min(tick.healthy_run, BASELINE)}/${BASELINE} checks`}</span>
        </div>
        <dl className="oc-facts">
          <div>
            <dt>Running release</dt>
            <dd className="mono">{tick.release?.id ?? "?"}</dd>
          </div>
          <div>
            <dt>Payment route</dt>
            <dd className="mono">{tick.release?.routes.checkout ?? "?"}</dd>
          </div>
          <div>
            <dt>Events</dt>
            <dd>{tick.service.last_event_at ? `last ${ist(tick.service.last_event_at)}` : "connected, none yet"}</dd>
          </div>
        </dl>
      </section>
      {remote ? (
      <section className="oc-card">
        <h2 className="t-title">Watching Atlas</h2>
        <p className="muted t-small">
          Kaval doesn&rsquo;t deploy anything. Atlas&rsquo;s team ships releases from their own page; Kaval notices when checkout starts failing.{" "}
          {releasesUrl && (
            <a href={releasesUrl} target="_blank" rel="noreferrer">
              Atlas releases page
            </a>
          )}
        </p>
      </section>
      ) : (
      <section className="oc-card">
        <h2 className="t-title">Deploy to Atlas</h2>
        <p className="muted t-small">
          Release {tick.release ? `r${tick.release.n + 1}` : "next"}: payments v2 migration and a new help link label. It contains a bug. Have the customer reach <b>Review &amp; pay</b> first.
        </p>
        <button className="btn btn-strong btn-lg" onClick={onShip} disabled={!approver || !baselineReady || busy !== null} aria-busy={busy === "ship"}>
          <GitCommitHorizontal size={18} /> {busy === "ship" ? "Shipping…" : "Ship release"}
        </button>
        {!approver && <p className="muted t-small">Viewers can watch but not deploy.</p>}
      </section>
      )}
    </>
  );
}

const STEPS: { key: string; label: string }[] = [
  { key: "alert", label: "Alerted" },
  { key: "diag", label: "Diagnosed" },
  { key: "ok", label: "Approved" },
  { key: "fix", label: "Fixed in Atlas" },
  { key: "ver", label: "Customer verified" },
];
function reached(inc: Shown, key: string) {
  switch (key) {
    case "alert":
      return true;
    case "diag":
      return Boolean(inc.verdict);
    case "ok":
      return inc.approval?.decision === "approve";
    case "fix":
      return Boolean(inc.fix);
    case "ver":
      return inc.status === "resolved";
  }
  return false;
}

function IncidentHead({ inc, tick }: { inc: Shown; tick: Tick }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const end = inc.resolved_at ? Date.parse(inc.resolved_at) : now;
  return (
    <section className="oc-card oc-head">
      <div className="oc-row">
        <span className="oc-sev">P1 · Critical</span>
        <span className="mono muted">{inc.id}</span>
        <span className="muted t-small">
          opened {ist(inc.opened_at)} IST · {dur(end - Date.parse(inc.opened_at))}
        </span>
      </div>
      <h1 className="oc-title">{inc.title}</h1>
      <ol className="oc-steps">
        {STEPS.map((s) => {
          const done = reached(inc, s.key);
          return (
            <li key={s.key} className={done ? "done" : ""}>
              {done ? <CircleCheck size={16} aria-hidden /> : <span className="oc-dot" aria-hidden />}
              <span>{s.label}</span>
              <span className="sr-only">{done ? "done" : "not yet"}</span>
            </li>
          );
        })}
      </ol>
      <Checks checks={tick.checks} />
    </section>
  );
}

function FixGate({ inc, v, busy, approver, onApprove, onBlock, onReopen, atlasUrl }: { inc: Shown; v: Verdict; busy: string | null; approver: boolean; atlasUrl?: string; onApprove: () => void; onBlock: () => void; onReopen: () => void }) {
  const a = v.action;
  return (
    <section className="gate" aria-labelledby="gate-h">
      <div className="section-head">
        <h2 id="gate-h" className="t-title">
          {inc.fix ? "Fix applied in Atlas" : "Proposed fix"}
        </h2>
        <span className="muted t-small">
          {inc.fix ? `by ${inc.approval?.by}` : inc.status === "blocked" ? "Blocked" : a ? "Needs your approval" : "None proposed"}
        </span>
      </div>
      {!a ? (
        <p className="muted t-small measure">No safe, pre-approved step for this cause. {inc.fix_error ?? "Handed to the on-call engineer."}</p>
      ) : inc.fix ? (
        <>
          <p className="t-small">
            <b>{inc.fix.file}</b> · release {inc.fix.before} → {inc.fix.after}
          </p>
          <pre className="cmd diff" aria-label="What changed">
            {inc.fix.diff.split("\n").map((l, i) => (
              <span key={i} className={l.startsWith("-") ? "del" : "add"}>
                {l}
              </span>
            ))}
          </pre>
          <p className="muted t-small">Before switching, Atlas tested the old route: {inc.fix.probe}.</p>
          {inc.status !== "resolved" && (
            <div className="oc-wait" role="status">
              <ShieldCheck size={16} aria-hidden />
              <span>
                <b>Fix is live. Next: on Atlas, click Retry payment</b>
                {inc.failed_requests[0] ? <> for <b className="mono">{inc.failed_requests[0].id}</b></> : null}. Kaval marks it fixed only when that same purchase succeeds.{" "}
                {atlasUrl && /^https?:/.test(atlasUrl) && (
                  <a href={atlasUrl} target="_blank" rel="noreferrer">
                    Open Atlas
                  </a>
                )}
              </span>
            </div>
          )}
        </>
      ) : (
        <>
          <p className="t-small">
            <b>{a.title}.</b> Risk {a.risk}, reversible. Atlas tests the old route before switching, and refuses if its release changed since.
          </p>
          <pre className="cmd">{a.command}</pre>
          <span className="t-label">What changes · atlas/config/routes.json</span>
          <pre className="cmd diff" aria-label="Change preview">
            {a.diff.split("\n").map((l, i) => (
              <span key={i} className={l.startsWith("-") ? "del" : "add"}>
                {l}
              </span>
            ))}
          </pre>
          {inc.status === "blocked" ? (
            <div className="row">
              <p className="t-small">
                <b>Blocked by {inc.approval?.by}.</b> Nothing changed, so checkout is still failing.
              </p>
              <button className="btn" onClick={onReopen} disabled={!approver || busy !== null}>
                Reopen decision
              </button>
            </div>
          ) : (
            <div className="row">
              <button className="btn btn-strong btn-lg" onClick={onApprove} disabled={!approver || busy !== null} aria-busy={busy === "approve"}>
                {busy === "approve" ? "Applying…" : "Approve and apply"}
              </button>
              <button className="btn" onClick={onBlock} disabled={!approver || busy !== null} aria-busy={busy === "block"}>
                Block
              </button>
            </div>
          )}
          {!approver && <p className="muted t-small">Only approvers can apply a fix.</p>}
        </>
      )}
    </section>
  );
}

function Customers({ inc }: { inc: Shown }) {
  if (!inc.failed_requests.length) return null;
  return (
    <section className="section" aria-labelledby="cust-h">
      <div className="section-head">
        <h2 id="cust-h" className="t-title">
          Customers affected
        </h2>
        <span className="muted t-small">{inc.failed_requests.length} failed purchase{inc.failed_requests.length > 1 ? "s" : ""}</span>
      </div>
      <ul className="oc-reqs">
        {inc.failed_requests.map((r) => (
          <li key={r.id}>
            <span className="mono">{r.id}</span>
            <span className="muted">quote {r.quote_id}</span>
            <span>{inr(r.premium)}</span>
            <span className="muted t-small">{ist(r.ts)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Timeline({ inc }: { inc: Shown }) {
  return (
    <section className="section" aria-labelledby="tl-h">
      <div className="section-head">
        <h2 id="tl-h" className="t-title">
          Timeline
        </h2>
        <span className="muted t-small">IST</span>
      </div>
      <ol className="oc-timeline">
        {[...inc.timeline].reverse().map((e, i) => (
          <li key={i} className={e.kind}>
            <span className="mono muted">{ist(e.ts)}</span>
            <span>
              <b>{e.actor}</b> {e.text}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Resolved({ inc, tick, busy, approver, onCase, onPrevent, onRetryBad, onReset }: { inc: Shown; tick: Tick; busy: string | null; approver: boolean; onCase: () => void; onPrevent: () => void; onRetryBad: () => void; onReset: () => void }) {
  const total = Date.parse(inc.resolved_at!) - Date.parse(inc.opened_at);
  const approvedIn = inc.approval ? Date.parse(inc.approval.at) - Date.parse(inc.opened_at) : 0;
  const atRisk = [...new Map(inc.failed_requests.map((r) => [r.quote_id, r.premium])).values()].reduce((a, b) => a + b, 0);
  return (
    <>
      <section className="oc-card oc-resolved">
        <span className="oc-state ok">
          <ShieldCheck size={16} /> Resolved
        </span>
        <h1 className="oc-big">Resolved in {dur(total)}</h1>
        <p className="muted">
          {inc.id} · {inc.title}
        </p>
        <dl className="oc-facts">
          <div>
            <dt>Alert to approval</dt>
            <dd>{dur(approvedIn)}</dd>
          </div>
          <div>
            <dt>Approved by</dt>
            <dd>{inc.approval?.by}</dd>
          </div>
          <div>
            <dt>Customer verified</dt>
            <dd className="mono">{inc.verified?.policy || "yes"}</dd>
          </div>
          <div>
            <dt>Recovered premium</dt>
            <dd>{atRisk ? inr(atRisk) : "none at risk"}</dd>
          </div>
        </dl>
        {inc.fix && (
          <>
            <span className="t-label">What Kaval changed · {inc.fix.file}</span>
            <pre className="cmd diff">
              {inc.fix.diff.split("\n").map((l, i) => (
                <span key={i} className={l.startsWith("-") ? "del" : "add"}>
                  {l}
                </span>
              ))}
            </pre>
          </>
        )}
        <div className="row">
          <button className="btn" onClick={onCase}>
            Show the investigation
          </button>
          <button className="btn btn-quiet" onClick={onReset} disabled={!approver || busy !== null} aria-busy={busy === "reset"}>
            <RotateCcw size={16} /> New run
          </button>
        </div>
      </section>

      <section className="oc-card">
        <h2 className="t-title">Stop it happening again</h2>
        {!inc.prevent ? (
          <>
            <p className="muted t-small">
              Add a release check to Atlas: before any release goes live, call each payment route in test mode and refuse the release if one fails.
            </p>
            <pre className="cmd diff">
              <span className="add">{"+ for (const step of [\"checkout\", \"issuance\"]) {"}</span>
              <span className="add">{"+   const res = await gateway(release.routes[step]); // test mode"}</span>
              <span className="add">{"+   if (res.status !== 200) refuse(`${step} route returned ${res.status}`);"}</span>
              <span className="add">{"+ }"}</span>
            </pre>
            <button className="btn btn-strong" onClick={onPrevent} disabled={!approver || busy !== null} aria-busy={busy === "prevent"}>
              Approve release check
            </button>
          </>
        ) : !inc.retry_bad ? (
          <>
            <p className="t-small">
              <CircleCheck size={15} /> Release check is on in Atlas ({inc.prevent.release}), approved by {inc.prevent.by}.
            </p>
            <button className="btn btn-strong" onClick={onRetryBad} disabled={!approver || busy !== null} aria-busy={busy === "retry"}>
              Try the bad release again
            </button>
          </>
        ) : (
          <div className={`banner ${inc.retry_bad.blocked ? "" : "danger"}`} role="status">
            {inc.retry_bad.blocked ? <ShieldCheck size={16} /> : <CircleAlert size={16} />}
            <span>
              <b>{inc.retry_bad.blocked ? "Release blocked." : "Release shipped."}</b> {inc.retry_bad.reason} Atlas is still on {tick.release?.id}.
            </span>
          </div>
        )}
      </section>
      <Timeline inc={inc} />
    </>
  );
}

function Integration({ onClose, tick, approver }: { onClose: () => void; tick: Tick; approver: boolean }) {
  const [key, setKey] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/oncall/services")
      .then((r) => r.json())
      .then((j) => setKey(j.services?.[0]?.integration_key ?? null))
      .catch(() => {});
  }, []);
  const events = typeof window !== "undefined" ? `${window.location.origin}/api/events/v2/enqueue` : "/api/events/v2/enqueue";
  return (
    <div className="oc-modal" role="dialog" aria-modal="true" aria-labelledby="int-h">
      <div className="oc-card">
        <div className="oc-row">
          <h2 id="int-h" className="t-title">
            Integration · {tick.service.name}
          </h2>
          <button className="btn btn-quiet" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <p className="muted t-small">Atlas reports to Kaval the same way apps report to PagerDuty: Events API v2 with an integration key.</p>
        <dl className="oc-facts oc-facts-1">
          <div>
            <dt>Events URL</dt>
            <dd className="mono">{events}</dd>
          </div>
          <div>
            <dt>Integration key</dt>
            <dd className="mono">{key ? (approver ? `${key.slice(0, 6)}…${key.slice(-4)}` : key) : "…"}</dd>
          </div>
          <div>
            <dt>Last event</dt>
            <dd>{tick.service.last_event_at ? `${ist(tick.service.last_event_at)} IST` : "none yet"}</dd>
          </div>
          <div>
            <dt>Kaval’s permission on Atlas</dt>
            <dd>Restore a verified payment route, and turn on a release check. Nothing else.</dd>
          </div>
        </dl>
        <pre className="cmd">{`POST ${events}
{ "routing_key": "<integration key>",
  "event_action": "trigger",
  "dedup_key": "atlas-checkout",
  "payload": { "summary": "Checkout failing…",
    "source": "atlas-checkout", "severity": "critical",
    "custom_details": { "request_id": "REQ-…" } } }`}</pre>
      </div>
    </div>
  );
}
