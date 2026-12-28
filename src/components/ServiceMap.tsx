"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Bell,
  Box,
  Boxes,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  CircleHelp,
  Database,
  Focus,
  GitFork,
  ListTree,
  Maximize2,
  Minus,
  Monitor,
  Pause,
  Play,
  Plus,
  CreditCard,
  PackageSearch,
  Mail,
  Receipt,
  ShoppingCart,
  Truck,
  Coins,
  Radio,
  RotateCcw,
  SkipBack,
  SkipForward,
  TriangleAlert,
  X,
  Crosshair,
} from "lucide-react";
import { focusServices, label, mapLayout } from "@/lib/map-layout";
import type { Service, ServiceMapData } from "@/lib/service-map";
import type { ReplayPosition } from "@/lib/replay-link";
import type { Verdict } from "@/lib/types";
import type { Lanes as LaneData } from "@/lib/lanes";
import Lanes from "./Lanes";
import "./service-map.css";

interface Props {
  id: string;
  source?: "live" | "replay";
  replayRequest?: number;
  startAt?: ReplayPosition | null;
  positionRef?: React.RefObject<ReplayPosition | null>;
  lanes?: LaneData;
  verdict?: Verdict | null;
  onEvidence?: (id: string) => void;
}

export default function ServiceMap(props: Props) {
  const [data, setData] = useState<ServiceMapData>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const { id, source = "replay" } = props;
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/service-map/${encodeURIComponent(id)}?source=${source}`, { signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error(r.status === 401 ? "Sign in to view this incident." : "Couldn’t load the service map.");
        return r.json();
      })
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [id, source, attempt]);

  if (error)
    return (
      <>
        <div className="banner" role="alert">
          {error}
          <button
            className="btn"
            onClick={() => {
              setError("");
              setAttempt((n) => n + 1);
            }}
          >
            Retry
          </button>
        </div>
        {props.lanes && <Lanes data={props.lanes} answer={props.verdict?.top?.service} />}
      </>
    );
  if (!data)
    return (
      <div className="sm-loading muted" role="status">
        <GitFork size={20} /> Loading service map…
      </div>
    );
  return <Explorer key={props.replayRequest} data={data} {...props} />;
}

const clock = (time: number) => new Date(time).toISOString().slice(11, 19);
const alertCount = (s: Service, i: number) => s.alerts.filter((n) => n <= i).length;
const states = {
  first: { icon: CircleAlert, text: "First signal" },
  suspect: { icon: Crosshair, text: "Likely cause" },
  affected: { icon: TriangleAlert, text: "Affected" },
  alert: { icon: Bell, text: "Alert only" },
  quiet: { icon: CheckCircle2, text: "In range" },
  missing: { icon: CircleHelp, text: "No samples" },
};

function stateAt(s: Service, i: number, first: number, top?: string) {
  if (s.onset && s.onset.index <= i) {
    if (top === s.id) return "suspect";
    return s.onset.index === first ? "first" : "affected";
  }
  if (alertCount(s, i)) return "alert";
  return s.errors[i] == null && s.latency[i] == null ? "missing" : "quiet";
}

function Spark({ values, index }: { values: (number | null)[]; index: number }) {
  const samples = values.slice(0, index + 1);
  const peak = Math.max(...samples.map((v) => v ?? 0), 0.0001);
  const d = samples
    .map((v, i) =>
      v == null ? "" : `${samples[i - 1] == null ? "M" : "L"}${(i * 80) / Math.max(1, values.length - 1)},${23 - (21 * v) / peak}`,
    )
    .join(" ");
  return (
    <svg width="80" height="24" viewBox="0 0 80 24" aria-hidden="true">
      <path d={d} stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinejoin="round" />
    </svg>
  );
}

function Inspector({
  service: s,
  data,
  i,
  first,
  verdict,
  onEvidence,
}: Pick<Props, "verdict" | "onEvidence"> & {
  service: Service;
  data: ServiceMapData;
  i: number;
  first: number;
}) {
  const status = stateAt(s, i, first, verdict?.top?.service);
  const Icon = states[status].icon;
  const rate = s.errors[i],
    ms = s.latency[i];
  const evidence = verdict?.evidence.filter((e) => e.service === s.id) ?? [];
  const onset = s.onset && s.onset.index <= i ? s.onset : null;
  return (
    <div className="sm-details" data-state={status} aria-label="Service details" role="region">
      <div className="sm-metrics">
        <div className="sm-info" aria-live="polite" aria-atomic="true">
          <b className="mono">{s.id}</b>
          <span>
            <Icon size={14} />
            {onset ? `${onset.signal} · ${clock(data.start + onset.index * data.step * 1000)}` : states[status].text}
          </span>
        </div>
        <div>
          <span>Error rate</span>
          <b>{rate == null ? "—" : `${(rate * 100).toFixed(1)}%`}</b>
          <Spark values={s.errors} index={i} />
        </div>
        <div>
          <span>P95 latency</span>
          <b>{ms == null ? "—" : `${Math.round(ms)} ms`}</b>
          <Spark values={s.latency} index={i} />
        </div>
        <div>
          <span>Alerts so far</span>
          <b>{alertCount(s, i)}</b>
        </div>
      </div>
      <div className="sm-links">
        <span>
          <ArrowRight size={14} />{" "}
          {s.calls.length
            ? "Calls " + s.calls.map(label).join(", ")
            : "Called by " +
              (data.services
                .filter((a) => a.calls.includes(s.id))
                .map((a) => label(a.id))
                .join(", ") || "no mapped services")}
        </span>
        {verdict && (
          <details key={s.id}>
            <summary>Investigation evidence ({evidence.length})</summary>
            {evidence.length === 0 && <p>No evidence cited for this service.</p>}
            {evidence.map((e) => (
              <div className="sm-proof" key={e.id}>
                {onEvidence ? (
                  <button className="btn mono" onClick={() => onEvidence(e.id)}>
                    {e.id}
                    <ChevronRight size={14} />
                  </button>
                ) : (
                  <b className="mono">{e.id}</b>
                )}
                <span>{e.text}</span>
              </div>
            ))}
          </details>
        )}
      </div>
    </div>
  );
}

function iconForService(id: string) {
  if (/redis|valkey|database/.test(id)) return Database;
  if (/frontend/.test(id)) return Monitor;
  if (/checkout/.test(id)) return Receipt;
  if (/cart/.test(id)) return ShoppingCart;
  if (/catalog/.test(id)) return PackageSearch;
  if (/currency/.test(id)) return Coins;
  if (/payment/.test(id)) return CreditCard;
  if (/shipping/.test(id)) return Truck;
  if (/email/.test(id)) return Mail;
  return Box;
}

function Diagram({
  data,
  all,
  i,
  first,
  selected,
  top,
  choose,
}: {
  data: ServiceMapData;
  all: boolean;
  i: number;
  first: number;
  selected: string;
  top?: string;
  choose: (s: string) => void;
}) {
  const uid = useId().replaceAll(":", "");
  const viewport = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState<number | null>(null);
  const [hover, setHover] = useState("");
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const preview = data.services.find((s) => s.id === hover);
  const previewError = preview?.errors[i];
  const previewMs = preview?.latency[i];
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  useEffect(() => {
    const el = viewport.current!;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const compact = width < 680;
  const graph = useMemo(() => {
    const focus = focusServices(data.services);
    const active = focus.filter((s) => s.onset || s.alerts.length);
    const nodes = all ? data.services : compact && active.length >= 2 ? active : focus;
    return mapLayout(nodes, compact);
  }, [all, data, compact]);
  const minScale = compact ? 0.82 : 0.76;
  const viewHeight = Math.max(236, Math.min(compact ? 400 : all ? 540 : 440, graph.height + 12));
  const scale = zoom ?? Math.max(minScale, Math.min(width / graph.width, viewHeight / graph.height, 1));
  const fitted = Math.min(width / graph.width, viewHeight / graph.height, 1);
  const overflow = graph.width * scale > width + 1 || graph.height * scale > viewHeight + 1;
  const current = hover || selected;
  const broken = new Set(data.services.filter((s) => s.onset && s.onset.index <= i).map((s) => s.id));
  useEffect(() => {
    const el = viewport.current!;
    const target = graph.nodes.find((n) => n.service.id === selected);
    if (target) {
      el.scrollLeft = (target.x + graph.w / 2) * scale - el.clientWidth / 2;
      el.scrollTop = (target.y + graph.h / 2) * scale - el.clientHeight / 2;
    }
  }, [graph, scale, selected, width]);

  const showPreview = (el: HTMLButtonElement, id: string) => {
    const area = viewport.current!.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    setHover(id);
    setPointer({
      x: Math.max(8, Math.min(area.width - 228, rect.left - area.left + rect.width / 2 - 110)),
      y: rect.top - area.top > 100 ? rect.top - area.top - 96 : rect.bottom - area.top + 8,
    });
  };

  return (
    <div className="sm-canvas">
      {preview && pointer && (
        <div className="sm-pop" aria-hidden="true" style={{ left: pointer.x, top: pointer.y }}>
          <b>{preview.id}</b>
          <span>
            {previewError == null ? "—" : (previewError * 100).toFixed(1) + "%"} errors ·{" "}
            {previewMs == null ? "—" : Math.round(previewMs) + " ms"} p95
          </span>
          <span>
            {alertCount(preview, i)} alerts · {clock(data.start + i * data.step * 1000)} UTC
          </span>
        </div>
      )}
      <div
        className="sm-view"
        onScroll={() => setPointer(null)}
        ref={viewport}
        style={{ height: viewHeight }}
        data-pan={overflow}
        onPointerDown={(e) => {
          if (!overflow || e.pointerType !== "mouse" || e.button !== 0 || (e.target as Element).closest("button")) return;
          const el = e.currentTarget;
          drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
          el.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const start = drag.current;
          if (!start) return;
          e.currentTarget.scrollLeft = start.left + start.x - e.clientX;
          e.currentTarget.scrollTop = start.top + start.y - e.clientY;
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
      >
        <div className="sm-center" style={{ width: graph.width * scale, height: graph.height * scale }}>
          <div className="sm-world" style={{ width: graph.width, height: graph.height, transform: `scale(${scale})` }}>
            <svg width={graph.width} height={graph.height} aria-hidden="true">
              <defs>
                {["neutral", "active", "focused"].map((t) => (
                  <marker
                    key={t}
                    id={uid + t}
                    markerWidth="8"
                    markerHeight="8"
                    refX="8"
                    refY="4"
                    orient="auto"
                    markerUnits="userSpaceOnUse"
                  >
                    <path d="M0 0L8 4L0 8Z" className={`sm-arrow ${t}`} />
                  </marker>
                ))}
              </defs>
              {graph.edges.map((edge) => {
                const incident = broken.has(edge.from) && broken.has(edge.to);
                const focused = edge.from === current || edge.to === current;
                const type = incident ? "active" : focused ? "focused" : "neutral";
                return (
                  <g key={edge.from + ":" + edge.to} opacity={hover && !focused ? 0.32 : 1}>
                    <path className={`sm-edge ${type}`} d={edge.d} markerEnd={`url(#${uid}${type})`} />
                    {incident && <path d={edge.d} className="sm-flow" pathLength="100" />}
                  </g>
                );
              })}
            </svg>
            {graph.nodes.map(({ service: s, x, y }) => {
              const status = stateAt(s, i, first, top);
              const { icon: Status, text } = states[status];
              const Icon = iconForService(s.id);
              return (
                <button
                  type="button"
                  key={s.id}
                  className="sm-node"
                  data-state={status}
                  aria-pressed={selected === s.id}
                  aria-label={`${s.id}, ${text}, ${alertCount(s, i)} alerts`}
                  style={{ width: graph.w, height: graph.h, left: x, top: y }}
                  onPointerEnter={(e) => {
                    if (e.pointerType === "mouse") showPreview(e.currentTarget, s.id);
                  }}
                  onPointerLeave={() => setHover("")}
                  onFocus={(e) => {
                    if (e.currentTarget.matches(":focus-visible")) showPreview(e.currentTarget, s.id);
                  }}
                  onBlur={() => setHover("")}
                  onClick={() => {
                    setHover("");
                    choose(s.id);
                  }}
                >
                  <span>
                    <Icon size={16} />
                    <b>{label(s.id)}</b>
                  </span>
                  <span>
                    <Status size={13} />
                    {text}
                  </span>
                  {alertCount(s, i) > 0 && (
                    <small className="sm-alert-num mono" aria-hidden="true">
                      <Bell size={11} />
                      {alertCount(s, i)}
                    </small>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <div className="sm-tools">
        <span>
          <ArrowRight size={16} /> Caller to dependency
        </span>
        {all && (
          <select aria-label="Jump to service" value={selected} onChange={(e) => choose(e.target.value)}>
            {data.services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.id}
              </option>
            ))}
          </select>
        )}
        <div>
          <button
            className="btn btn-quiet"
            aria-label="Zoom out"
            title="Zoom out"
            disabled={scale <= 0.5}
            onClick={() => setZoom(Math.max(0.5, scale - 0.15))}
          >
            <Minus size={16} />
          </button>
          <button className="btn btn-quiet" aria-label="Fit map" title="Fit map" onClick={() => setZoom(zoom === fitted ? null : fitted)}>
            <Focus size={16} />
            {Math.round(scale * 100)}%
          </button>
          <button
            className="btn btn-quiet"
            aria-label="Zoom in"
            title="Zoom in"
            disabled={scale >= 1.6}
            onClick={() => setZoom(Math.min(1.6, scale + 0.15))}
          >
            <Plus size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}

export function Explorer({ id, data, lanes, verdict, onEvidence, source, replayRequest, startAt, positionRef }: Props & { data: ServiceMapData }) {
  const last = data.points - 1;
  const first = Math.min(...data.services.map((s) => s.onset?.index ?? Infinity));
  const initial = data.services.find((s) => s.onset?.index === first) ?? data.services.find((s) => s.alerts.length) ?? data.services[0];
  const shared = startAt?.id === id && startAt.sample <= last && data.services.some((s) => s.id === startAt.service) ? startAt : null;
  const [picked, setPicked] = useState(shared?.service ?? "");
  const leadIn = Number.isFinite(first) ? Math.max(0, first - 3) : 0;
  const [i, setIndex] = useState(replayRequest ? leadIn : (shared?.sample ?? last));
  const [playing, setPlaying] = useState(Boolean(replayRequest && last));
  const [speed, setSpeed] = useState(1);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [mode, setMode] = useState<ReplayPosition["view"]>(shared?.view ?? "path");
  const [expanded, setExpanded] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const expandTrigger = useRef<HTMLButtonElement>(null);
  const focusAfterClose = useRef(false);
  const active = data.services.find((s) => s.id === picked) ?? initial;
  // Keep sharing in sync without re-rendering the workspace on every frame.
  useEffect(() => {
    if (!positionRef) return;
    positionRef.current = { id, sample: i, service: active.id, view: mode };
    return () => {
      positionRef.current = null;
    };
  }, [id, i, active.id, mode, positionRef]);
  const elapsed = (index: number) => clock(data.start + index * data.step * 1000);
  const counts = useMemo(() => {
    const v = Array(data.points).fill(0) as number[];
    for (const s of data.services) for (const index of s.alerts) if (index < v.length) v[index]++;
    return v;
  }, [data]);
  const maxCount = Math.max(1, ...counts);
  const seek = (target: number) => {
    setPlaying(false);
    setIndex(target);
  };
  useEffect(() => {
    if (!playing) return;
    const t = setTimeout(
      () => {
        setIndex(i + 1);
        if (i + 1 >= last) setPlaying(false);
      },
      (Math.abs(i - first) < 4 ? 850 : 240) / speed,
    );
    return () => clearTimeout(t);
  }, [playing, i, first, last, speed]);
  useEffect(() => {
    if (expanded) dialog.current?.showModal();
    else {
      dialog.current?.close();
      if (focusAfterClose.current) {
        expandTrigger.current?.focus({ preventScroll: true });
        focusAfterClose.current = false;
      }
    }
  }, [expanded]);

  const content = (
    <section className="sm" aria-label="Service dependencies" data-playing={playing}>
      <div className="sm-head">
        <h2>
          <GitFork size={18} />
          Service map{source === "live" && <small>Snapshot</small>}
        </h2>
        <div className="sm-switch">
          <div role="group" aria-label="Map view">
            <button
              className="btn btn-quiet"
              aria-pressed={mode === "path"}
              onClick={() => {
                setMode("path");
                setPicked("");
              }}
            >
              <Radio />
              Incident
            </button>
            <button className="btn btn-quiet" aria-pressed={mode === "all"} onClick={() => setMode("all")}>
              <Boxes />
              All {data.services.length}
            </button>
            {lanes && (
              <button
                className="btn btn-quiet"
                aria-pressed={mode === "lanes"}
                onClick={() => {
                  setMode("lanes");
                  setPlaying(false);
                }}
              >
                <ListTree />
                Lanes
              </button>
            )}
          </div>
          <button
            ref={expandTrigger}
            className="btn btn-quiet"
            aria-label={expanded ? "Close expanded map" : "Expand map"}
            title={expanded ? "Close" : "Expand map"}
            onClick={() => {
              focusAfterClose.current = true;
              setExpanded(!expanded);
            }}
          >
            {expanded ? <X size={18} /> : <Maximize2 size={16} />}
          </button>
        </div>
      </div>
      {mode === "lanes" && lanes ? (
        <Lanes data={lanes} answer={verdict?.top?.service} />
      ) : (
        <>
          <Diagram
            key={mode}
            data={data}
            all={mode === "all"}
            i={i}
            first={first}
            selected={active.id}
            top={verdict?.top?.service}
            choose={(id) => {
              setPicked(id);
              setPlaying(false);
            }}
          />
          <div className="sm-timeline">
            <div className="sm-play">
              <button
                className="btn btn-quiet"
                disabled={!i}
                aria-label="Previous sample"
                title="Previous sample"
                onClick={() => seek(i - 1)}
              >
                <SkipBack size={16} />
              </button>
              <button
                className="btn btn-primary"
                disabled={!last}
                aria-label={playing ? "Pause replay" : "Play replay"}
                title={playing ? "Pause" : "Play incident"}
                onClick={() => {
                  if (i >= last) setIndex(leadIn);
                  setPlaying(!playing);
                }}
              >
                {playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
              </button>
              <button
                className="btn btn-quiet"
                disabled={i >= last}
                aria-label="Next sample"
                title="Next sample"
                onClick={() => seek(i + 1)}
              >
                <SkipForward size={16} />
              </button>
              <button
                className="btn btn-quiet sm-speed mono"
                aria-label={`Playback speed ${speed}×`}
                title="Change playback speed"
                onClick={() => setSpeed(speed === 1 ? 2 : speed === 2 ? 0.5 : 1)}
              >
                {speed}×
              </button>
            </div>
            <div className="sm-scrub" onPointerLeave={() => setHoverIndex(null)}>
              {hoverIndex !== null && (
                <span
                  className="sm-tip"
                  aria-hidden="true"
                  style={{ left: `clamp(72px, ${(100 * hoverIndex) / Math.max(last, 1)}%, 100% - 72px)` }}
                >
                  {elapsed(hoverIndex)} · {counts[hoverIndex]} {counts[hoverIndex] === 1 ? "alert" : "alerts"}
                </span>
              )}
              <div className="sm-histogram" aria-hidden="true">
                {counts.map((n, j) => (
                  <i key={j} style={{ height: 3 + (22 * n) / maxCount }} data-past={j <= i} />
                ))}
                {Number.isFinite(first) && <b style={{ left: `${(100 * first) / Math.max(last, 1)}%` }} />}
              </div>
              <input
                type="range"
                min={0}
                max={last}
                value={i}
                aria-label="Incident timeline"
                aria-valuetext={`${elapsed(i)} UTC, ${counts[i]} alerts`}
                onPointerMove={(e) => {
                  if (e.pointerType !== "mouse") return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const position = (e.clientX - rect.left - 6) / Math.max(1, rect.width - 12);
                  setHoverIndex(Math.round(last * Math.min(1, Math.max(0, position))));
                }}
                onChange={(e) => seek(e.currentTarget.valueAsNumber)}
              />
              <div className="sm-axis mono">
                <span>{elapsed(0)}</span>
                <span className="sm-step">Alerts / {data.step}s</span>
                <span>{elapsed(last)}</span>
              </div>
            </div>
            <div className="sm-now">
              <b className="mono">{elapsed(i)} UTC</b>
              {Number.isFinite(first) && (
                <button className="btn btn-quiet" onClick={() => seek(first)} title={"Jump to " + elapsed(first)}>
                  <RotateCcw size={13} />
                  First signal
                </button>
              )}
            </div>
          </div>
          <Inspector
            service={active}
            data={data}
            first={first}
            i={i}
            verdict={verdict}
            onEvidence={
              onEvidence &&
              ((id) => {
                if (expanded) {
                  dialog.current?.close();
                  setExpanded(false);
                }
                onEvidence(id);
              })
            }
          />
        </>
      )}
    </section>
  );
  return (
    <>
      <dialog ref={dialog} className="sm-dialog" aria-label="Expanded service map" onClose={() => setExpanded(false)}>
        {expanded && content}
      </dialog>
      {expanded ? <div className="sm-loading" aria-hidden="true" /> : content}
    </>
  );
}
