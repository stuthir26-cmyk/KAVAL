"use client";
import { useEffect, useState, useRef } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronRight,
  Clock3,
  Download,
  GitPullRequest,
  LockKeyhole,
  Radio,
  RotateCcw,
  ShieldCheck,
  Ticket,
  TimerReset,
} from "lucide-react";
import type { NightView } from "../../../../lab/ticketing/monitor";
import type { Person } from "@/lib/live/auth";
import Brand from "@/components/Brand";
import { Login } from "../Login";
import "../lab.css";
import "./tickets.css";

type View = NightView & { me: Person };
const clock = (ts: number) => new Date(ts).toISOString().slice(11, 19);
const steps = ["Detection", "Approval", "Recovery", "Correction", "Release"];
async function request(
  op: string,
  view?: View,
  input?: unknown,
): Promise<View> {
  const r = await fetch("/api/recovery?app=night", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      op,
      run: view?.state.run,
      version: view?.state.active.version,
      input,
    }),
  });
  if (r.status === 401) throw Error("Sign in");
  const json = await r.json();
  if (!r.ok) throw Error(json.error || "Request failed");
  return json;
}
function report(v: View) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(v, null, 2)], { type: "application/json" }),
  );
  a.download = (v.incident || v.state.run) + "-night-shift.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export default function Tickets() {
  const [v, set] = useState<View>(),
    [err, fail] = useState(""),
    [offline, lost] = useState(""),
    [busy, wait] = useState(""),
    [duration, type] = useState("3"),
    [alternate, change] = useState("7");
  const seq = useRef(0),
    locked = useRef(false);
  useEffect(() => {
    let stopped = false,
      reading = false;
    async function poll() {
      if (locked.current || reading) return;
      const stamp = seq.current;
      reading = true;
      try {
        const next = await request("view");
        if (!stopped && stamp === seq.current) {
          set(next);
          lost("");
        }
      } catch (e) {
        if (!stopped && stamp === seq.current) {
          const message = (e as Error).message;
          lost(message);
          if (message === "Sign in") set(undefined);
        }
      } finally {
        reading = false;
      }
    }
    void poll();
    const timer = setInterval(poll, 1200);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);
  async function act(op: string, input?: unknown) {
    if (!v || locked.current) return;
    if (
      op === "reset" &&
      !confirm("Archive this run and clear the demo inventory?")
    )
      return;
    locked.current = true;
    seq.current++;
    fail("");
    wait(op);
    try {
      const next = await request(op, v, input);
      set(next);
      if (op === "publish" && !v.state.released)
        change(next.state.active.seconds === 7 ? "9" : "7");
      if (op === "release") type("13");
      if (op === "reset") {
        type("3");
        change("7");
      }
    } catch (e) {
      fail((e as Error).message);
    } finally {
      locked.current = false;
      wait("");
    }
  }
  if (!v)
    return (
      <main className="rl">
        <Login error={offline} />
      </main>
    );
  const { state: s, proposal: p, first, verified, review, incident } = v;
  const disabled = !!busy || !!offline || v.me.role !== "approver";
  const stage = s.released
    ? 5
    : review
      ? 4
      : verified
        ? 3
        : s.restored
          ? 2
          : incident
            ? 1
            : 0;
  const label = !s.paired
    ? "Connect the box office"
    : s.released
      ? "Release protected"
      : verified
        ? "Service restored"
        : s.restored
          ? "Verify recovery"
          : first
            ? "Reservations expiring early"
            : s.failed
              ? "Monitoring checkout"
              : "Ready for a rehearsal";
  const hasExpiry = s.attempts.some((a) => a.outcome === "expired");
  function action(op: string, name: string, input?: unknown, primary = true) {
    return (
      <button
        disabled={disabled}
        className={"rl-btn" + (primary ? " primary" : "")}
        onClick={() => act(op, input)}
      >
        {busy === op ? "Working…" : name}
        <ChevronRight size={16} />
      </button>
    );
  }
  function publisher() {
    return (
      <div className="ns-controls">
        <label>
          Hold duration{" "}
          <input
            aria-label="Hold duration in seconds"
            type="number"
            min={1}
            max={900}
            value={duration}
            onChange={(e) => type(e.target.value)}
          />{" "}
          s
        </label>
        {action(
          "publish",
          s.released ? "Publish release" : "Publish test release",
          { seconds: Number(duration) },
        )}
      </div>
    );
  }
  return (
    <main className="rl ns">
      <header className="rl-top">
        <div className="rl-wrap rl-row">
          <Brand />
          <span className="rl-slash">/</span>
          <Link href="/recovery">
            <ArrowLeft size={15} /> Atlas Travel
          </Link>
          <div className="rl-spacer" />
          <span className="rl-user">
            {v.me.name} · {v.me.role}
          </span>
          <button
            className="rl-icon"
            title="Export audit record"
            aria-label="Export audit record"
            onClick={() => report(v)}
          >
            <Download size={17} />
          </button>
          <button
            className="rl-icon"
            disabled={disabled}
            aria-label="New rehearsal"
            title="New rehearsal"
            onClick={() => act("reset")}
          >
            <RotateCcw size={17} />
          </button>
        </div>
      </header>
      <div className="rl-wrap rl-body">
        <div className="ns-intro">
          <div>
            <div className="rl-kicker">
              <Ticket size={15} /> Recovery lab &nbsp; / &nbsp; Ticketing
            </div>
            <h1>Night Shift</h1>
            <div className="ns-sub">
              <span className={offline ? "ns-red" : "ns-live"}>
                <Radio size={15} />
                {offline
                  ? "Disconnected"
                  : s.paired
                    ? "Monitoring"
                    : "Awaiting connection"}
              </span>
              <code>{s.active.version}</code>
              <span>{s.active.seconds}s holds</span>
            </div>
          </div>
          <a className="rl-btn" href={v.shop} target="_blank" rel="noreferrer">
            Open box office <ArrowUpRight size={16} />
          </a>
        </div>
        <ol className="ns-steps">
          {steps.map((name, i) => (
            <li
              key={name}
              className={i < stage ? "done" : i === stage ? "current" : ""}
              aria-current={i === stage ? "step" : undefined}
            >
              <span>{i < stage ? <Check size={14} /> : "0" + (i + 1)}</span>
              {name}
            </li>
          ))}
        </ol>
        {v.me.role !== "approver" && (
          <p className="ns-message">
            Observer session · Sign in as an operator to approve changes.
          </p>
        )}
        {(offline || err) && (
          <div className="ns-message" role="alert">
            {offline || err}
          </div>
        )}
        <div className="ns-grid">
          <div className="ns-col">
            <section className="rl-card ns-hero">
              <div className="ns-sub">
                <span className={stage === 1 ? "ns-red" : "ns-live"}>
                  <Activity size={15} />
                  {incident || "Live session"}
                </span>
                <code>{s.run}</code>
              </div>
              <h2 aria-live="polite">{label}</h2>
              {!s.paired ? (
                <>
                  <p>
                    Register the local booking service. Kaval can read hold
                    times, request IDs and release history. An engineer must
                    grant each repair separately.
                  </p>
                  <div className="ns-target">
                    <LockKeyhole size={16} />
                    <code>{v.shop}</code> · Read only
                  </div>
                  {action("pair", "Connect Night Shift")}
                </>
              ) : !s.failed ? (
                <>
                  <p>
                    Publish a short hold and try buying a ticket at the box
                    office. The current release allows five minutes. The minimum
                    safe window is 30 seconds.
                  </p>
                  {publisher()}
                </>
              ) : !first ? (
                <>
                  <p>
                    {hasExpiry
                      ? "A seat expired, but the release and timing do not support a repair. Keep investigating or start a new rehearsal."
                      : s.active.seconds < 30
                        ? "Hold B12 in the box office, wait for the timer to expire, then confirm. Kaval will match the failure to this release."
                        : "The current duration is within policy. A healthy purchase needs no repair."}
                  </p>
                  <a
                    className="rl-btn"
                    href={v.shop}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Try a booking <ArrowUpRight size={15} />
                  </a>
                </>
              ) : p ? (
                <>
                  <p>
                    Checkout took{" "}
                    {((first.at - first.created) / 1000).toFixed(1)}s. The seat
                    was released after {p.from}s. The previous {p.to}s window
                    would have covered this purchase.
                  </p>
                  <div className="ns-change">
                    <TimerReset size={22} />
                    <div>
                      <small>New reservations only</small>
                      <strong>
                        {p.from}s → {p.to}s
                      </strong>
                    </div>
                    <span>
                      Keep seat assignments
                      <br />
                      and entrance label
                    </span>
                  </div>
                  {s.grant ? (
                    action("restore", "Approve & restore", p)
                  ) : (
                    <div className="ns-controls">
                      {action("grant", "Grant one restore", p)}
                      {action("restore", "Test denied write", p, false)}
                    </div>
                  )}
                </>
              ) : !verified ? (
                <>
                  <p>
                    New holds use {s.active.seconds}s. Confirm a separate
                    booking on isolated inventory before preparing any permanent
                    change.
                  </p>
                  {action("verify", "Verify with test booking")}
                </>
              ) : s.released ? (
                <>
                  <p>
                    The reviewed validator is active. Try a different unsafe
                    duration, then confirm a new ticket on the protected
                    release.
                  </p>
                  {publisher()}
                  {s.blocked && (
                    <div className="ns-proof" role="status">
                      <ShieldCheck size={18} />
                      {s.blocked}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <p>
                    Test booking {s.verification?.ref} passed on{" "}
                    {s.restored?.version}. The customer can retry in the
                    original tab. Test bookings never count as customer
                    recoveries.
                  </p>
                  {!review ? (
                    <div className="ns-controls">
                      <label>
                        Second unsafe hold{" "}
                        <input
                          aria-label="Second unsafe hold"
                          type="number"
                          min={1}
                          max={29}
                          value={alternate}
                          onChange={(e) => change(e.target.value)}
                        />{" "}
                        s
                      </label>
                      {action("prepare", "Prepare correction", {
                        alternate: Number(alternate),
                      })}
                    </div>
                  ) : (
                    <a href="#review" className="rl-btn">
                      Inspect source changes <ChevronRight size={16} />
                    </a>
                  )}
                </>
              )}
            </section>
            {first && (
              <section className="rl-card">
                <div className="rl-row">
                  <h2>Failure evidence</h2>
                  <code>{first.ref}</code>
                </div>
                <div className="ns-times">
                  {[
                    ["Seat held", first.created],
                    ["Hold expired", first.expires],
                    ["Confirm failed", first.at],
                  ].map(([name, t]) => (
                    <div key={name}>
                      <small>{name}</small>
                      <strong>{clock(Number(t))}</strong>
                    </div>
                  ))}
                </div>
                <p>
                  UTC · Seat {first.seat} · {first.booking} · {first.version}
                </p>
                <div className="ns-proof">
                  <ShieldCheck size={16} />
                  Preserved · {s.active.label}
                </div>
              </section>
            )}
            {review && (
              <section className="rl-card ns-review" id="review">
                <div className="rl-row">
                  <h2>Release review</h2>
                  <GitPullRequest size={18} />
                </div>
                <p>{review.origin} · Local diff</p>
                {v.draft && (
                  <a
                    className="rl-btn"
                    target="_blank"
                    rel="noreferrer"
                    href={v.draft.url}
                  >
                    {v.draft.sameRun
                      ? "GitHub draft"
                      : "Matching rehearsal draft"}{" "}
                    #{v.draft.number}
                    <ArrowUpRight size={15} />
                  </a>
                )}
                <code>
                  {review.base} → {review.head}
                </code>
                <pre>
                  {review.diff
                    .split("\n")
                    .filter(
                      (l) =>
                        !l.startsWith("index ") && !l.startsWith("diff --git"),
                    )
                    .map((l, i) => (
                      <span
                        key={i}
                        className={
                          l.startsWith("+")
                            ? "ns-live"
                            : l.startsWith("-")
                              ? "ns-red"
                              : ""
                        }
                      >
                        {l + "\n"}
                      </span>
                    ))}
                </pre>
                <div className="ns-checks">
                  <b>Same inputs</b>
                  <b>Before</b>
                  <b>After</b>
                </div>
                {review.green.map((test, i) => (
                  <div className="ns-checks" key={test.name}>
                    <span>{test.name}</span>
                    {[review.red[i], test].map((x, j) => (
                      <code key={j} className={x.pass ? "ns-live" : "ns-red"}>
                        {x.pass ? "Pass" : "Fail"}
                      </code>
                    ))}
                  </div>
                ))}
                {!s.released && (
                  <>
                    <p>
                      Approval reruns the checks and activates this revision on
                      the local service only.
                    </p>
                    <div className="ns-controls">
                      {review.ready &&
                        action("release", "Approve local release", {
                          head: review.head,
                          at: review.at,
                        })}
                      {action(
                        "prepare",
                        "Retest",
                        { alternate: review.fixture.alternate },
                        false,
                      )}
                    </div>
                  </>
                )}
              </section>
            )}
            <section className="rl-card">
              <div className="rl-row">
                <h2>Customer recovery</h2>
                <span className="ns-sub">
                  {v.outcomes.filter((o) => o.ticket).length} /{" "}
                  {v.outcomes.length} complete
                </span>
              </div>
              {!v.outcomes.length ? (
                <p>No failed bookings in this session.</p>
              ) : (
                v.outcomes.map((o) => (
                  <div className="ns-row" key={o.booking}>
                    <div>
                      <b>
                        {o.seat}
                        {o.finalSeat && o.seat !== o.finalSeat
                          ? " → " + o.finalSeat
                          : ""}
                      </b>{" "}
                      <code>{o.booking}</code>
                    </div>
                    <span className={o.ticket ? "ns-live" : ""}>
                      {o.status} {o.ticket}
                    </span>
                  </div>
                ))
              )}
            </section>
          </div>
          <aside className="ns-col">
            <section className="rl-card">
              <div className="rl-row">
                <h2>Repair access</h2>
                <LockKeyhole size={16} />
              </div>
              <p>
                {s.grant
                  ? "One restore granted"
                  : s.restored
                    ? "Grant consumed · read only"
                    : s.paired
                      ? "Monitoring only"
                      : "Disconnected"}
              </p>
              <div className="ns-row">
                Duration <code>{s.active.seconds}s</code>
              </div>
              <div className="ns-row">
                Seat ownership <code>Protected</code>
              </div>
              <div className="ns-row">
                Source release{" "}
                <code>{s.released ? "Approved" : "Manual review"}</code>
              </div>
            </section>
            <section className="rl-card">
              <div className="rl-row">
                <h2>Activity</h2>
                <Clock3 size={17} />
              </div>
              {!s.audit.length && (
                <p>Decisions and checkout events appear here.</p>
              )}
              <div className="ns-log">
                {s.audit
                  .slice()
                  .reverse()
                  .map((a, i) => (
                    <div key={s.audit.length - i}>
                      <small>
                        {clock(a.at)} UTC · {a.actor}
                      </small>
                      <div>{a.action}</div>
                    </div>
                  ))}
              </div>
            </section>
            {!!v.history.length && (
              <section className="rl-card">
                <h2>Past rehearsals</h2>
                {v.history.map((h) => (
                  <div className="ns-row" key={h.run}>
                    <code>{h.incident || h.run}</code>
                    <span>
                      {h.released
                        ? "Released"
                        : h.verified
                          ? "Restored"
                          : "Archived"}
                    </span>
                  </div>
                ))}
              </section>
            )}
          </aside>
        </div>
      </div>
    </main>
  );
}
