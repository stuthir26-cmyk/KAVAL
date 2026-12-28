"use client";

// Atlas Travel, a fictional insurer. It knows nothing about Kaval except that it
// reports failed and recovered purchases to it (see /api/atlas/checkout).

import { useCallback, useEffect, useState } from "react";

interface Plan {
  id: string;
  name: string;
  premium: number;
  medical: string;
  baggage: string;
  cancellation: string;
}
interface Status {
  release: string;
  help_label: string;
  healthy: boolean;
  plans: Plan[];
}
type Stage = "select" | "review" | "done";
interface Saved {
  quote: string;
  plan: string;
  stage: Stage;
  failed?: string;
  policy?: string;
}

const KEY = "atlas.quote.v2";
const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const newQuote = () => `Q-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
const DESC: Record<string, string> = {
  essential: "The basics for a short break.",
  explorer: "Extra cover for the unexpected.",
  premier: "Our highest limits, coast to coast.",
};

function Icon({ d, size = 20 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
const I = {
  arrow: "M4 12h16m-6-6 6 6-6 6",
  check: "m4 12 5 5L20 6",
  shield: "m12 2 9 4v6q0 6-9 10-9-4-9-10V6z M8 12l3 3 5-6",
  plane: "m3 5 3-1 6 5 7-3q4-1 2 2l-7 5 1 7-2 1-4-6-4 1-3-2 1-1 3-1Z",
  card: "M2 5h20v14H2zM2 10h20m-17 5h3",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3",
  bag: "M4 7h16v14H4zM9 7V3h6v4M9 11v6m6-6v6",
  heart: "M12 21 3 12C-3 3 9 0 12 7c3-7 15-4 9 5Z",
  back: "M20 12H4m6 6-6-6 6-6",
  alert: "M12 8v5m0 3v.5M12 2a10 10 0 1 0 .01 0",
  clock: "M12 2a10 10 0 1 0 .01 0M12 6v6l4 2",
};

export default function AtlasSite() {
  const [status, setStatus] = useState<Status | null>(null);
  const [s, setS] = useState<Saved | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    try {
      setStatus(await (await fetch("/api/atlas/status", { cache: "no-store" })).json());
    } catch {
      /* keep the last known status */
    }
  }, []);
  useEffect(() => {
    const first = setTimeout(() => {
      try {
        const prior = JSON.parse(localStorage.getItem(KEY) ?? "null") as Saved | null;
        setS(prior ?? { quote: newQuote(), plan: "explorer", stage: "select" });
      } catch {
        setS({ quote: newQuote(), plan: "explorer", stage: "select" });
      }
      refresh();
    }, 0);
    const t = setInterval(refresh, 1500);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [refresh]);
  const update = (next: Saved) => {
    setS(next);
    localStorage.setItem(KEY, JSON.stringify(next));
  };

  if (!status || !s) return <div className="atlas"><p className="atlas-loading">Loading cover…</p></div>;
  const plan = status.plans.find((p) => p.id === s.plan) ?? status.plans[1];

  async function pay() {
    if (busy || !s) return;
    setBusy(true);
    setNotice("");
    try {
      const r = await (await fetch("/api/atlas/checkout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ quote_id: s.quote, plan: s.plan }) })).json();
      if (r.ok) update({ ...s, stage: "done", policy: r.policy, failed: undefined });
      else update({ ...s, failed: r.request_id });
      refresh();
    } catch {
      setNotice("We couldn't reach Atlas. Check your connection and try again.");
    }
    setBusy(false);
  }

  return (
    <div className="atlas">
      <header className="a-head">
        <div className="a-wrap a-row">
          <span className="a-brand">
            <svg viewBox="0 0 46 44" width="34" height="34" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" aria-hidden="true">
              <path d="M5 35 22 6l17 29M16 35l7-12 7 12" />
              <path stroke="#d14b24" d="M34 10l5-3m-2 10h6" />
            </svg>
            Atlas
          </span>
          <span className="a-nav">Travel insurance</span>
          <span className="a-help">
            <span className="a-q" aria-hidden="true">?</span>
            {status.help_label}
          </span>
        </div>
      </header>

      <main className="a-wrap">
        {s.stage === "select" && (
          <>
            <section className="a-hero">
              <div>
                <small className="a-kicker">
                  <Icon d={I.plane} size={16} /> International travel
                </small>
                <h1>
                  Go a little <i>farther.</i>
                </h1>
                <p>From lost bags to a change of plans, take cover that travels with you.</p>
                <div className="a-trip">
                  <b>
                    India <Icon d={I.arrow} size={16} /> Italy
                  </b>
                  <span>7 days</span>
                  <span>1 traveller</span>
                </div>
              </div>
              <div className="a-art">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/atlas/coast.svg" alt="" />
              </div>
            </section>
            <section className="a-picker" aria-labelledby="pick-h">
              <div className="a-row">
                <h2 id="pick-h">Choose your cover</h2>
                <span className="a-muted">One-time premium · taxes included</span>
              </div>
              <div className="a-plans">
                {status.plans.map((p) => (
                  <button key={p.id} className="a-choice" aria-pressed={s.plan === p.id} onClick={() => update({ ...s, plan: p.id })}>
                    <span className="a-row">
                      <strong>{p.name}</strong>
                      {p.id === "explorer" && <em>Popular</em>}
                      <span className="a-radio">{s.plan === p.id && <Icon d={I.check} size={14} />}</span>
                    </span>
                    <span className="a-price">{inr(p.premium)}</span>
                    <span className="a-muted">{DESC[p.id]}</span>
                    <Benefits p={p} />
                  </button>
                ))}
              </div>
              <div className="a-row a-continue">
                <span className="a-muted">
                  <Icon d={I.shield} size={18} /> 24/7 trip assistance with every plan
                </span>
                <button className="a-primary" onClick={() => update({ ...s, stage: "review" })}>
                  Review quote · {inr(plan.premium)} <Icon d={I.arrow} />
                </button>
              </div>
            </section>
          </>
        )}

        {s.stage !== "select" && (
          <>
            <Steps step={s.stage === "done" ? 2 : 1} />
            <div className="a-checkout">
              <section className="a-pay">
                {s.stage === "review" ? (
                  <>
                    {!s.failed && (
                      <button className="a-back" onClick={() => update({ ...s, stage: "select" })}>
                        <Icon d={I.back} size={16} /> Change plan
                      </button>
                    )}
                    <h1>Review &amp; pay</h1>
                    <p className="a-muted">One last step before your Italian getaway.</p>
                    <div className="a-line">
                      <small>Traveller</small>
                      <strong>Riya Sen</strong>
                      <span className="a-muted">Adult · sample profile</span>
                    </div>
                    <div className="a-line">
                      <small>Payment method</small>
                      <span className="a-method">
                        <Icon d={I.card} /> Test card •••• 4242 <em>Sandbox</em>
                      </span>
                    </div>
                    {s.failed && (
                      <div className="a-error" role="alert">
                        <Icon d={I.alert} size={22} />
                        <div>
                          <strong>We couldn’t complete your purchase.</strong>
                          <p>No payment was taken. Your quote is saved.</p>
                          <p>
                            Support reference <b className="a-ref">{s.failed}</b>
                          </p>
                          <p className={status.healthy ? "a-ok" : "a-wait"} aria-live="polite">
                            {status.healthy ? "✓ Checkout is available again. You can retry." : "Our team has been alerted. Keep this page open."}
                          </p>
                        </div>
                      </div>
                    )}
                    <button className="a-primary a-wide" onClick={pay} disabled={busy}>
                      {busy ? "Processing…" : s.failed ? "Retry payment" : `Pay ${inr(plan.premium)}`}
                      {!busy && <Icon d={I.arrow} />}
                    </button>
                    <p className="a-muted a-small">
                      <Icon d={I.lock} size={15} /> Test transaction · no real charge
                    </p>
                    {notice && <p role="alert">{notice}</p>}
                  </>
                ) : (
                  <>
                    <div className="a-tick">
                      <Icon d={I.check} size={30} />
                    </div>
                    <h1>You’re all set.</h1>
                    <p className="a-muted">Your test policy for Italy is confirmed. Enjoy the journey, Riya.</p>
                    <div className="a-line">
                      <small>Policy number</small>
                      <strong className="a-policy">{s.policy}</strong>
                      <span className="a-muted">
                        Atlas {plan.name} · {inr(plan.premium)} paid with test card
                      </span>
                    </div>
                    <button className="a-primary a-wide" onClick={() => update({ quote: newQuote(), plan: s.plan, stage: "select" })}>
                      Start another quote <Icon d={I.arrow} />
                    </button>
                    <p className="a-muted a-small">For demonstration only. This is not a valid policy.</p>
                  </>
                )}
              </section>
              <aside className="a-summary">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/atlas/coast.svg" alt="" />
                <div className="a-details">
                  <small className="a-kicker">
                    <Icon d={I.plane} size={16} /> India to Italy
                  </small>
                  <h2>{plan.name} cover</h2>
                  <p className="a-muted">7 days · single trip · 1 adult · quote {s.quote}</p>
                  <Benefits p={plan} />
                  <div className="a-row a-total">
                    Total premium <b>{inr(plan.premium)}</b>
                  </div>
                </div>
              </aside>
            </div>
          </>
        )}
      </main>
      <footer className="a-wrap a-row a-foot">
        <span>Atlas Travel · fictional insurer</span>
        <span>Test payments only · no real cover</span>
        <span className="a-mono">Release {status.release}</span>
      </footer>
    </div>
  );
}

function Benefits({ p }: { p: Plan }) {
  return (
    <span className="a-benefits">
      <span>
        <Icon d={I.heart} size={16} /> Medical <b>{p.medical}</b>
      </span>
      <span>
        <Icon d={I.bag} size={16} /> Baggage <b>{p.baggage}</b>
      </span>
      <span>
        <Icon d={I.clock} size={16} /> Cancellation <b>{p.cancellation}</b>
      </span>
    </span>
  );
}

function Steps({ step }: { step: number }) {
  return (
    <ol className="a-steps">
      {["Select cover", "Review & pay", "Confirmation"].map((n, i) => (
        <li key={n} className={i === step ? "here" : i < step ? "done" : ""} aria-current={i === step ? "step" : undefined}>
          <b>{i < step ? <Icon d={I.check} size={14} /> : i + 1}</b>
          {n}
        </li>
      ))}
    </ol>
  );
}
