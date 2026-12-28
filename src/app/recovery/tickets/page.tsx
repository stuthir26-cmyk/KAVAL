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
  LogOut,
  Columns2,
  PanelRightClose,
  CircleCheck,
  ChevronDown,
} from "lucide-react";
import type { NightView } from "../../../../lab/ticketing/monitor";
import type { Person } from "@/lib/live/auth";
import Brand from "@/components/Brand";
import { Login } from "../Login";
import { CheckoutEvidence, RecoveryStrip } from "./Evidence";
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
  const [split, splitView] = useState(true);
  const [mobileShop, showShop] = useState(false);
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
      if (op === "rehearse")
        change(next.state.active.seconds === 7 ? "9" : "7");
      if (op === "release") {
        type("13");
        window.scrollTo({ top: 0 });
      }
      if (op === "prepare")
        requestAnimationFrame(() =>
          document.getElementById("review")?.scrollIntoView({ block: "start" }),
        );
      if (op === "reset") {
        showShop(false);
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
  if (!v && !offline)
    return (
      <main className="rl ns-loading" aria-busy="true">
        <Brand />
        <span>Connecting to the recovery lab…</span>
      </main>
    );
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
  const open = v.outcomes.filter((o) => !o.ticket).length;
  const passes = review?.green.filter((t) => t.pass).length;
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
            max={s.released ? 900 : 29}
            value={duration}
            onChange={(e) => type(e.target.value)}
          />{" "}
          s
        </label>
        {action(
          s.released ? "publish" : "rehearse",
          s.released ? "Publish release" : "Publish test release",
          { seconds: Number(duration) },
        )}
      </div>
    );
  }
  return (
    <main
      className={
        "rl ns" +
        (split ? " ns-split" : "") +
        (mobileShop ? " ns-shop-active" : "")
      }
    >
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
          <button
            className="rl-icon"
            aria-label="Sign out"
            title="Sign out"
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
          <div className="ns-tools">
            <button
              className="rl-btn ns-switch"
              aria-pressed={split}
              onClick={() => splitView((prev) => !prev)}
            >
              {split ? <PanelRightClose size={16} /> : <Columns2 size={16} />}{" "}
              {split ? "Hide checkout" : "Split view"}
            </button>
            <a
              className="rl-btn"
              href={v.shop}
              target="_blank"
              rel="noreferrer"
            >
              Open box office <ArrowUpRight size={16} />
            </a>
          </div>
        </div>
        <div className="ns-mobile-tabs" role="group" aria-label="Live views">
          <button aria-pressed={!mobileShop} onClick={() => showShop(false)}>
            <Activity size={15} /> Kaval {first && !s.restored && <i />}
          </button>
          <button aria-pressed={mobileShop} onClick={() => showShop(true)}>
            <Ticket size={15} /> Checkout
          </button>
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
          <div className="ns-operator">
            <div className="ns-col">
              <RecoveryStrip view={v} />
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
                      Connect the booking service to follow a checkout from
                      reservation to receipt. Each repair needs a separate
                      grant.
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
                      Choose a 1–29 second hold for this local rehearsal. Normal
                      releases enforce a 30-second minimum.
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
                    <button
                      className="rl-btn ns-mobile-go"
                      onClick={() => showShop(true)}
                    >
                      Choose a seat <ChevronRight size={16} />
                    </button>
                    {!split && (
                      <a
                        className="rl-btn ns-switch"
                        href={v.shop}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Try a booking <ArrowUpRight size={15} />
                      </a>
                    )}
                  </>
                ) : p ? (
                  <>
                    <p>
                      Seat {first.seat} expired{" "}
                      {((first.at - first.expires) / 1000).toFixed(2)}s before
                      confirmation. Kaval replayed the same delay on both
                      releases.
                    </p>
                    <CheckoutEvidence replay={v.replay} />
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
                    {!v.replay?.verified ? (
                      <p role="alert">
                        The replay was inconclusive. No repair is available.
                      </p>
                    ) : s.grant ? (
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
                      booking on isolated inventory before preparing any
                      permanent change.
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
                      {s.restored?.version}.{" "}
                      {open > 0
                        ? "Retry the booking in the same checkout. This test leaves the customer case open."
                        : "All affected customers have confirmed tickets."}
                    </p>
                    {open > 0 && (
                      <button
                        className="rl-btn ns-mobile-go"
                        onClick={() => showShop(true)}
                      >
                        Retry in checkout <ChevronRight size={16} />
                      </button>
                    )}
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
                <details className="rl-card ns-details">
                  <summary>
                    Failure evidence <code>{first.ref}</code>
                    <ChevronDown size={16} />
                  </summary>
                  {!p && <CheckoutEvidence replay={v.replay} />}
                  <div className="ns-times">
                    {[
                      ["Seat held", first.created],
                      ["Hold expired", first.expires],
                      ["Confirm failed", first.at],
                    ].map(([name, t]) => (
                      <div key={name}>
                        <small>{name}</small>
                        <strong>
                          {new Date(Number(t)).toISOString().slice(11, 23)}
                        </strong>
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
                </details>
              )}
              {review && (
                <section className="rl-card ns-review" id="review">
                  <div className="rl-row">
                    <h2>Release review</h2>
                    <GitPullRequest size={18} />
                  </div>
                  <div className="ns-sub">
                    <span className={review.ready ? "ns-live" : "ns-red"}>
                      <CircleCheck size={16} />
                      {passes}/{review.green.length} checks passed
                    </span>
                    {review.origin}
                  </div>
                  {v.draft && (
                    <a
                      className="rl-btn"
                      target="_blank"
                      rel="noreferrer"
                      href={v.draft.url}
                    >
                      {v.draft.sameRun
                        ? "GitHub review"
                        : "Matching GitHub review"}{" "}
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
                          !l.startsWith("index ") &&
                          !l.startsWith("diff --git"),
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
                        Approval reruns the checks and activates this revision
                        on the local service only.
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
          <section className="ns-window" aria-label="Customer checkout">
            <div className="ns-window-bar">
              <span>
                <Ticket size={15} /> Customer checkout
              </span>
              <span className={offline ? "ns-red" : "ns-live"}>
                {offline ? "Monitor offline" : "Night Shift"}
              </span>
            </div>
            <iframe
              title="Night Shift box office"
              src={v.shop + "/embed"}
              referrerPolicy="no-referrer"
            />
            <button className="ns-back rl-btn" onClick={() => showShop(false)}>
              {incident && !s.restored
                ? "Review incident in Kaval"
                : verified && open === 0
                  ? "See recovery in Kaval"
                  : "Return to Kaval"}{" "}
              <ChevronRight size={16} />
            </button>
          </section>
        </div>
      </div>
    </main>
  );
}
