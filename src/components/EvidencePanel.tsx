"use client";

import { useState } from "react";
import type { AuditEntry, Evidence, LogLine, Span, K8sEvent, ChangeRecord } from "@/lib/types";
import { IconClose } from "./Icons";

const time = (ts: string) => ts.slice(11, 19);
const SOURCE_LABEL: Record<Evidence["source"], string> = {
  metric: "Metric window",
  log: "Log lines",
  trace: "Trace",
  event: "Kubernetes event",
  change: "Change record",
  alert: "Alerts",
};

interface MetricRaw {
  metric: string;
  onset: string;
  band: number;
  step_s: number;
  start: string;
  values: (number | null)[];
  onset_offset: number;
}

function fmt(metric: string, v: number) {
  if (metric === "error_rate") return `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`;
  if (metric === "p95_ms") return `${Math.round(v)} ms`;
  if (metric === "cpu") return `${v.toFixed(2)} cores`;
  if (metric === "mem_mb") return `${Math.round(v)} MiB`;
  return String(Math.round(v));
}

function MetricChart({ raw }: { raw: MetricRaw }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 360;
  const H = 140;
  const P = { l: 4, r: 4, t: 16, b: 20 };
  const vals = raw.values;
  const nums = vals.filter((v): v is number => typeof v === "number");
  const max = Math.max(raw.band === Infinity ? 0 : raw.band, ...nums, 1e-9) * 1.1;
  const x = (i: number) => P.l + (i / Math.max(1, vals.length - 1)) * (W - P.l - P.r);
  const y = (v: number) => P.t + (1 - v / max) * (H - P.t - P.b);
  let d = "";
  vals.forEach((v, i) => {
    if (typeof v !== "number") return;
    const prev = vals[i - 1];
    d += `${typeof prev === "number" ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
  });
  const t0 = Date.parse(raw.start);
  const tsAt = (i: number) => new Date(t0 + i * raw.step_s * 1000).toISOString().slice(11, 19);
  const bandY = Number.isFinite(raw.band) && raw.band > 0 ? y(raw.band) : null;
  const ox = x(raw.onset_offset);
  const gapFrom = vals.findIndex((v, i) => i > 0 && typeof v !== "number");

  return (
    <figure className="chart" style={{ margin: 0 }}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${raw.metric} from ${tsAt(0)} to ${tsAt(vals.length - 1)}; left normal band at ${raw.onset.slice(11, 19)}`}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const i = Math.round(((e.clientX - r.left) / r.width) * (vals.length - 1));
          setHover(Math.max(0, Math.min(vals.length - 1, i)));
        }}
      >
        <line x1={P.l} x2={W - P.r} y1={H - P.b} y2={H - P.b} stroke="var(--line)" strokeWidth="1" />
        {bandY !== null && (
          <>
            <line x1={P.l} x2={W - P.r} y1={bandY} y2={bandY} stroke="var(--ink-muted)" strokeWidth="1" strokeDasharray="4 4" />
            <text x={W - P.r} y={bandY - 4} textAnchor="end" fontSize="12" fill="var(--ink-muted)">
              normal band ≤ {fmt(raw.metric, raw.band)}
            </text>
          </>
        )}
        <line x1={ox} x2={ox} y1={P.t - 8} y2={H - P.b} stroke="var(--ink)" strokeWidth="1" />
        <text x={ox + 4} y={P.t - 4} fontSize="12" fill="var(--ink)">
          onset {raw.onset.slice(11, 19)}
        </text>
        <path d={d} fill="none" stroke="var(--ink)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {gapFrom > 0 && (
          <text x={x(gapFrom) + 4} y={H - P.b - 6} fontSize="12" fill="var(--ink-muted)">
            no samples
          </text>
        )}
        <text x={P.l} y={H - 4} fontSize="12" fill="var(--ink-muted)">
          {tsAt(0)}
        </text>
        <text x={W - P.r} y={H - 4} fontSize="12" fill="var(--ink-muted)" textAnchor="end">
          {tsAt(vals.length - 1)}
        </text>
        {hover !== null && (
          <>
            <line x1={x(hover)} x2={x(hover)} y1={P.t} y2={H - P.b} stroke="var(--ink-muted)" strokeWidth="1" />
            {typeof vals[hover] === "number" && <circle cx={x(hover)} cy={y(vals[hover] as number)} r="4" fill="var(--ink)" stroke="var(--bg)" strokeWidth="2" />}
          </>
        )}
      </svg>
      {hover !== null && (
        <div className="tip" style={{ left: `${Math.min(70, (hover / (vals.length - 1)) * 100)}%` }}>
          {tsAt(hover)} · {typeof vals[hover] === "number" ? fmt(raw.metric, vals[hover] as number) : "no data"}
        </div>
      )}
      <figcaption className="sr-only">
        Values: {vals.map((v, i) => `${tsAt(i)} ${typeof v === "number" ? fmt(raw.metric, v) : "no data"}`).join(", ")}
      </figcaption>
    </figure>
  );
}

function Waterfall({ spans }: { spans: Span[] }) {
  const t0 = Math.min(...spans.map((s) => Date.parse(s.ts)));
  const total = Math.max(...spans.map((s) => Date.parse(s.ts) - t0 + s.duration_ms), 1);
  return (
    <div className="waterfall" role="table" aria-label="Trace spans">
      {spans.map((s) => (
        <div className="wf-row" role="row" key={s.span_id}>
          <span className="mono truncate" role="cell" title={s.service}>
            {s.service}
          </span>
          <span className="wf-track" role="cell" aria-label={`${s.duration_ms} ms, ${s.status}`}>
            <span
              className={`wf-bar${s.status === "ERROR" ? " err" : ""}`}
              style={{ left: `${((Date.parse(s.ts) - t0) / total) * 100}%`, width: `${Math.max(1, (s.duration_ms / total) * 100)}%` }}
            />
          </span>
          <span className="num" role="cell" style={{ textAlign: "right" }}>
            {s.duration_ms} ms{s.status === "ERROR" ? " ✕" : ""}
          </span>
        </div>
      ))}
      <p className="muted" style={{ fontSize: 12, lineHeight: "16px", marginTop: 4 }}>
        Hatched bars and ✕ mark spans that returned ERROR.
      </p>
    </div>
  );
}

function Raw({ e }: { e: Evidence }) {
  switch (e.source) {
    case "metric":
      return <MetricChart raw={e.raw as MetricRaw} />;
    case "log":
      return (
        <ul className="rawlog">
          {(e.raw as LogLine[]).map((l, i) => (
            <li key={i}>
              <span className="lt">
                {l.ts} {l.service} {l.level}
              </span>
              {l.msg}
            </li>
          ))}
        </ul>
      );
    case "trace":
      return <Waterfall spans={e.raw as Span[]} />;
    case "event":
      return (
        <ul className="rawlog">
          {(e.raw as K8sEvent[]).slice(0, 6).map((ev, i) => (
            <li key={i}>
              <span className="lt">
                {ev.ts} {ev.object} {ev.reason}
              </span>
              {ev.message}
            </li>
          ))}
        </ul>
      );
    case "change": {
      const c = e.raw as ChangeRecord;
      return (
        <dl className="kv">
          <dt>When</dt>
          <dd>{c.ts}</dd>
          <dt>Kind</dt>
          <dd>{c.kind}</dd>
          <dt>Now</dt>
          <dd>{c.detail}</dd>
          <dt>Before</dt>
          <dd>{c.previous ?? "not recorded"}</dd>
        </dl>
      );
    }
    default:
      return (
        <ul className="rawlog">
          {(e.raw as { ts: string; name: string; service: string; severity: string }[]).slice(0, 12).map((a, i) => (
            <li key={i}>
              <span className="lt">{a.ts}</span>
              {a.severity} {a.name} {a.service}
            </li>
          ))}
        </ul>
      );
  }
}

interface Props {
  evidence: Evidence[];
  selected: string | null;
  onSelect: (id: string) => void;
  tab: "evidence" | "audit";
  onTab: (t: "evidence" | "audit") => void;
  audit: AuditEntry[] | null;
  auditError: string | null;
  auditStore?: "database" | "temporary";
  open: boolean;
  onClose: () => void;
}

export default function EvidencePanel({ evidence, selected, onSelect, tab, onTab, audit, auditError, auditStore, open, onClose }: Props) {
  const e = evidence.find((x) => x.id === selected);
  return (
    <aside className={`pane pane-right${open ? " open sheet-enter" : ""}`} aria-label="Evidence and audit log">
      <div className="panel-tabs" role="tablist">
        <button className="panel-tab" role="tab" aria-selected={tab === "evidence"} onClick={() => onTab("evidence")}>
          Evidence <span className="num muted">{evidence.length || ""}</span>
        </button>
        <button className="panel-tab" role="tab" aria-selected={tab === "audit"} onClick={() => onTab("audit")}>
          Audit log
        </button>
        <button className="btn btn-quiet panel-close" onClick={onClose} aria-label="Close panel">
          <IconClose />
        </button>
      </div>

      {tab === "evidence" ? (
        <div className="panel-body" role="tabpanel">
          {!evidence.length && <p className="empty">No evidence yet. Pick an incident and run an investigation. Every item Kaval cites will be listed here with its raw telemetry.</p>}
          {e && (
            <section className="exhibit" aria-live="polite">
              <div className="exhibit-head">
                <span className="stamp">{e.id}</span>
                <div style={{ minWidth: 0 }}>
                  <div className="t-label">{SOURCE_LABEL[e.source]}</div>
                  <div className="mono t-small truncate" title={e.service}>
                    {e.service === "*" ? "all services" : e.service} · {time(e.ts)}
                    {e.ts_end ? `–${time(e.ts_end)}` : ""} UTC
                  </div>
                </div>
              </div>
              <p className="t-small">{e.text}</p>
              <Raw e={e} />
            </section>
          )}
          {!!evidence.length && (
            <div>
              <h2 className="t-label" style={{ marginBottom: 8 }}>
                Ledger
              </h2>
              <ul className="ledger">
                {evidence.map((x) => (
                  <li key={x.id}>
                    <button className="ledger-item" aria-current={x.id === selected} onClick={() => onSelect(x.id)}>
                      <span className="lid">{x.id}</span>
                      <span className="ltext">{x.text}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <div className="panel-body" role="tabpanel">
          {auditStore && (
            <p className="muted t-small audit-store">
              {auditStore === "database" ? "Saved to the team database. Everyone sees the same log." : "Saved on this server and in this browser. Connect a database to share it across visits."}
            </p>
          )}
          {auditError && <p className="empty">Couldn&rsquo;t load the audit log: {auditError}</p>}
          {!auditError && audit === null && (
            <div style={{ display: "grid", gap: 8 }} aria-label="Loading audit log">
              <div className="skeleton" />
              <div className="skeleton" />
              <div className="skeleton" />
            </div>
          )}
          {audit && !audit.length && <p className="empty">Nothing recorded yet. Every confirm, correction, rejection, approval and block will appear here with who did it and when.</p>}
          {audit?.map((a, i) => (
            <div className="audit-row" key={i}>
              <span className="muted num">
                {a.ts.replace("T", " ").slice(0, 19)} · {a.actor}
              </span>
              <span className="what">
                <b>{a.decision.replace("_", " ")}</b> {a.detail}
              </span>
              <span className="muted mono truncate">{a.investigation_id}</span>
            </div>
          ))}
        </div>
      )}
    </aside>
  );
}
