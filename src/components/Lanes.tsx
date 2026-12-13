"use client";

import type { Lanes as LanesData } from "@/lib/lanes";

const hhmmss = (ts: string) => ts.slice(11, 19);

function tsAt(d: LanesData, i: number) {
  return new Date(Date.parse(d.start) + i * d.step_s * 1000).toISOString();
}

const Marker = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <path d="M1 1h10L6 9z" fill="currentColor" />
  </svg>
);

/**
 * The signature: one lane per service, a bar from the moment it left its normal range.
 * The first service to break gets the solid bar and a dashed line down every lane, so the
 * order is visible at a glance. Before an investigation nothing is amber; afterwards only
 * Kaval's answer is. Every state also has a text label, so colour never carries it alone.
 */
export default function Lanes({ data, answer }: { data: LanesData; answer?: string | null }) {
  const last = Math.max(1, data.points - 1);
  const frac = (i: number) => Math.max(0, Math.min(last, i)) / last;
  const pct = (i: number) => `${frac(i) * 100}%`;
  const first = data.lanes.find((l) => l.onset !== null);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(f * last));

  return (
    <section className="lanes" aria-labelledby="lanes-h">
      <div className="section-head">
        <h2 id="lanes-h" className="t-title">
          How it spread
        </h2>
        <span className="muted t-small">Each bar starts when that service left its normal range.</span>
      </div>

      <ol className="lane-list">
        {data.lanes.map((l) => {
          const isAnswer = !!answer && l.service === answer;
          const isFirst = l.service === first?.service;
          return (
            <li key={l.service} className={`lane${isFirst ? " first" : ""}${isAnswer ? " answer" : ""}`}>
              <div className="lane-name">
                <span className="mono">{l.service}</span>
                {isAnswer ? <span className="lane-flag">Kaval&rsquo;s answer</span> : isFirst ? <span className="lane-flag">First to break</span> : null}
              </div>
              <div className="lane-track" aria-hidden="true">
                <span className="lane-base" />
                {first?.onset != null && <span className="lane-onset" style={{ left: pct(first.onset) }} />}
                {l.onset !== null && <span className="lane-bar" style={{ left: pct(l.onset) }} />}
                {l.changes.map((c, i) => (
                  <span
                    key={i}
                    className={`lane-change${frac(c.index) > 0.8 ? " flip" : ""}`}
                    style={{ left: pct(c.index) }}
                    title={`${c.kind} at ${hhmmss(c.ts)}: ${c.detail}`}
                  >
                    <Marker />
                    <span className="lane-change-label">
                      {c.kind} {hhmmss(c.ts).slice(0, 5)}
                    </span>
                  </span>
                ))}
              </div>
              <div className="lane-note">
                <span>
                  {l.onset_ts ? (
                    <>
                      {l.signal === "stopped reporting" ? "stopped reporting" : `${l.signal} up`} at <b className="num">{hhmmss(l.onset_ts)}</b>
                    </>
                  ) : (
                    "stayed in range"
                  )}
                </span>
                <span className="muted">
                  {l.alerts ? `${l.alerts} alert${l.alerts === 1 ? "" : "s"}` : "no alerts"}
                  {l.changes.length ? ` · ${l.changes.map((c) => `${c.kind} at ${hhmmss(c.ts)}`).join(", ")}` : ""}
                </span>
              </div>
            </li>
          );
        })}
        <li className="lane lane-axis" aria-hidden="true">
          <div className="lane-name" />
          <div className="lane-track">
            {ticks.map((i, k) => (
              <span key={i} className={`lane-tick${k === 0 ? " first" : k === ticks.length - 1 ? " last" : ""}`} style={{ left: pct(i) }}>
                {tsAt(data, i).slice(11, 16)}
              </span>
            ))}
            {first?.onset != null && (
              <span className={`lane-onset-label${frac(first.onset) > 0.7 ? " flip" : ""}`} style={{ left: pct(first.onset) }}>
                first break {hhmmss(first.onset_ts!)}
              </span>
            )}
          </div>
          <div className="lane-note muted">UTC</div>
        </li>
      </ol>

      <p className="muted t-small lane-legend">
        Dashed line: when the first service broke. <Marker /> a deploy, config or chaos change.
      </p>
      {!!data.quiet.length && (
        <details className="lane-quiet t-small">
          <summary>
            +{data.quiet.length} service{data.quiet.length === 1 ? "" : "s"} stayed normal
          </summary>
          <p className="muted">{data.quiet.join(", ")}</p>
        </details>
      )}
    </section>
  );
}
