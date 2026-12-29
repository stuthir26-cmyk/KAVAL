// Shared data contracts for Kaval. Keep these stable: UI, API and eval all use them.

export type Source = "metric" | "log" | "trace" | "event" | "change" | "alert";
/** available = ready copies (replicas) running; live clusters only. */
export type MetricName = "error_rate" | "p95_ms" | "restarts" | "cpu" | "mem_mb" | "available";
export type CauseType =
  | "crash"
  | "latency"
  | "bad_config"
  | "bad_deploy"
  | "resource_exhaustion"
  | "other";

export interface LogLine {
  ts: string;
  service: string;
  level: "INFO" | "WARN" | "ERROR";
  msg: string;
  /** Live logs: the trace this line belongs to, when the shop records it. */
  trace_id?: string;
}
export interface Span {
  trace_id: string;
  span_id: string;
  parent?: string;
  service: string;
  op: string;
  ts: string;
  duration_ms: number;
  status: "OK" | "ERROR";
}
export interface K8sEvent {
  ts: string;
  object: string; // e.g. pod/cartservice-7d9f
  service: string;
  reason: string;
  message: string;
}
export interface ChangeRecord {
  ts: string;
  service: string;
  kind: "deploy" | "config" | "chaos" | "scale" | "resources";
  detail: string;
  previous?: string;
  /** Live clusters: Deployment revision before and after the change (undo target = from_revision). */
  from_revision?: number;
  to_revision?: number;
  /** Live clusters: replicas before and after, for scale changes. */
  from_replicas?: number;
  to_replicas?: number;
  /** Set when Kaval itself made this change (an approved fix), so it is never suspected. */
  by_kaval?: boolean;
  /** Set when reversing this change could do harm: it was replaced since, or it was itself a correction. */
  settled?: "replaced" | "correction";
}
export interface FiredAlert {
  ts: string;
  name: string;
  service: string;
  severity: "critical" | "warning";
}

/** Raw telemetry for one incident window, as recorded (or generated). */
export interface Telemetry {
  start: string; // ISO
  step_s: number;
  points: number;
  services: string[];
  /** Caller -> dependencies. Optional: defaults to the Online Boutique graph. */
  topology?: Record<string, string[]>;
  /** Where this window came from, e.g. "synthetic" or "recorded: OpenTelemetry Demo 2.1.3". */
  source?: string;
  metrics: Record<string, Partial<Record<MetricName, number[]>>>;
  logs: LogLine[];
  spans: Span[];
  events: K8sEvent[];
  changes: ChangeRecord[];
  /** The changes were marked against the full history, Kaval's own fixes included, so do not mark them again. */
  changes_marked?: boolean;
  alerts: FiredAlert[];
  /** Sources that were unavailable when this window was collected. */
  missing: { source: Source; service?: string; reason: string }[];
}

export interface Scenario {
  id: string;
  title: string;
  fault_type: CauseType;
  decoy?: string;
  /** Ground truth. Never sent to Gemini, never shown before the engineer decides. */
  truth: { service: string; cause_type: CauseType; cause: string };
  provenance: string;
  inject: string; // the command that reproduces it on a real cluster
  telemetry: Telemetry;
}

export interface Evidence {
  id: string; // E-01
  source: Source;
  service: string;
  ts: string; // start of the window or exact timestamp
  ts_end?: string;
  text: string; // one-line human summary
  raw: unknown; // the exact underlying record(s) the summary was built from
}

export interface Suspect {
  service: string;
  onset: string | null; // first time any signal left its normal band
  signals: string[]; // e.g. ["error_rate", "restarts"]
  alerts: number;
  demoted_by?: string; // a dependency that broke earlier
  score: number;
  evidence_ids: string[];
}

export type TestTool =
  | "onset_order"
  | "metric_anomalous"
  | "logs_match"
  | "recent_change"
  | "k8s_event"
  | "get_trace";

export interface FalsificationTest {
  tool: TestTool;
  args: Record<string, string>;
  claim: string; // "if X is the cause, then ..."
}
export interface TestResult extends FalsificationTest {
  passed: boolean; // true = hypothesis survived this test
  inconclusive?: boolean; // data needed for the test was missing
  finding: string;
  evidence_ids: string[];
}

export interface Hypothesis {
  id: string; // H1
  service: string;
  cause_type: CauseType;
  cause: string;
  support_ids: string[];
  tests: TestResult[];
  status: "surviving" | "ruled_out";
  ruled_out_reason?: string;
  /** 0..1 from its own tests: survived = 1, inconclusive = 0.5, failed = 0; capped at 0.1 if ruled out. */
  score?: number;
}

export interface Claim {
  text: string;
  evidence_ids: string[];
  verified: boolean;
  problem?: string;
}

export interface ProposedAction {
  id: string;
  title: string;
  command: string; // always a --dry-run=server command first
  apply_command: string;
  diff: string;
  risk: "low" | "medium";
  reversible: boolean;
  sig?: string; // server signature: proves Kaval proposed this exact action
  /** Live clusters: the Deployment and revision the fix was computed against. Apply refuses if it moved. */
  target?: { namespace: string; deployment: string; revision?: number; replicas?: number };
}

export interface Verdict {
  investigation_id: string;
  services: string[];
  agent_steps: { tool: string; args: Record<string, string>; finding: string; evidence_ids: string[] }[];
  similar: { investigation_id: string; scenario_id?: string; service: string; decision: string; at: string; note?: string; times?: number }[];
  scenario_id?: string;
  mode: "gemini" | "fallback";
  fallback_reason?: string;
  model?: string;
  top: { service: string; cause_type: CauseType; summary: string } | null;
  confidence: number; // 0..1 after penalties
  confidence_notes: string[];
  suspects: Suspect[];
  hypotheses: Hypothesis[];
  claims: Claim[];
  uncertainty: string[];
  missing: Telemetry["missing"];
  evidence: Evidence[];
  action: ProposedAction | null;
  stats: {
    alerts_in: number;
    incidents_out: number;
    evidence_items: number;
    raw_items: number;
    prompt_tokens: number;
    output_tokens: number;
    gemini_calls: number;
    retries: number;
    citation_validity: number; // 0..1
    elapsed_ms: number;
    est_cost_usd: number;
    /** Estimated bill in rupees, in total and for each API call. Missing on older saved verdicts. */
    est_cost_inr?: number;
    api_calls?: CallCost[];
  };
  created_at: string;
}

export interface AuditEntry {
  ts: string;
  investigation_id: string;
  actor: string;
  kind: "diagnosis" | "action";
  decision: "confirm" | "correct" | "reject" | "approve" | "block" | "apply_refused";
  detail: string;
  /** For diagnosis decisions: the service the engineer settled on. */
  service?: string;
  scenario_id?: string;
}

/** One answered Gemini call and its estimated price in rupees. */
export interface CallCost {
  prompt_tokens: number;
  output_tokens: number;
  inr: number;
}
