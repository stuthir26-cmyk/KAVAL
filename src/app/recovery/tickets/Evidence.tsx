import { Activity, Timer, TicketCheck } from "lucide-react";
import type { NightView } from "../../../../lab/ticketing/monitor";

function elapsed(ms: number) {
  return ms < 60000
    ? (ms / 1000).toFixed(1) + "s"
    : Math.floor(ms / 60000) + "m " + Math.floor((ms / 1000) % 60) + "s";
}

export function RecoveryStrip({ view: v }: { view: NightView }) {
  const { state: s, first, outcomes, verified } = v;
  const issue = !!first && !s.restored;
  const recovered = outcomes.filter((o) => o.ticket).length;
  const duration =
    first && s.verification && verified
      ? elapsed(s.verification.at - first.at)
      : undefined;
  return (
    <section className="ns-readings" aria-label="Live outcomes">
      <div>
        <small>
          <Activity size={14} />
          Service
        </small>
        <strong className={issue ? "ns-red" : verified ? "ns-live" : ""}>
          {!s.paired
            ? "Offline"
            : issue
              ? "Degraded"
              : verified
                ? "Verified"
                : s.restored
                  ? "Checking"
                  : s.failed
                    ? "Observing"
                    : "Ready"}
        </strong>
      </div>
      <div>
        <small>
          <Timer size={14} />
          Time to verify
        </small>
        <strong title="First failed checkout to successful independent verification">
          {duration ?? "—"}
        </strong>
      </div>
      <div>
        <small>
          <TicketCheck size={14} />
          Customers
        </small>
        <strong
          aria-live="polite"
          className={
            outcomes.length && recovered === outcomes.length ? "ns-live" : ""
          }
        >
          {outcomes.length
            ? recovered + " / " + outcomes.length + " resolved"
            : "No failures"}
        </strong>
      </div>
    </section>
  );
}

export function CheckoutEvidence({ replay }: { replay: NightView["replay"] }) {
  if (!replay) return null;
  return (
    <figure className="ns-replay">
      <figcaption>
        <b>Checkout replay</b>
        <span>{(replay.delay / 1000).toFixed(2)}s to confirm</span>
      </figcaption>
      {[replay.before, replay.restored].map((test) => {
        const success = test.outcome === "confirmed";
        const percent = Math.min(100, (test.seconds * 100000) / replay.delay);
        return (
          <div key={test.version} className={success ? "ns-live" : "ns-red"}>
            <span>{test.seconds}s hold</span>
            <div className="ns-track" aria-hidden="true">
              <i style={{ width: percent + "%" }} />
            </div>
            <strong>{success ? "Passed" : "Expired"}</strong>
          </div>
        );
      })}
    </figure>
  );
}
