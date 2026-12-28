"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AuditEntry, Verdict, Hypothesis } from "@/lib/types";
import EvidencePanel from "./EvidencePanel";
import { LiveSheet, useLive } from "./LiveView";
import dynamic from "next/dynamic";
import Link from "next/link";
import { History, SlidersHorizontal, ScanSearch, Activity, Bell, Boxes, Clock3, ShieldCheck, LoaderCircle } from "lucide-react";
import IncidentInbox, { useIncidentInbox } from "./IncidentInbox";
import Brand from "./Brand";
import Account from "./Account";
import ShareReplay from "./ShareReplay";
import { readReplayPosition, type ReplayPosition } from "@/lib/replay-link";
import type { Lanes as LanesData } from "@/lib/lanes";
import { IconFail, IconPass, IconUnknown, IconWarn } from "./Icons";

const ServiceMap = dynamic(() => import("./ServiceMap"), {loading: () => <div className="skeleton map-skeleton" role="status" aria-label="Loading service map"/>});

export interface ScenarioSummary {
  id: string;
  title: string;
  dataset?: "recorded" | "synthetic";
  window_start: string;
  alerts: number;
  services_alerting: number;
  first_alert: { ts: string; name: string; service: string; severity: string } | null;
  missing: { source: string; service?: string; reason: string }[];
  provenance: string;
  lanes?: LanesData;
}
interface Health {
  recovery_lab?: boolean;
  gemini_configured: boolean;
  model: string;
  apply_mode: "live" | "simulated";
  live_source?: { configured: boolean };
  audit_store?: "database" | "temporary";
}
export interface CaseState {
  verdict?: Verdict & { matched_reason?: string };
  error?: string;
  diagnosis?: { decision: "confirm" | "correct" | "reject"; service?: string };
  action?: { decision: "approve" | "block"; token?: string; result?: string; error?: string };
  truth?: { service: string; cause_type: string; cause: string };
  judge?: { guess: string; seconds: number };
}

const CAUSE_LABEL: Record<string, string> = {
  crash: "crash",
  latency: "latency",
  bad_config: "bad config",
  bad_deploy: "bad deploy",
  resource_exhaustion: "resource exhaustion",
  other: "other",
};

// Serverless hosts keep no shared memory between requests, so the browser keeps its
// own copy of every audit entry the server returns and merges it with the server log.
const AUDIT_KEY = "kaval.audit.v1";
function readLocalAudit(): AuditEntry[] {
  try {
    return JSON.parse(localStorage.getItem(AUDIT_KEY) ?? "[]") as AuditEntry[];
  } catch {
    return [];
  }
}
function mergeAudit(...lists: AuditEntry[][]): AuditEntry[] {
  const seen = new Map<string, AuditEntry>();
  for (const e of lists.flat()) seen.set(`${e.ts}|${e.investigation_id}|${e.detail}`, e);
  return [...seen.values()].sort((a, b) => b.ts.localeCompare(a.ts)).slice(0, 200);
}

async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ error: `Server returned ${r.status}.` }));
  if (!r.ok) throw new Error(j.error ?? `Server returned ${r.status}.`);
  return j as T;
}

export default function Workspace() {
  const [scenarios, setScenarios] = useState<ScenarioSummary[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState(false);
  const [startAt, setStartAt] = useState<ReplayPosition | null>(null);
  const replayPositionRef = useRef<ReplayPosition | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [cases, setCases] = useState<Record<string, CaseState>>({});
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [simulate429, setSimulate429] = useState(false);
  const [dropTraces, setDropTraces] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const alertText = selectedId ? drafts[selectedId] ?? "" : "";
  const [matchAlertText, setMatchAlertText] = useState("");
  const [matchError, setMatchError] = useState<string | null>(null);
  const [evidenceId, setEvidenceId] = useState<string | null>(null);
  const [tab, setTab] = useState<"evidence" | "audit">("evidence");
  const [panelOpen, setPanelOpen] = useState(false);
  const [audit, setAudit] = useState<AuditEntry[] | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [judgeMode, setJudgeMode] = useState(false);
  const live = useLive();
  const inbox = useIncidentInbox();
  const { setMobileOpen } = inbox;
  const sheet = useRef<HTMLElement>(null);
  const demoMenu = useRef<HTMLDetailsElement>(null);
  const [liveId, setLiveId] = useState<string | null>(null);
  const autoPicked = useRef<string | null>(null);
  // A new live incident opens by itself: nobody has to click anything.
  const newestOpen = live.data?.incidents.find((i) => !["recovered", "failed", "closed"].includes(i.state))?.id ?? null;
  useEffect(() => {
    if (newestOpen && autoPicked.current !== newestOpen) {
      autoPicked.current = newestOpen;
      setLiveId(newestOpen);
      setPanelOpen(false);
      setMobileOpen(false);
    }
  }, [newestOpen, setMobileOpen]);
  const pickLive = (id: string) => {
    setLiveId(id);
    setPanelOpen(false);
    if (window.matchMedia("(max-width: 799px)").matches) requestAnimationFrame(() => document.getElementById("live-sheet")?.scrollIntoView({ block: "start" }));
  };
  const liveShown = liveId && live.data?.live && live.data.me ? liveId : null;
  const judgeT0 = useRef<Record<string, number>>({});
  const judgeGuess = useRef<Record<string, string>>({});
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    fetch("/api/scenarios")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Server returned ${r.status}`))))
      .then((list: ScenarioSummary[]) => {
        setScenarios(list);
        const query = new URLSearchParams(window.location.search);
        setStartAt(readReplayPosition(query));
        const id = query.get("incident");
        setSelectedId(cur => cur ?? list.find(s => s.id === id)?.id ?? list[0]?.id ?? null);
      })
      .catch((e) => setListError(e.message));
    fetch("/api/health")
      .then((r) => r.json())
      .then(setHealth)
      .catch(() => setHealthError(true));
  }, []);

  const loadAudit = useCallback(() => {
    setAuditError(null);
    const local = readLocalAudit();
    fetch("/api/audit")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Server returned ${r.status}`))))
      .then((j) => setAudit(mergeAudit(j.audit ?? [], local)))
      .catch((e) => (local.length ? setAudit(mergeAudit(local)) : setAuditError(e.message)));
  }, []);

  /** Keeps an audit entry the server just wrote, and shows it straight away. */
  const record = useCallback((entry: AuditEntry | undefined) => {
    if (!entry?.ts) return;
    const next = mergeAudit([entry], readLocalAudit());
    try {
      localStorage.setItem(AUDIT_KEY, JSON.stringify(next));
    } catch {
      /* storage full or blocked: still shown for this visit */
    }
    setAudit((cur) => mergeAudit([entry], cur ?? []));
  }, []);

  const showTab = (t: "evidence" | "audit") => {
    setTab(t);
    if (t === "audit") loadAudit();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPanelOpen(false);
        if (demoMenu.current) demoMenu.current.open = false;
        setMobileOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    const outside = (e: PointerEvent) => {
      if (demoMenu.current && !demoMenu.current.contains(e.target as Node)) demoMenu.current.open = false;
    };
    window.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", outside);
    };
  }, [setMobileOpen]);

  const scenario = scenarios?.find((s) => s.id === selectedId) ?? null;
  const cs: CaseState = (selectedId && cases[selectedId]) || {};
  useEffect(() => {
    sheet.current?.scrollTo(0,0);
    if (selectedId && !liveShown) {
      const url = new URL(window.location.href);
      if (url.searchParams.get("incident") !== selectedId) {
        for (const param of ["sample","service","view"]) url.searchParams.delete(param);
        url.searchParams.set("incident",selectedId);
      }
      window.history.replaceState(null,"",url);
    }
  },[selectedId,liveShown]);

  useEffect(() => {
    if (judgeMode && selectedId && !judgeT0.current[selectedId]) judgeT0.current[selectedId] = Date.now();
  }, [judgeMode, selectedId]);
  const v = cs.verdict;
  const patch = (id: string, p: Partial<CaseState>) => setCases((c) => ({ ...c, [id]: { ...c[id], ...p } }));

  const run = async () => {
    if (!scenario) return;
    const id = scenario.id;
    setLoadingId(id);
    setElapsed(0);
    const t0 = Date.now();
    timer.current = setInterval(() => setElapsed(Math.floor((Date.now() - t0) / 1000)), 250);
    setCases((c) => ({ ...c, [id]: c[id]?.judge ? { judge: c[id].judge } : {} }));
    setEvidenceId(null);
    try {
      const verdict = await post<Verdict>("/api/investigate", {
        scenario_id: id,
        simulate: simulate429 ? "429" : undefined,
        drop: dropTraces ? ["trace"] : [],
        alert_text: alertText.trim() || undefined,
      });
      patch(id, { verdict, error: undefined });
      if (cases[id]?.judge || judgeGuess.current[id]) {
        fetch(`/api/scenarios/${id}`)
          .then((r) => r.json())
          .then((t) => patch(id, { truth: t.truth }))
          .catch(() => {});
      }
      const firstCited = verdict.claims.find((c) => c.verified)?.evidence_ids[0] ?? verdict.evidence[0]?.id ?? null;
      setEvidenceId(firstCited);
      setTab("evidence");
      // Wide screens have room to dock the evidence beside the verdict.
      if (typeof window !== "undefined" && window.matchMedia("(min-width: 1600px)").matches) setPanelOpen(!!firstCited);
    } catch (e) {
      patch(id, { error: (e as Error).message });
    } finally {
      if (timer.current) clearInterval(timer.current);
      setLoadingId(null);
    }
  };

  const runFromAlert = async () => {
    const raw = matchAlertText.trim();
    if (!raw) return;
    setMatchError(null);
    setLoadingId("alert-match");
    setElapsed(0);
    const t0 = Date.now();
    timer.current = setInterval(() => setElapsed(Math.floor((Date.now() - t0) / 1000)), 250);
    setEvidenceId(null);
    try {
      const verdict = await post<Verdict & { matched_reason?: string }>("/api/investigate", {
        alert_text: raw,
        simulate: simulate429 ? "429" : undefined,
        drop: dropTraces ? ["trace"] : [],
      });
      const targetId = verdict.scenario_id ?? selectedId ?? scenarios?.[0]?.id;
      if (targetId) {
        setLiveId(null);
        setSelectedId(targetId);
        setMobileOpen(false);
        patch(targetId, { verdict, error: undefined });
      }
      const firstCited = verdict.claims.find((c) => c.verified)?.evidence_ids[0] ?? verdict.evidence[0]?.id ?? null;
      setEvidenceId(firstCited);
      setTab("evidence");
      if (typeof window !== "undefined" && window.matchMedia("(min-width: 1600px)").matches) setPanelOpen(!!firstCited);
    } catch (e) {
      setMatchError((e as Error).message);
    } finally {
      if (timer.current) clearInterval(timer.current);
      setLoadingId(null);
    }
  };

  const openEvidence = (id: string) => {
    setEvidenceId(id);
    setTab("evidence");
    setPanelOpen(true);
  };

  const decide = async (decision: "confirm" | "correct" | "reject", service?: string, note?: string) => {
    if (!v || !selectedId) return;
    setBusy(`d-${decision}`);
    try {
      const entry = await post<AuditEntry>("/api/decision", { investigation_id: v.investigation_id, scenario_id: selectedId, decision, corrected_service: service, note, top: v.top?.service });
      record(entry);
      patch(selectedId, { diagnosis: { decision, service } });
      const t = await fetch(`/api/scenarios/${selectedId}`).then((r) => r.json());
      patch(selectedId, { diagnosis: { decision, service }, truth: t.truth });
      if (tab === "audit") loadAudit();
    } catch (e) {
      patch(selectedId, { error: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const gate = async (decision: "approve" | "block") => {
    if (!v?.action || !selectedId) return;
    setBusy(`a-${decision}`);
    try {
      const r = await post<{ token?: string; entry?: AuditEntry }>("/api/action", { investigation_id: v.investigation_id, action: v.action, decision });
      record(r.entry);
      patch(selectedId, { action: { decision, token: r.token } });
      if (tab === "audit") loadAudit();
    } catch (e) {
      patch(selectedId, { action: { decision, error: (e as Error).message } });
    } finally {
      setBusy(null);
    }
  };

  const apply = async () => {
    if (!v?.action || !selectedId || !cs.action?.token) return;
    setBusy("apply");
    try {
      const r = await post<{ output: string; simulated: boolean; entry?: AuditEntry }>("/api/action/apply", { investigation_id: v.investigation_id, action: v.action, token: cs.action.token });
      record(r.entry);
      patch(selectedId, { action: { ...cs.action, result: r.output } });
    } catch (e) {
      patch(selectedId, { action: { ...cs.action, error: (e as Error).message } });
    } finally {
      setBusy(null);
    }
  };

  const loading = loadingId === selectedId && loadingId !== null;
  const surviving = v?.hypotheses.filter((h) => h.status === "surviving") ?? [];
  const ruledOut = v?.hypotheses.filter((h) => h.status === "ruled_out") ?? [];

  const switchesOn = (simulate429 ? 1 : 0) + (dropTraces ? 1 : 0) + (judgeMode ? 1 : 0);
  const pickGuess = (service: string) => {
    if (!selectedId) return;
    const t0 = judgeT0.current[selectedId] ?? Date.now();
    judgeGuess.current[selectedId] = service;
    patch(selectedId, { judge: { guess: service, seconds: Math.max(1, Math.round((Date.now() - t0) / 1000)) } });
  };
  const aiText = health === null ? (healthError ? "AI status unknown" : "Checking AI") : health.gemini_configured ? `Gemini ${health.model}` : "Rule-based mode";

  return (
    <div className="app">
      <header className="topbar">
        <Brand />
        {inbox.desktopToggle}
        <p className="status-line">
          {health && !health.gemini_configured && <IconWarn />}
          <span className="hide-sm">{live.data?.live ? "Live cluster · " : "Replay · "}</span>
          {health?.gemini_configured && <span className="live-dot" aria-hidden="true" />}
          <span>{aiText}</span>
          <span className="hide-sm"> · Changes {live.data?.live || health?.apply_mode === "live" ? "need approval" : "simulated"}</span>
        </p>
        <details className="menu" ref={demoMenu}>
          <summary className="btn btn-quiet"><SlidersHorizontal size={16}/>Demo{switchesOn ? ` (${switchesOn})` : ""}</summary>
          <div className="menu-pop">
            <p className="t-label">Audience</p>
            <label className="switch">
              <input type="checkbox" checked={judgeMode} onChange={(e) => setJudgeMode(e.target.checked)} />
              <span>
                Judge mode
                <small>You pick the broken service first, then race Kaval.</small>
              </span>
            </label>
            <p className="t-label">Failure switches</p>
            <label className="switch">
              <input type="checkbox" checked={simulate429} onChange={(e) => setSimulate429(e.target.checked)} />
              <span>
                Simulate Gemini 429
                <small>Shows retries, then the rule-based fallback.</small>
              </span>
            </label>
            <label className="switch">
              <input type="checkbox" checked={dropTraces} onChange={(e) => setDropTraces(e.target.checked)} />
              <span>
                Drop traces
                <small>Shows how missing data lowers confidence.</small>
              </span>
            </label>
          </div>
        </details>
        <button
          className="btn btn-quiet"
          onClick={() => {
            setMobileOpen(false);
            showTab("audit");
            setPanelOpen(true);
          }}
        >
          <History size={16} />
          <span className="hide-sm" aria-hidden="true">
            Audit log
          </span>
          <span className="sr-only">Audit log</span>
        </button>
        {health?.recovery_lab && <Link href="/recovery" className="btn">Recovery lab</Link>}
        {live.data?.me ? (
          <Account person={live.data.me} />
        ) : (
          <Link className="btn k-login" href="/login">
            Sign in
          </Link>
        )}
      </header>

      <div className={`frame${panelOpen ? " with-panel" : ""}`} data-collapsed={inbox.collapsed}>
        <IncidentInbox
          inbox={inbox}
          scenarios={scenarios}
          listError={listError}
          live={live.data}
          liveShown={liveShown}
          selectedId={selectedId}
          cases={cases}
          onLive={pickLive}
          onReplay={(id) => {
            setLiveId(null);
            setSelectedId(id);
            setPanelOpen(false);
            if (window.innerWidth < 800) window.scrollTo(0, 0);
          }}
        >
          <div className="field" style={{ marginTop: 8 }}>
            <label htmlFor="match-alert-input" className="sr-only">
              Paste Alertmanager JSON or alert text
            </label>
            <textarea
              id="match-alert-input"
              rows={3}
              maxLength={1200}
              value={matchAlertText}
              onChange={(e) => setMatchAlertText(e.target.value)}
              placeholder="Paste Alertmanager JSON or alert text (e.g. [FIRING] HighErrorRate checkoutservice)"
            />
            {matchError && (
              <p className="t-small" role="alert">
                {matchError}
              </p>
            )}
            <button
              className="btn btn-primary"
              onClick={runFromAlert}
              disabled={!matchAlertText.trim() || loadingId !== null}
            >
              {loadingId === "alert-match" ? `Matching… ${elapsed}s` : "Match & investigate"}
            </button>
          </div>
        </IncidentInbox>

        {/* ---- the incident sheet */}
        <main className="pane pane-main" ref={sheet} inert={inbox.mobileOpen}>
          {liveShown && live.data ? (
            <LiveSheet key={liveShown} id={liveShown} data={live.data} refresh={live.refresh} />
          ) : !scenario ? (
            scenarios || listError ? (
              <p className="empty">Select an incident to get started.</p>
            ) : (
              <div className="case-loading" role="status" aria-label="Loading workspace">
                <div className="skeleton" />
                <div className="skeleton" />
                <div className="skeleton map-skeleton" />
              </div>
            )
          ) : (
            <div className="case">
              <header className="case-head">
                <div className="case-title">
                  <div className="case-meta">
                    <span className="case-id mono">{scenario.id}</span>
                    <span>{scenario.dataset === "recorded" ? "Recorded" : "Synthetic"} replay</span>
                    <span>·</span>
                    <time dateTime={scenario.window_start}>{scenario.window_start.slice(0, 10)}</time>
                    <ShareReplay key={scenario.id} id={scenario.id} positionRef={replayPositionRef} />
                  </div>
                  <h1 className="t-display">{scenario.title}</h1>
                  <div className="case-counts">
                    <span>
                      <Bell />
                      {scenario.alerts} {scenario.alerts === 1 ? "alert" : "alerts"}
                    </span>
                    <span>
                      <Boxes />
                      {scenario.services_alerting} {scenario.services_alerting === 1 ? "service" : "services"}
                      <span className="count-label">alerting</span>
                    </span>
                    {scenario.first_alert && (
                      <span>
                        <Clock3 />
                        {scenario.first_alert.ts.slice(11, 19)} UTC
                      </span>
                    )}
                  </div>
                </div>
                <div className="case-actions">
                  <button className={`btn btn-lg${v ? "" : " btn-primary"}`} onClick={run} disabled={loadingId !== null}>
                    {loading ? <LoaderCircle size={18} className="case-spinner" /> : <ScanSearch size={18} />}{" "}
                    {loading ? `Investigating… ${elapsed}s` : v ? "Run again" : `Investigate ${scenario.id}`}
                  </button>
                  <span className="muted t-small">
                    <ShieldCheck size={14} /> Read-only<span className="count-label">investigation</span>
                  </span>
                </div>
              </header>

              {judgeMode && !v && !loading && scenario.lanes && (
                <JudgePick
                  services={[...scenario.lanes.lanes.map((l) => l.service), ...scenario.lanes.quiet]}
                  picked={cs.judge?.guess}
                  onPick={pickGuess}
                  scenarioId={scenario.id}
                />
              )}

              <div className="case-page">
                {scenario.first_alert && (
                  <span className="page-signal">
                    <Activity size={16} />
                    <span>First alert</span>
                    <span>
                      <span className="mono">{scenario.first_alert.name}</span> on{" "}
                      <span className="mono">{scenario.first_alert.service}</span>
                    </span>
                  </span>
                )}
                {scenario.missing.length > 0 && (
                  <span className="case-missing">Missing {scenario.missing.map((m) => m.source).join(", ")}</span>
                )}
                {!v && !loading && (
                  <details className="paste" key={scenario.id}>
                    <summary>{alertText.trim() ? "Edit alert text" : "Add alert text"}</summary>
                    <div className="field">
                      <label htmlFor="alert-text" className="sr-only">
                        Alert text
                      </label>
                      <textarea
                        id="alert-text"
                        rows={3}
                        maxLength={400}
                        value={alertText}
                        onChange={(e) => {
                          const text = e.target.value;
                          setDrafts((prev) => ({ ...prev, [scenario.id]: text }));
                        }}
                        placeholder="e.g. [FIRING] HighErrorRate frontend 5xx > 5% for 2m"
                      />
                      <span className="muted t-small">Gemini reads it as the page that started this. Secrets are removed first.</span>
                    </div>
                  </details>
                )}
              </div>

              {cs.error && !loading && (
                <div className="banner danger" role="alert">
                  <IconWarn />
                  <span>Investigation didn&rsquo;t finish: {cs.error} Try again, or turn off the demo switches.</span>
                </div>
              )}

              {loading && (
                <section className="working" aria-live="polite" aria-busy="true">
                  <span className="t-label">Investigating, {elapsed}s</span>
                  <p className="t-small measure">
                    Kaval is tracing the first signal, testing possible causes and checking the evidence.
                    {simulate429 ? " Simulated rate limits add about 7 seconds." : " This usually takes 5 to 20 seconds."}
                  </p>
                </section>
              )}

              {v && !loading && (
                <>
                  {cs.judge && (
                    <JudgeResult
                      judge={cs.judge}
                      kaval={v.top?.service ?? null}
                      kavalSeconds={v.stats.elapsed_ms / 1000}
                      truth={cs.truth?.service}
                    />
                  )}
                  {v.matched_reason && (
                    <div className="banner ok" role="status">
                      <IconPass />
                      <span>
                        <b>Alert matched:</b> {v.matched_reason}.
                      </span>
                    </div>
                  )}
                  {v.mode === "fallback" && (
                    <div className="banner" role="status">
                      <IconWarn />
                      <span>
                        <b>Rule-based ranking.</b>{" "}
                        {v.fallback_reason?.includes("GEMINI_API_KEY")
                          ? "Gemini isn’t configured on this server. Kaval used telemetry rules to rank the possible causes."
                          : v.fallback_reason}
                        {v.stats.retries ? ` Retried ${v.stats.retries} times with backoff.` : ""}
                      </span>
                    </div>
                  )}
                  {!!v.missing.length && (
                    <div className="banner" role="status">
                      <IconWarn />
                      <span>
                        <b>Missing data:</b> {v.missing.map((m) => `${m.source}${m.service ? ` for ${m.service}` : ""} (${m.reason})`).join("; ")}. Tests that needed it are marked
                        inconclusive.
                      </span>
                    </div>
                  )}

                  {/* focal point */}
                  <section className="verdict enter" aria-labelledby="verdict-h">
                    <div className="verdict-top">
                      <div className="verdict-cause">
                        <span id="verdict-h" className="t-label">
                          {v.top ? "Likely cause · Unconfirmed" : "No cause survived testing"}
                        </span>
                        {v.top ? (
                          <>
                            <span className="svc">{v.top.service}</span>
                            <span className="verdict-kind">{CAUSE_LABEL[v.top.cause_type]}</span>
                            {v.mode !== "fallback" && <span className="measure">{v.top.summary}</span>}
                          </>
                        ) : (
                          <span className="measure">Every hypothesis failed a test. Check the suspects and evidence below; the cause may be outside the services Kaval watches.</span>
                        )}
                      </div>
                      <div className="gauge" aria-label={`Confidence ${Math.round(v.confidence * 100)} percent`}>
                        <span className="t-label">Confidence</span>
                        <span className="pct">{Math.round(v.confidence * 100)}%</span>
                        <span className="bar">
                          <span style={{ transform: `scaleX(${v.confidence})` }} />
                        </span>
                      </div>
                    </div>

                    <h3 className="t-label">Supporting evidence</h3>
                    <ul className="claims" aria-label="Claims and their evidence">
                      {v.claims.map((c, i) => (
                        <li key={i} className={`claim${c.verified ? "" : " unverified"}`}>
                          <div>
                            <p>{c.text}</p>
                            {!c.verified && (
                              <span className="flag">
                                <b>Unverified.</b> {c.problem}
                              </span>
                            )}
                          </div>
                          <span className="tags">
                            {c.evidence_ids.map((id) => {
                              const exists = v.evidence.some((e) => e.id === id);
                              return exists ? (
                                <button key={id} className="tag" aria-pressed={evidenceId === id && panelOpen} onClick={() => openEvidence(id)} aria-label={`Open evidence ${id}`}>
                                  {id}
                                </button>
                              ) : (
                                <span key={id} className="tag missing" title="This ID is not in the ledger">
                                  {id}?
                                </span>
                              );
                            })}
                          </span>
                        </li>
                      ))}
                    </ul>

                    {!!(v.uncertainty.length || v.confidence_notes.length || v.similar?.length) && (
                      <div className="verdict-notes">
                        {!!(v.uncertainty.length || v.confidence_notes.length) && (
                          <div className="uncertain">
                            <h3 className="t-label">Still uncertain</h3>
                            <ul>
                              {v.uncertainty.map((u, i) => (
                                <li key={`u${i}`}>{u}</li>
                              ))}
                              {v.confidence_notes.map((u, i) => (
                                <li key={`n${i}`}>{u}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {!!v.similar?.length && (
                          <div className="uncertain">
                            <h3 className="t-label">Seen before</h3>
                            <ul>
                              {v.similar.map((p) => (
                                <li key={p.investigation_id}>
                                  <span className="mono">{p.service}</span> in {p.scenario_id ?? "a past incident"} on {p.at.slice(0, 10)}
                                  {p.times && p.times > 1 ? ` (${p.times} times)` : ""}, {p.decision === "not reviewed" ? "not reviewed" : `${p.decision}ed by an engineer`}
                                  {p.note ? `: ${p.note}` : "."}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}
                  </section>
                </>
              )}

              {!(judgeMode && !v) && (
                <ServiceMap
                  key={scenario.id}
                  id={scenario.id}
                  lanes={scenario.lanes}
                  verdict={v}
                  onEvidence={openEvidence}
                  startAt={startAt}
                  positionRef={replayPositionRef}
                />
              )}

              {!v && !loading && (
                <details className="how-wrap">
                  <summary>What does Investigate do?</summary>
                  <ol className="how">
                    <li>
                      <b>Ranks who broke first.</b> A service that failed after its dependency is a victim, not the cause.
                    </li>
                    <li>
                      <b>Asks Gemini for causes</b>, each with a test that could prove it wrong.
                    </li>
                    <li>
                      <b>Runs the tests</b> with read-only tools and strikes out suspects that fail.
                    </li>
                    <li>
                      <b>Checks every claim</b> against the evidence it cites before you see it.
                    </li>
                  </ol>
                </details>
              )}

              {v && !loading && (
                <div className="case-cols">
                  <div className="col-main">
                    <section className="section" aria-labelledby="board-h">
                      <div className="section-head">
                        <h2 id="board-h" className="t-title">
                          Suspects and the tests they faced
                        </h2>
                        <span className="muted t-small num">
                          {surviving.length} survived · {ruledOut.length} ruled out
                        </span>
                      </div>
                      <ol className="board">
                        {[...surviving, ...ruledOut].map((h) => (
                          <SuspectRow key={h.id} h={h} onOpen={openEvidence} selected={panelOpen ? evidenceId : null} />
                        ))}
                      </ol>
                    </section>

                    {v.mode === "gemini" && (
                      <section className="section" aria-labelledby="agent-h">
                        <div className="section-head">
                          <h2 id="agent-h" className="t-title">
                            Extra tests Gemini chose
                          </h2>
                          <span className="muted t-small num">{v.agent_steps.length} read-only tool calls</span>
                        </div>
                        {!v.agent_steps.length ? (
                          <p className="muted t-small measure">None needed: the first round of tests already separated the suspects.</p>
                        ) : (
                          <ol className="board">
                            {v.agent_steps.map((st, i) => (
                              <li key={i} className="test agent-step">
                                <span className="num muted">{i + 1}</span>
                                <span>
                                  <span className="fn">
                                    {st.tool}({Object.values(st.args).join(", ")})
                                  </span>
                                  {st.finding}
                                </span>
                                <span className="tags">
                                  {st.evidence_ids.slice(0, 2).map((id) => (
                                    <button key={id} className="tag" aria-pressed={evidenceId === id && panelOpen} onClick={() => openEvidence(id)} aria-label={`Open evidence ${id}`}>
                                      {id}
                                    </button>
                                  ))}
                                </span>
                              </li>
                            ))}
                          </ol>
                        )}
                      </section>
                    )}
                  </div>

                  <div className="col-side">
                    <section className="gate" aria-labelledby="gate-h">
                      <div className="section-head">
                        <h2 id="gate-h" className="t-title">
                          Proposed fix
                        </h2>
                        <span className="muted t-small">
                          {!v.action
                            ? "None proposed"
                            : cs.action?.error
                              ? "Not approved"
                              : cs.action?.decision === "block"
                                ? "Blocked by you"
                                : cs.action?.result
                                  ? "Approved · simulated run done"
                                  : cs.action?.decision === "approve"
                                    ? "Approved by you"
                                    : "Needs your approval"}
                        </span>
                      </div>
                      {!v.action ? (
                        <p className="muted t-small measure">No safe runbook step for this cause. Kaval only proposes reversible steps on its allowlist.</p>
                      ) : (
                        <>
                          <p className="t-small">
                            <b>{v.action.title}.</b> Risk {v.action.risk}, reversible. Runs as a server-side dry run first.
                          </p>
                          <pre className="cmd">{v.action.command}</pre>
                          <span className="t-label">What changes</span>
                          <pre className="cmd diff" aria-label="Change preview">
                            {v.action.diff.split("\n").map((l, i) => (
                              <span key={i} className={l.startsWith("-") ? "del" : "add"}>
                                {l}
                              </span>
                            ))}
                          </pre>
                          {!cs.action ? (
                            <div className="row">
                              <button className="btn btn-strong" onClick={() => gate("approve")} disabled={busy !== null} aria-busy={busy === "a-approve"}>
                                {busy === "a-approve" ? "Approving…" : "Approve"}
                              </button>
                              <button className="btn" onClick={() => gate("block")} disabled={busy !== null} aria-busy={busy === "a-block"}>
                                {busy === "a-block" ? "Blocking…" : "Block"}
                              </button>
                            </div>
                          ) : (
                            <div className="result" role="status">
                              {cs.action.error ? (
                                <div className="banner danger">
                                  <IconWarn />
                                  <span>{cs.action.error}</span>
                                </div>
                              ) : cs.action.decision === "block" ? (
                                <p>
                                  <b>Blocked.</b> Nothing will run. Recorded in the audit log.
                                </p>
                              ) : (
                                <div style={{ display: "grid", gap: 12 }}>
                                  <p>
                                    <b>Approved</b> and recorded in the audit log.
                                  </p>
                                  {!cs.action.result ? (
                                    <div className="row">
                                      <button className="btn" onClick={apply} disabled={busy !== null} aria-busy={busy === "apply"}>
                                        {busy === "apply" ? "Running…" : health?.apply_mode === "live" ? "Apply now" : "Run (simulated)"}
                                      </button>
                                    </div>
                                  ) : (
                                    <pre className="cmd">{cs.action.result}</pre>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </section>

                    <DecisionBar v={v} cs={cs} busy={busy} onDecide={decide} />

                    <PostmortemBox
                      key={`pm-${v.investigation_id}`}
                      v={v}
                      scenarioTitle={scenario.title}
                      diagnosis={cs.diagnosis}
                      audit={audit}
                      onLogged={(entry) => {
                        record(entry);
                      }}
                    />

                    <SlackPreviewBox key={`sl-${v.investigation_id}`} v={v} />

                    <section className="stats" aria-label="Investigation cost and effort">
                      <Stat label="Alerts in" value={`${v.stats.alerts_in}`} sub={`grouped into ${v.stats.incidents_out} incident`} />
                      <Stat
                        label="Gemini read"
                        value={`${v.stats.evidence_items} items`}
                        sub={`of ${v.stats.raw_items.toLocaleString("en-US")} raw`}
                      />
                      <Stat
                        label="Citations valid"
                        value={v.claims.length ? `${Math.round(v.stats.citation_validity * 100)}%` : "n/a"}
                        sub={`${v.claims.length} claims`}
                      />
                      <Stat
                        label="Tokens"
                        value={(v.stats.prompt_tokens + v.stats.output_tokens).toLocaleString("en-US")}
                        sub={`${v.stats.gemini_calls} calls, ${v.stats.retries} retries`}
                      />
                      <Stat label="Est. cost" value={`$${v.stats.est_cost_usd.toFixed(4)}`} sub={v.model ?? "no AI"} />
                      <Stat label="Time" value={`${(v.stats.elapsed_ms / 1000).toFixed(1)}s`} sub="alert to verdict" />
                    </section>
                    {v.mode === "gemini" && (
                      <p className="muted t-small">Gemini answers can vary between runs; the eval reports the spread.</p>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </main>

        <button className={`scrim${panelOpen ? " open" : ""}`} aria-label="Close panel" tabIndex={-1} onClick={() => setPanelOpen(false)} />
        <EvidencePanel
          evidence={v?.evidence ?? []}
          selected={evidenceId}
          onSelect={setEvidenceId}
          tab={tab}
          onTab={showTab}
          audit={audit}
          auditError={auditError}
          auditStore={health?.audit_store}
          open={panelOpen}
          onClose={() => setPanelOpen(false)}
        />
      </div>
    </div>
  );
}


export function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div className="t-label">{label}</div>
      <div className="v truncate">{value}</div>
      <div className="muted truncate" style={{ fontSize: 12, lineHeight: "16px" }} title={sub}>
        {sub}
      </div>
    </div>
  );
}

export function SuspectRow({ h, onOpen, selected }: { h: Hypothesis; onOpen: (id: string) => void; selected: string | null }) {
  const out = h.status === "ruled_out";
  return (
    <li className={`suspect${out ? " out" : ""}`}>
      <span className="hid">{h.id}</span>
      <div style={{ minWidth: 0 }}>
        <span className="name">
          {h.service}
          {out && <span className="strike" aria-hidden="true" />}
        </span>
        <p className="cause">
          <span className="cause-text">
            <b>{CAUSE_LABEL[h.cause_type]}</b> · {h.cause}
          </span>
          {typeof h.score === "number" && <span className="num muted"> · test score {h.score.toFixed(2)}</span>}
        </p>
        <ul className="tests">
          {h.tests.map((t, i) => (
            <li key={i} className="test">
              <span className={`tico ${t.inconclusive ? "unk" : t.passed ? "ok" : "bad"}`}>{t.inconclusive ? <IconUnknown /> : t.passed ? <IconPass /> : <IconFail />}</span>
              <span>
                <span className="sr-only">{t.inconclusive ? "Inconclusive: " : t.passed ? "Survived: " : "Failed: "}</span>
                <span className="fn">
                  {t.tool}({Object.values(t.args).join(", ")})
                </span>
                {t.finding}
              </span>
              <span className="tags">
                {t.evidence_ids.slice(0, 2).map((id) => (
                  <button key={id} className="tag" aria-pressed={selected === id} onClick={() => onOpen(id)} aria-label={`Open evidence ${id}`}>
                    {id}
                  </button>
                ))}
              </span>
            </li>
          ))}
        </ul>
      </div>
      <span className={`state ${out ? "out" : "survives"}`}>
        {out ? "Ruled out" : "Survives"}
      </span>
    </li>
  );
}

function DecisionBar({ v, cs, busy, onDecide }: { v: Verdict; cs: CaseState; busy: string | null; onDecide: (d: "confirm" | "correct" | "reject", s?: string, note?: string) => void }) {
  const [correcting, setCorrecting] = useState(false);
  const [svc, setSvc] = useState("");
  const [note, setNote] = useState("");
  const options = useMemo(() => (v.services ?? []).filter((s) => s !== v.top?.service), [v.services, v.top?.service]);

  if (cs.diagnosis) {
    const d = cs.diagnosis;
    const yours = d.decision === "correct" ? d.service : d.decision === "confirm" ? v.top?.service : null;
    return (
      <section className="decide" aria-labelledby="dec-h">
        <h2 id="dec-h" className="t-title">
          Your diagnosis
        </h2>
        <p className="t-small">
          {d.decision === "confirm" && (
            <>
              You <b>confirmed</b> {v.top?.service}.
            </>
          )}
          {d.decision === "correct" && (
            <>
              You <b>corrected</b> the cause to {d.service}. Saved to history for similar incidents.
            </>
          )}
          {d.decision === "reject" && (
            <>
              You <b>rejected</b> the diagnosis.
            </>
          )}
        </p>
        {cs.truth && (
          <div className="reveal">
            <span className="t-label">Known cause (replay only)</span>
            <p>
              <span className="mono">{cs.truth.service}</span>: {cs.truth.cause}.{" "}
              {v.top?.service === cs.truth.service ? <b>Kaval&rsquo;s top cause matches.</b> : <b>Kaval&rsquo;s top cause does not match.</b>}
              {yours ? (yours === cs.truth.service ? " Your answer matches." : " Your answer does not match.") : ""}
            </p>
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="decide" aria-labelledby="dec-h">
      <h2 id="dec-h" className="t-title">
        Your diagnosis
      </h2>
      <p className="muted t-small measure">Kaval&rsquo;s answer is a hypothesis until you decide. Your decision goes to the audit log.</p>
      {!correcting ? (
        <div className="row">
          <button className="btn" onClick={() => onDecide("confirm")} disabled={busy !== null || !v.top} aria-busy={busy === "d-confirm"}>
            Confirm {v.top?.service ?? ""}
          </button>
          <button className="btn" onClick={() => setCorrecting(true)} disabled={busy !== null}>
            Correct…
          </button>
          <button className="btn" onClick={() => onDecide("reject")} disabled={busy !== null} aria-busy={busy === "d-reject"}>
            Reject
          </button>
        </div>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          <label className="t-small" style={{ display: "grid", gap: 4, maxWidth: 320 }}>
            Service you believe is at fault
            <select value={svc} onChange={(e) => setSvc(e.target.value)}>
              <option value="">Choose a service</option>
              {options.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="t-small" style={{ display: "grid", gap: 4 }}>
            Why (optional)
            <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          </label>
          <div className="row">
            <button className="btn btn-strong" disabled={!svc || busy !== null} onClick={() => onDecide("correct", svc, note)} aria-busy={busy === "d-correct"}>
              Save correction
            </button>
            <button className="btn btn-quiet" onClick={() => setCorrecting(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function PostmortemBox({
  v,
  scenarioTitle,
  diagnosis,
  audit,
  onLogged,
}: {
  v: Verdict;
  scenarioTitle: string;
  diagnosis?: { decision: "confirm" | "correct" | "reject"; service?: string };
  audit: AuditEntry[] | null;
  onLogged: (entry?: AuditEntry) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [initialDraft, setInitialDraft] = useState<string>("");
  const [edits, setEdits] = useState(0);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const generate = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const r = await post<{ draft: string }>("/api/postmortem", {
        investigation_id: v.investigation_id,
        verdict: v,
        audit: (audit ?? readLocalAudit()).filter((a) => a.investigation_id === v.investigation_id),
        scenario_title: scenarioTitle,
        diagnosis,
      });
      setDraft(r.draft);
      setInitialDraft(r.draft);
      setEdits(0);
    } catch (e) {
      setStatus((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const copyDraft = async () => {
    if (!draft) return;
    try {
      await navigator.clipboard.writeText(draft);
      setStatus("Copied Markdown draft.");
    } catch {
      setStatus("Copy unavailable in this browser.");
    }
  };

  const logReview = async () => {
    setBusy(true);
    try {
      const r = await post<{ entry?: AuditEntry }>("/api/postmortem", {
        investigation_id: v.investigation_id,
        scenario_id: v.scenario_id,
        save_audit: true,
        edits_count: edits,
      });
      setStatus(`Logged postmortem review (${edits} edit${edits === 1 ? "" : "s"}).`);
      onLogged(r.entry);
    } catch (e) {
      setStatus((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const linesChanged =
    draft !== null && draft !== initialDraft
      ? Math.abs(draft.split("\n").length - initialDraft.split("\n").length) + (edits > 0 ? 1 : 0)
      : 0;

  return (
    <details className="paste" style={{ marginTop: 0 }}>
      <summary>Cited postmortem draft</summary>
      <div className="field" style={{ marginTop: 8 }}>
        {draft === null ? (
          <div className="row">
            <button className="btn" onClick={generate} disabled={busy}>
              {busy ? "Drafting…" : "Draft postmortem"}
            </button>
            <span className="muted t-small measure">Drafts Markdown from verified claims and the audit log.</span>
          </div>
        ) : (
          <>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <span className="t-label">Draft — requires human review</span>
              <span className="num muted t-small">
                {edits} reviewer edit{edits === 1 ? "" : "s"}
                {linesChanged > 0 ? " (modified)" : ""}
              </span>
            </div>
            <label htmlFor={`pm-${v.investigation_id}`} className="sr-only">
              Postmortem draft markdown
            </label>
            <textarea
              id={`pm-${v.investigation_id}`}
              rows={10}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                setEdits((n) => n + 1);
              }}
            />
            <div className="row">
              <button className="btn" onClick={copyDraft}>
                Copy draft
              </button>
              <button className="btn" onClick={logReview} disabled={busy}>
                Log review
              </button>
              <button className="btn btn-quiet" onClick={generate} disabled={busy}>
                Refresh
              </button>
            </div>
          </>
        )}
        {status && <p className="muted t-small">{status}</p>}
      </div>
    </details>
  );
}

function SlackPreviewBox({ v }: { v: Verdict }) {
  const [card, setCard] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const preview = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await post<{ card: unknown; posted: boolean }>("/api/slack", {
        investigation_id: v.investigation_id,
        verdict: v,
      });
      setCard(JSON.stringify(r.card, null, 2));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="paste" style={{ marginTop: 0 }}>
      <summary>Slack approval card preview</summary>
      <div className="field" style={{ marginTop: 8 }}>
        <div className="row">
          <button className="btn" onClick={preview} disabled={busy}>
            {busy ? "Building…" : card ? "Refresh card" : "Preview Slack card"}
          </button>
          <span className="muted t-small measure">Formats Approve/Block buttons backed by the same policy and HMAC token.</span>
        </div>
        {err && <p className="t-small">{err}</p>}
        {card && <pre className="cmd">{card}</pre>}
      </div>
    </details>
  );
}

function JudgePick({ services, picked, onPick, scenarioId }: { services: string[]; picked?: string; onPick: (s: string) => void; scenarioId: string }) {
  return (
    <section className="judge" aria-labelledby="judge-h">
      <div className="section-head">
        <h2 id="judge-h" className="t-title">
          Your call first
        </h2>
        <span className="muted t-small">Judge mode · the chart stays hidden until Kaval answers</span>
      </div>
      <p className="muted t-small measure">
        Read the page above and pick the service you think broke first. Then press Investigate {scenarioId} and see who was right.
      </p>
      <div className="judge-picks" role="radiogroup" aria-label="Your guess">
        {services.map((s) => (
          <button key={s} className="btn judge-pick" role="radio" aria-checked={picked === s} onClick={() => onPick(s)}>
            {s}
          </button>
        ))}
      </div>
      {picked && (
        <p className="t-small" role="status">
          Locked in: <b className="mono">{picked}</b>. Now press Investigate.
        </p>
      )}
    </section>
  );
}

function JudgeResult({ judge, kaval, kavalSeconds, truth }: { judge: { guess: string; seconds: number }; kaval: string | null; kavalSeconds: number; truth?: string }) {
  const row = (who: string, pick: string | null, secs: string) => {
    const right = truth ? pick === truth : null;
    return (
      <tr>
        <th scope="row">{who}</th>
        <td className="mono">{pick ?? "no answer"}</td>
        <td className="num">{secs}</td>
        <td>
          {right === null ? (
            <span className="muted">checking…</span>
          ) : right ? (
            <span className="judge-ok">
              <IconPass /> Right
            </span>
          ) : (
            <span className="judge-bad">
              <IconFail /> Wrong
            </span>
          )}
        </td>
      </tr>
    );
  };
  return (
    <section className="judge enter" aria-labelledby="judge-r">
      <div className="section-head">
        <h2 id="judge-r" className="t-title">
          You vs Kaval
        </h2>
        {truth && (
          <span className="muted t-small">
            Known cause (replay only): <span className="mono">{truth}</span>
          </span>
        )}
      </div>
      <table className="judge-table">
        <thead>
          <tr>
            <th scope="col">Who</th>
            <th scope="col">Picked</th>
            <th scope="col">Time</th>
            <th scope="col">Result</th>
          </tr>
        </thead>
        <tbody>
          {row("You", judge.guess, `${judge.seconds} s`)}
          {row("Kaval", kaval, kavalSeconds < 0.1 ? "under 0.1 s" : `${kavalSeconds.toFixed(1)} s`)}
        </tbody>
      </table>
      <p className="muted t-small measure">Kaval also shows its proof below. Every claim links to the evidence it rests on.</p>
    </section>
  );
}
