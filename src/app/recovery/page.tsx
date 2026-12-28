"use client";
import { useState, useEffect, useRef, type ReactNode } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowUpRight,
  Check,
  ChevronRight,
  ClipboardList,
  Download,
  GitBranch,
  GitCompareArrows,
  RotateCcw,
  ShieldCheck,
  ArrowLeft,
  LogOut,
  LockKeyhole,
  History,
  ArrowRight,
  TriangleAlert,
  Clock3,
  Radio,
  Search,
} from "lucide-react";
import type { LabView } from "../../../lab/monitor";
import type { Person } from "@/lib/live/auth";
import Brand from "@/components/Brand";
import { Explorer } from "@/components/ServiceMap";
import "./lab.css";

type View = LabView & { me: Person };
type Site = NonNullable<View["site"]>;
type Ticket = NonNullable<View["ticket"]>;
type Command = (op: string, input?: string) => Promise<boolean>;
const clock = (v: string) => v.slice(11, 19);
const money = (v: number) => "₹" + v.toLocaleString("en-IN");
const tabs = [
  "Overview",
  "Evidence",
  "Release review",
  "Activity",
  "Evaluation",
];
function download(name: string, content: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type: "text/plain" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function api(op: string, site?: Site, input?: unknown, run?: string) {
  const r = await fetch("/api/recovery", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      op,
      input,
      run: run || site?.run,
      version: site?.active.version,
    }),
  });
  const data = await r.json();
  if (r.status === 401) throw Error("Sign in");
  if (!r.ok) throw Error(data.error || "Request failed");
  return data;
}
function Login({ error }: { error: string }) {
  const [msg, set] = useState("");
  return (
    <div className="rl-login">
      <Brand />
      <section className="rl-card">
        <div className="rl-kicker">
          <LockKeyhole size={15} />
          Local workspace
        </div>
        <h1>Recovery lab</h1>
        <p>Sign in to monitor Atlas Travel and review a checkout repair.</p>
        {error !== "Sign in" ? (
          <p role="alert">{error || "Connecting…"}</p>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const code = new FormData(e.currentTarget).get("code");
              try {
                const r = await fetch("/api/auth/login", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ code }),
                });
                if (r.ok) location.reload();
                else set((await r.json()).error);
              } catch {
                set("Couldn’t reach Kaval.");
              }
            }}
          >
            <label>
              Team access code
              <input
                name="code"
                type="password"
                autoComplete="current-password"
                placeholder="Enter local code"
                required
              />
            </label>
            {msg && <p role="alert">{msg}</p>}
            <button className="rl-btn primary">
              Enter workspace <ArrowRight size={16} />
            </button>
            <small>
              Use the last field of an entry in{" "}
              <code>.kaval/phase2/access.txt</code> on this computer.
            </small>
          </form>
        )}
      </section>
      <Link href="/workspace">
        <ArrowLeft size={15} /> Replay workspace
      </Link>
    </div>
  );
}
function Panel({
  title,
  extra,
  children,
}: {
  title: string;
  extra?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rl-card">
      <div className="rl-row">
        <h2>{title}</h2>
        {extra}
      </div>
      {children}
    </section>
  );
}
function Monitor({ s }: { s: Site }) {
  const series = s.samples.slice(-60);
  const services = ["checkout", "issuance", "payment"] as const;
  return (
    <Panel
      title="Request health"
      extra={<small>Last {series.length} checks · UTC</small>}
    >
      <div className="rl-signals">
        {services.map((k) => {
          const code = series.at(-1)?.[k];
          return (
            <div key={k}>
              <div className="rl-row">
                <strong>
                  {k === "payment"
                    ? "Payment provider"
                    : k === "checkout"
                      ? "Checkout"
                      : "Policy issuance"}
                </strong>
                <code
                  className={!code ? "" : code === 200 ? "rl-ok" : "rl-bad"}
                >
                  {code ? "HTTP " + code : "Sampling"}
                </code>
              </div>
              <div className="rl-bars">
                {Array.from({ length: 60 - series.length }, (_, j) => (
                  <span key={j} />
                ))}
                {series.map((r) => (
                  <span
                    key={r.at}
                    className={r[k] === 200 ? "good" : "failed"}
                    title={clock(r.at) + " · HTTP " + r[k]}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <div className="rl-row">
        <small>One check per second</small>
        <small>Checks never issue policies</small>
      </div>
    </Panel>
  );
}
function Notes({
  t,
  command,
  full = false,
  editable = false,
}: {
  t: Ticket;
  command: Command;
  full?: boolean;
  editable?: boolean;
}) {
  return (
    <Panel
      title={full ? "Team activity" : "Latest activity"}
      extra={<small>UTC</small>}
    >
      {full && editable && (
        <div className="rl-actions">
          {["assign", "comment", "attach"].map((op) => (
            <form
              key={op}
              onSubmit={async (e) => {
                e.preventDefault();
                const form = e.currentTarget;
                if (await command(op, String(new FormData(form).get("text"))))
                  form.reset();
              }}
            >
              <input
                name="text"
                placeholder={
                  op === "assign"
                    ? "Assign an owner"
                    : op === "attach"
                      ? "Support reference"
                      : "Add a handoff note"
                }
                aria-label={
                  op === "assign"
                    ? "Owner"
                    : op === "attach"
                      ? "Support reference"
                      : "Comment"
                }
                maxLength={op === "assign" ? 50 : 600}
                required
              />
              <button className="rl-btn">
                {op === "assign"
                  ? "Assign"
                  : op === "attach"
                    ? "Attach report"
                    : "Comment"}
              </button>
            </form>
          ))}
        </div>
      )}
      <div className="rl-events">
        {t.notes
          .slice(full ? 0 : -4)
          .reverse()
          .map((note, i) => (
            <div key={i}>
              <code>{clock(note.time)}</code>
              <div>
                <b>{note.actor}</b>
                <p>{note.text}</p>
              </div>
            </div>
          ))}
      </div>
    </Panel>
  );
}
function Evidence({ t }: { t: Ticket }) {
  const d = t.diagnosis!,
    v = d.verdict;
  return (
    <div className="rl-stack">
      {t.map && (
        <Explorer
          id={t.id}
          data={t.map}
          source="live"
          verdict={v}
          onEvidence={(id) => {
            const el = document.getElementById(id) as HTMLDetailsElement | null;
            if (el) {
              el.open = true;
              el.scrollIntoView({ block: "center" });
            }
          }}
        />
      )}
      <div className="rl-grid">
        <Panel
          title="Supporting evidence"
          extra={<code>{v.evidence.length} items</code>}
        >
          {v.evidence.map((e) => (
            <details id={e.id} key={e.id}>
              <summary>
                <code>{e.id}</code> {e.source} · {e.service}
              </summary>
              <p>{e.text}</p>
              <pre>{JSON.stringify(e.raw, null, 2)}</pre>
            </details>
          ))}
        </Panel>
        <div className="rl-stack">
          <Panel title="Alternatives and uncertainty">
            <p>
              {d.providerOK
                ? "The provider responded to independent health checks. A total provider outage is unlikely."
                : "Provider health is uncertain. Escalate before changing configuration."}
            </p>
            <p>
              The last storefront change affected its support label. The failed
              provider requests came from a different service.
            </p>
            {v.hypotheses.map((h) => (
              <details key={h.id}>
                <summary>
                  {h.service} · {h.status.replace("_", " ")}
                </summary>
                {h.tests.map((x, j) => (
                  <p key={j}>{x.finding}</p>
                ))}
              </details>
            ))}
            <h3>Confidence · {Math.round(100 * v.confidence)}%</h3>
            {v.confidence_notes.map((n, i) => (
              <p key={i}>{n}</p>
            ))}
          </Panel>
          <Panel title="Customer requests">
            {t.site.attempts.map((a) => (
              <p key={a.ref}>
                <code>{a.ref}</code> · {a.duration} ms · {a.policy || "Failed"}
                <br />
                Checkout {a.result.checkout} · Issuance{" "}
                {a.result.issuance || "skipped"}
              </p>
            ))}
          </Panel>
        </div>
      </div>
    </div>
  );
}
function Release({
  t,
  command,
  write,
}: {
  t: Ticket;
  command: Command;
  write: boolean;
}) {
  const s = t.site,
    p = s.proof;
  const fresh = s.attempts.find(
    (a) => s.protected && a.policy && a.version === s.active.version,
  );
  return (
    <div className="rl-grid">
      <div className="rl-stack">
        <Panel title="Permanent correction" extra={<GitBranch size={18} />}>
          <p>
            The rollback restored the running settings. This change fixes the
            insurer’s release source and checks the payment routes before
            activation.
          </p>
          {!p && (
            <p>
              {t.verified
                ? "Compare clean copies of the faulty release and the proposed source with the same tests."
                : "Retry the original quote to verify recovery first."}
            </p>
          )}
          {p && (
            <>
              <h3>
                Local Git review · {p.red.revision} → {p.green.revision}
              </h3>
              <pre>
                {p.diff.split("\n").map((l, i) => (
                  <span
                    className={
                      l.startsWith("+")
                        ? "rl-ok"
                        : l.startsWith("-")
                          ? "rl-bad"
                          : ""
                    }
                    key={i}
                  >
                    {l}
                    {"\n"}
                  </span>
                ))}
              </pre>
              <button
                className="rl-btn"
                onClick={() => download(t.id + "-review.md", t.draft!)}
              >
                <Download size={14} /> Pull request draft
              </button>
            </>
          )}
        </Panel>
      </div>
      <div className="rl-stack">
        <Panel title="Regression checks">
          {!p ? (
            <p>
              Verify a fresh checkout and reject the original fault in
              isolation. No real policies will be issued.
            </p>
          ) : (
            <>
              <code>node --test regression.mjs</code>
              {[p.red, p.green].map((test, i) => (
                <details key={i} open={i === 1}>
                  <summary>
                    <b className={test.code ? "rl-bad" : "rl-ok"}>
                      {test.code ? "Failed" : "Passed"}
                    </b>{" "}
                    · {i ? "Correction" : "Original"} · exit {test.code}
                  </summary>
                  <pre>{test.log}</pre>
                </details>
              ))}
            </>
          )}
          {write && t.verified && !s.protected && (!p || !p.ready) && (
            <button
              className="rl-btn primary"
              onClick={() => command("prepare")}
            >
              Prepare diff and run tests
            </button>
          )}
        </Panel>
        {p && (
          <Panel title="Release decision">
            <p>
              {s.protected
                ? "Running reviewed version " + s.active.version
                : p.ready
                  ? "Review the local Git diff. Approval reruns the tests and activates the corrected release."
                  : "Tests failed. The recovered version remains active."}
            </p>
            {write && p.ready && !s.protected && (
              <button
                className="rl-btn primary"
                onClick={() => command("activate", p.green.revision)}
              >
                Approve and release
              </button>
            )}
            {write && s.protected && !s.blocked && (
              <button
                className="rl-btn primary"
                onClick={() => command("challenge")}
              >
                Try the faulty release again
              </button>
            )}
            {s.blocked && (
              <div className="rl-callout">
                <b className="rl-ok">Release blocked</b>
                <p>{s.blocked}</p>
                <p>
                  {fresh
                    ? "Fresh purchase confirmed · " + fresh.policy
                    : "Start another quote on Atlas to verify the corrected version."}
                </p>
              </div>
            )}
          </Panel>
        )}
      </div>
    </div>
  );
}
type Trial = {
  trial: string;
  wrong: string[];
  assisted: boolean;
  roots?: string[];
  services: string[];
  logs: unknown[];
  changes: unknown[];
  spans: unknown[];
  metrics: unknown;
};
function Evaluation({
  v,
  command,
  write,
}: {
  v: View;
  command: Command;
  write: boolean;
}) {
  const [trial, set] = useState<Trial>();
  const [msg, message] = useState("");
  const t = v.ticket!,
    d = t.diagnosis!,
    c = t.comparison;
  async function begin(mode: string) {
    try {
      set({ ...(await api("begin", v.site, mode)), wrong: [] });
      message("");
    } catch (e) {
      message(String(e));
    }
  }
  return (
    <div className="rl-grid">
      <Panel title="Timed comparison">
        <p>
          Select a mode before handing over the screen. Use an unseen incident
          for each participant. The timer runs until the first correct selection
          or a pass. Results are self-reported.
        </p>
        <div className="rl-actions">
          {["unassisted", "assisted"].map((mode) => (
            <button
              className="rl-btn"
              disabled={!d.confirmed}
              key={mode}
              onClick={() =>
                set({
                  assisted: mode === "assisted",
                  trial: "",
                  wrong: [],
                  logs: [],
                  changes: [],
                  services: [],
                  spans: [],
                  metrics: {},
                })
              }
            >
              Set up {mode}
            </button>
          ))}
        </div>
        {trial && (
          <dialog
            className="rl-trial"
            ref={(el) => {
              if (el && !el.open) el.showModal();
            }}
            onCancel={(e) => {
              if (trial.trial) e.preventDefault();
              else set(undefined);
            }}
          >
            <section>
              {!trial.trial ? (
                <>
                  <h2>
                    {trial.assisted ? "Assisted" : "Unassisted"} investigation
                  </h2>
                  <p>
                    Find the service or services whose route settings need
                    attention. The clock starts when you open the evidence.
                  </p>
                  <div className="rl-actions">
                    <button
                      className="rl-btn"
                      onClick={() =>
                        begin(trial.assisted ? "assisted" : "unassisted")
                      }
                    >
                      Open evidence
                    </button>
                    <button className="rl-btn" onClick={() => set(undefined)}>
                      Cancel
                    </button>
                  </div>
                  <p role="status">{msg}</p>
                </>
              ) : (
                <>
                  <h2>Which routes need correction?</h2>
                  <p>
                    Timer running ·{" "}
                    {trial.assisted
                      ? "Kaval suggests " + trial.roots?.join(", ")
                      : "Review the recorded window."}
                  </p>
                  <pre>
                    {JSON.stringify(
                      {
                        logs: trial.logs,
                        changes: trial.changes,
                        spans: trial.spans,
                        metrics: trial.metrics,
                      },
                      null,
                      2,
                    )}
                  </pre>
                  <div className="rl-actions">
                    {[...trial.services, "checkout, issuance", "Pass"].map(
                      (k) => (
                        <button
                          className="rl-btn"
                          key={k}
                          disabled={trial.wrong.includes(k)}
                          onClick={async () => {
                            try {
                              const r = await api("answer", v.site, {
                                trial: trial.trial,
                                guess: k,
                              });
                              if (r.retry) {
                                set({ ...trial, wrong: r.wrong });
                                return;
                              }
                              message(
                                (r.correct ? "Correct" : "Miss") +
                                  " · " +
                                  (r.ms / 1000).toFixed(1) +
                                  " s",
                              );
                              set(undefined);
                            } catch (e) {
                              message(String(e));
                              set(undefined);
                            }
                          }}
                        >
                          {k}
                        </button>
                      ),
                    )}
                  </div>
                  {trial.wrong.length > 0 && (
                    <p role="status">
                      Try another route. Wrong actions · {trial.wrong.length}
                    </p>
                  )}
                </>
              )}
            </section>
          </dialog>
        )}
        <p role="status">{msg}</p>
        <h3>Recorded sessions · {v.trials.length}</h3>
        {[false, true].map((assisted) => {
          const rows = v.trials.filter((row) => row.assisted === assisted);
          const hits = rows.filter((row) => row.correct);
          if (!rows.length) return null;
          return (
            <p key={String(assisted)}>
              <b>{assisted ? "Assisted" : "Unassisted"}</b> · {hits.length}/
              {rows.length} correct ·{" "}
              {rows.filter((r) => r.wrong?.length).length} wrong first moves ·{" "}
              {rows.length - hits.length} misses ·{" "}
              {hits.length
                ? (
                    hits.reduce((sum, r) => sum + r.ms, 0) /
                    hits.length /
                    1000
                  ).toFixed(1) + " s mean to correct action"
                : "No correct answers"}
            </p>
          );
        })}
        {v.trials
          .slice()
          .reverse()
          .map((r) => (
            <p key={r.at}>
              {r.incident} · {r.assisted ? "Assisted" : "Unassisted"} ·{" "}
              {r.guess} · {(r.ms / 1000).toFixed(1)}s ·{" "}
              {r.correct ? "Matched" : "Miss"} · Wrong actions{" "}
              {r.wrong?.join(", ") || "none"}
            </p>
          ))}
      </Panel>
      <Panel title="Same-window baselines">
        <p>
          Most recent change · <b>{t.latest}</b>
        </p>
        <p>
          Kaval rules · <b>{d.roots.join(", ") || "Inconclusive"}</b>
        </p>
        <p>
          Gemini with logs · <b>{c?.raw || "Not run"}</b>
        </p>
        <p>
          Kaval with Gemini ·{" "}
          <b>
            {c?.review?.mode === "gemini"
              ? c.review.top?.service || "Inconclusive"
              : c
                ? "Unavailable"
                : "Not run"}
          </b>
        </p>
        {c?.review?.mode === "gemini" && (
          <>
            <p>{c.review.top?.summary}</p>
            {c.review.claims.map((claim, i) => (
              <p key={i}>
                {claim.verified ? claim.evidence_ids.join(", ") : "Unverified"}{" "}
                · {claim.text}
              </p>
            ))}
          </>
        )}
        <p>
          {v.ai
            ? "This sends the test logs and selected evidence to Gemini."
            : "Set GEMINI_API_KEY before launch to enable the optional AI comparison. Offline diagnosis uses local rules."}
        </p>
        {write && v.ai && (
          <button className="rl-btn" onClick={() => command("compare")}>
            Compare with Gemini
          </button>
        )}
      </Panel>
    </div>
  );
}

function Overview({
  v,
  command,
  write,
  tab,
  history,
}: {
  v: View;
  command: Command;
  write: boolean;
  tab: (i: number) => void;
  history: (run: string) => void;
}) {
  const s = v.site!,
    t = v.ticket,
    d = t?.diagnosis;
  const [profile, choose] = useState("payment");
  const first = t?.site.attempts.find((a) => !a.policy);
  const baseline = v.baseline;
  const prev = s.previous;
  const matching = v.history.filter(
    (h) =>
      h.id !== t?.id && h.roots?.length && h.roots.join() === d?.roots.join(),
  );
  const routes = d?.roots ?? [];
  return (
    <div className="rl-grid">
      <div className="rl-stack">
        {t && (
          <Panel
            title={
              t.verified
                ? "Checkout verified"
                : t.applied
                  ? "Change applied"
                  : d?.confirmed
                    ? "Payment route mismatch"
                    : d || t.gap
                      ? "Manual investigation needed"
                      : "Correlating evidence"
            }
            extra={<code>{first?.ref}</code>}
          >
            {d ? (
              <>
                <p>
                  {d.confirmed
                    ? "The provider responded to health checks. Probes for " +
                      routes.join(" and ") +
                      " received HTTP 404 on the newly configured " +
                      (routes.length === 1 ? "route." : "routes.")
                    : "The checks do not isolate a safe rollback. Assign the incident for review."}
                </p>
                <div className="rl-diff">
                  {routes.map((k) => (
                    <div key={k}>
                      <strong>{k}</strong>
                      <code className="rl-bad">{s.failed?.routes[k]}</code>
                      <ArrowRight size={15} />
                      <code className="rl-ok">{prev?.routes[k]}</code>
                    </div>
                  ))}
                </div>
                <div className="rl-row">
                  <small>
                    Rules · {Math.round(100 * d.verdict.confidence)}% confidence
                  </small>
                  <button className="rl-link" onClick={() => tab(1)}>
                    Inspect evidence <ChevronRight size={15} />
                  </button>
                </div>
              </>
            ) : (
              <p>
                {t.gap
                  ? "Missing a matching release or repeated health checks. Assign an engineer from Activity. No automatic repair is available."
                  : "Collecting the request trace and consecutive health checks…"}
              </p>
            )}
            {t.applied && (
              <div className="rl-callout">
                <b>
                  {t.verified
                    ? "Policy issued · " + t.receipt
                    : v.ready
                      ? "Retry the original quote on Atlas"
                      : "Waiting for three healthy checks"}
                </b>
                <p>
                  {t.verified
                    ? s.protected
                      ? "The corrected release is active."
                      : "A repeat submission returns the same receipt. Review the permanent correction next."
                    : "Kaval will confirm the purchase when the original quote succeeds."}
                </p>
                {t.health && (
                  <div className="rl-row">
                    <small>Failed checks before and after rollback</small>
                    <code>
                      <span className="rl-bad">
                        {t.health.before}/{t.health.n}
                      </span>{" "}
                      →{" "}
                      <span className="rl-ok">
                        {t.health.after}/{t.health.n}
                      </span>
                    </code>
                  </div>
                )}
              </div>
            )}
          </Panel>
        )}
        <Monitor s={s} />
        {t && (
          <Panel title="Customer impact" extra={<small>Test data</small>}>
            <div className="rl-stats">
              {[
                [v.impact?.failed, "Failed attempts"],
                [v.impact?.quotes, "Quotes affected"],
                [v.impact?.recovered, "Recovered"],
                [money(v.impact?.risk || 0), "Value at risk"],
              ].map(([value, label]) => (
                <div key={label}>
                  <b>{value}</b>
                  <small>{label}</small>
                </div>
              ))}
            </div>
            <p>
              Each affected quote counts once. Value at risk excludes recovered
              purchases and is an estimate.
            </p>
          </Panel>
        )}
        {!t && (
          <Panel title="Connected services" extra={<Radio size={17} />}>
            <div className="rl-path">
              <span>Atlas Travel</span>
              <ArrowRight size={16} />
              <span>Checkout</span>
              <ArrowRight size={16} />
              <span>Payment</span>
              <ArrowRight size={16} />
              <span>Issuance</span>
            </div>
            <p>
              Each failed purchase carries a support reference. Kaval links that
              request to its trace and configuration history.
            </p>
          </Panel>
        )}
      </div>
      <div className="rl-stack">
        {!t ? (
          <Panel
            title={s.failed ? "Awaiting purchase" : "Release control"}
            extra={<GitBranch size={18} />}
          >
            {s.failed ? (
              <>
                <p>
                  The release is active. Try buying a policy on Atlas. The
                  failed request will open an incident here automatically.
                </p>
                <a
                  className="rl-btn primary"
                  href={v.shop}
                  target="_blank"
                  rel="noreferrer"
                >
                  Go to Atlas <ArrowUpRight size={16} />
                </a>
              </>
            ) : (
              <>
                <p>
                  Open a quote on Atlas, then publish a test release. Changes
                  affect this local site only.
                </p>
                <label>
                  Release scenario
                  <select
                    value={profile}
                    disabled={!write}
                    onChange={(e) => choose(e.target.value)}
                  >
                    <option value="payment">Wrong payment route</option>
                    <option value="policy">Wrong policy route</option>
                    <option value="both">Two independent failures</option>
                    <option value="blind">Blind drill · unseen change</option>
                  </select>
                </label>
                <button
                  className="rl-btn primary"
                  disabled={!write || baseline < 24 || !v.ready}
                  onClick={() => command("publish", profile)}
                >
                  <GitBranch size={16} />
                  {baseline < 24
                    ? "Collecting baseline · " + baseline + "/24"
                    : "Publish test release"}
                </button>
                <small>
                  {write
                    ? "The storefront will also receive an unrelated label change."
                    : "Only an approver can publish a test release."}
                </small>
              </>
            )}
          </Panel>
        ) : (
          <>
            <Panel
              title={
                t.verified
                  ? "Release assurance"
                  : t.applied
                    ? "Recovery check"
                    : "Repair decision"
              }
              extra={<ShieldCheck size={19} />}
            >
              {!t.applied ? (
                <>
                  <p>
                    {t.denied
                      ? "Rollback blocked. The current configuration is unchanged."
                      : t.expired
                        ? "This proposal expired. Start a new rehearsal for a fresh review."
                        : t.gap
                          ? "Insufficient evidence to change a release."
                          : !d
                            ? "Investigation is running."
                            : d.confirmed
                              ? "Check the previous routes without charging a card, then restore the verified settings on Atlas."
                              : "No safe change to apply."}
                  </p>
                  {prev && (
                    <div className="rl-diff">
                      <div>
                        <code>{s.active.version}</code>
                        <ArrowRight size={14} />
                        <code className="rl-ok">{prev.version}</code>
                      </div>
                    </div>
                  )}
                  {write &&
                    d?.confirmed &&
                    !t.expired &&
                    (t.denied ? (
                      <button
                        className="rl-btn"
                        onClick={() => command("reopen")}
                      >
                        Reopen decision
                      </button>
                    ) : (
                      <div className="rl-row">
                        <button
                          className="rl-btn primary"
                          onClick={() => command("restore")}
                        >
                          Approve and apply
                        </button>
                        <button
                          className="rl-btn"
                          onClick={() => command("block")}
                        >
                          Block
                        </button>
                      </div>
                    ))}
                  {!write && <p>Approver access required to make changes.</p>}
                </>
              ) : t.verified ? (
                <>
                  <p>
                    {s.blocked
                      ? "The original faulty release was blocked."
                      : s.protected
                        ? "The reviewed revision is running. Test the release check."
                        : "The service is restored. Test and review the permanent source change."}
                  </p>
                  <button className="rl-btn primary" onClick={() => tab(2)}>
                    Review correction <GitCompareArrows size={16} />
                  </button>
                </>
              ) : (
                <>
                  <p>
                    Verify the retry in the same tab. The quote and selected
                    cover are saved there.
                  </p>
                  <code>Applied {clock(t.applied)} UTC</code>
                </>
              )}
            </Panel>
            <Notes t={t} command={command} />
            {matching.length > 0 && (
              <Panel title="Similar incidents">
                {matching.slice(0, 4).map((m) => (
                  <p key={m.id}>
                    <button className="rl-link" onClick={() => history(m.run)}>
                      {m.id}
                    </button>{" "}
                    · {m.verified ? "Verified" : "Unverified"} ·{" "}
                    {m.owner || "Unassigned"}
                  </p>
                ))}
              </Panel>
            )}
          </>
        )}
        <Panel
          title="Environment"
          extra={<span className="rl-kicker">Local</span>}
        >
          <div className="rl-line">
            <span>Insurer</span>
            <b>Atlas Travel</b>
          </div>
          <div className="rl-line">
            <span>Release</span>
            <code>{s.active.version}</code>
          </div>
          <div className="rl-line">
            <span>Session</span>
            <code>{s.run}</code>
          </div>
          <div className="rl-line">
            <span>Access</span>
            <b>{v.me.role}</b>
          </div>
          <small>
            {write
              ? "Allowed on Atlas · Publish test releases, restore verified routes and approve a tested correction."
              : "Read-only release access. You can inspect evidence and recorded outcomes."}
          </small>
        </Panel>
      </div>
    </div>
  );
}
export default function Recovery() {
  const [v, set] = useState<View>(),
    [error, fail] = useState(""),
    [tab, show] = useState(0),
    [busy, doing] = useState(""),
    [hint, note] = useState(""),
    [saved, select] = useState("");
  const seq = useRef(0);
  useEffect(() => {
    let gone = false,
      running = false;
    const poll = async () => {
      if (busy || running) return;
      running = true;
      const tick = ++seq.current;
      try {
        const data = await api("view", undefined, undefined, saved);
        if (!gone && tick === seq.current) {
          set(data);
          fail("");
        }
      } catch (e) {
        if (!gone) {
          const m = (e as Error).message;
          fail(m);
          if (m === "Sign in") set(undefined);
        }
      } finally {
        running = false;
      }
    };
    void poll();
    const timer = setInterval(poll, 1400);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [saved, busy]);
  if (!v)
    return (
      <main className="rl">
        <Login error={error} />
      </main>
    );
  const t = v.ticket,
    s = v.site;
  const write = v.active && v.online && v.me.role === "approver" && !saved;
  const history = (run: string) => {
    select(run);
    show(0);
    note("");
  };
  const command: Command = async (op, input) => {
    if (busy) return false;
    if (
      op === "reset" &&
      !confirm(
        "Archive this rehearsal and restore the starting release? Past incidents and receipts will remain available.",
      )
    )
      return false;
    seq.current++;
    doing(op);
    note("");
    try {
      const result = await api(op, s, input);
      if (op === "lookup") {
        select(result.active ? "" : result.site.run);
        show(result.ticket?.diagnosis ? 1 : 3);
      }
      set(result);
      if (op === "reset") show(0);
      return true;
    } catch (e) {
      note((e as Error).message);
      return false;
    } finally {
      doing("");
    }
  };
  const state =
    !v.online && !saved
      ? "Disconnected"
      : saved
        ? "Recorded incident"
        : t?.verified
          ? "Checkout verified"
          : t?.applied
            ? "Checking recovery"
            : t?.denied
              ? "Repair blocked"
              : t?.expired || t?.gap
                ? "Needs review"
                : t?.diagnosis?.confirmed
                  ? "Approval needed"
                  : t?.diagnosis
                    ? "Needs review"
                    : t
                      ? "Investigating"
                      : s?.failed
                        ? "Release active"
                        : v.ready
                          ? "Monitoring"
                          : "Warming up";
  return (
    <main className="rl">
      <header className="rl-top">
        <div className="rl-wrap rl-row">
          <Brand />
          <span className="rl-slash">/</span>
          <Link href="/workspace">Workspace</Link>
          <ChevronRight size={15} />
          <b>Recovery lab</b>
          <div className="rl-spacer" />
          <span className="rl-user">
            {v.me.name} · {v.me.role}
          </span>
          <button
            aria-label="Sign out"
            className="rl-icon"
            onClick={async () => {
              await fetch("/api/auth/logout", { method: "POST" });
              location.reload();
            }}
          >
            <LogOut size={17} />
          </button>
        </div>
      </header>
      <div className="rl-wrap rl-body">
        <div className="rl-row rl-intro">
          <div>
            <div className="rl-kicker">
              <Activity size={16} /> Insurance · {t?.id || "Live monitor"}
            </div>
            <h1>{t ? "Checkout incident" : "Atlas Travel"}</h1>
          </div>
          <div className="rl-actions">
            <form
              className="rl-search"
              onSubmit={async (e) => {
                e.preventDefault();
                const form = e.currentTarget;
                if (
                  await command("lookup", String(new FormData(form).get("ref")))
                )
                  form.reset();
              }}
            >
              <input
                name="ref"
                required
                aria-label="Find support reference"
                placeholder="Find REQ-…"
                maxLength={32}
              />
              <button
                className="rl-icon"
                disabled={!!busy}
                aria-label="Look up request"
              >
                <Search size={15} />
              </button>
            </form>
            <label className="rl-choice">
              <History size={16} />
              <select
                aria-label="Incident history"
                value={saved}
                disabled={!!busy}
                onChange={(e) => history(e.target.value)}
              >
                <option value="">Live session</option>
                {v.history.map((h) => (
                  <option value={h.run} key={h.run}>
                    {h.sample ? "Recorded drill · " : ""}
                    {h.id} · {clock(h.at)}
                  </option>
                ))}
              </select>
            </label>
            {write && s && (
              <button
                className="rl-icon"
                aria-label="New rehearsal"
                title="Archive and start a new rehearsal"
                disabled={!!busy}
                onClick={() => command("reset")}
              >
                <RotateCcw size={17} />
              </button>
            )}
            <a
              className="rl-btn"
              target="_blank"
              rel="noreferrer"
              href={v.shop}
            >
              Open Atlas <ArrowUpRight size={16} />
            </a>
          </div>
        </div>
        <div className="rl-row rl-metadata">
          <span
            className={
              "rl-state " +
              (saved
                ? "saved"
                : (t && !t.verified) || (s?.failed && !s.repaired)
                  ? "warn"
                  : "")
            }
          >
            <i />
            {state}
          </span>
          {t ? (
            <>
              <span>{t.owner || "Unassigned"}</span>
              <span>
                <Clock3 size={14} /> {clock(t.opened)} UTC
              </span>
              {t.report && (
                <button
                  className="rl-link"
                  onClick={() => download(t.id + ".md", t.report!)}
                >
                  <Download size={15} /> Postmortem
                </button>
              )}
            </>
          ) : (
            <span>Local insurance site · Test transactions</span>
          )}
        </div>
        {(hint || error || v.fault) && (
          <p className="rl-alert" role="alert">
            <TriangleAlert size={18} /> {hint || error || v.fault}
          </p>
        )}
        {busy && (
          <div className="rl-working" role="status">
            {busy === "prepare"
              ? "Preparing Git diff and testing both revisions…"
              : busy === "compare"
                ? "Comparing the recorded window…"
                : "Updating the local workspace…"}
          </div>
        )}
        {s && (
          <fieldset disabled={!!busy} className="rl-content">
            <div className="rl-track">
              {[
                "Connected",
                "Incident",
                "Diagnosis",
                "Applied",
                "Verified",
                "Protected",
              ].map((label, i) => {
                const done = [
                  v.online || saved,
                  t,
                  t?.diagnosis,
                  t?.applied,
                  t?.verified,
                  s.blocked,
                ][i];
                return (
                  <span key={label} className={done ? "complete" : ""}>
                    <b>{done ? <Check size={13} /> : i + 1}</b>
                    {label}
                  </span>
                );
              })}
            </div>
            {t && (
              <nav className="rl-tabs" aria-label="Incident views">
                {tabs.map((label, i) => (
                  <button
                    key={label}
                    disabled={!!(i !== 0 && i !== 3 && !t.diagnosis)}
                    aria-current={tab === i ? "page" : undefined}
                    onClick={() => show(i)}
                  >
                    {label}
                  </button>
                ))}
              </nav>
            )}
            {(!tab || !t) && (
              <Overview
                v={v}
                command={command}
                write={write}
                tab={show}
                history={history}
              />
            )}
            {t && tab === 1 && t.diagnosis && <Evidence t={t} />}
            {t && tab === 2 && (
              <Release t={t} command={command} write={write} />
            )}
            {t && tab === 3 && (
              <Notes
                t={t}
                command={command}
                full
                editable={v.active && !saved}
              />
            )}
            {t && tab === 4 && t.diagnosis && (
              <Evaluation
                v={v}
                command={command}
                key={t.run}
                write={
                  v.me.role === "approver" &&
                  !v.history.find((h) => h.run === t.run)?.sample
                }
              />
            )}
          </fieldset>
        )}
        <div className="rl-foot">
          <ClipboardList size={15} /> Local rehearsal · Changes are confined to
          the Atlas test site.
        </div>
      </div>
    </main>
  );
}
