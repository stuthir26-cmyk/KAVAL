"use client";

import type { Lanes as LanesData } from "@/lib/lanes";

const hhmmss = (ts: string) => ts.slice(11, 19);

function tsAt(d: LanesData, i: number) {
  return new Date(Date.parse(d.start) + i * d.step_s * 1000).toISOString();
}

/**
 * The signature: one lane per service, a bar from the moment it left its normal range.
 * Before an investigation nothing is amber; afterwards only Kaval's answer is.
 * Every state also has a text label, so colour never carries it alone.
 */
export default function Lanes({ data, answer }: { data: LanesData; answer?: string | null }) {
  const last = Math.max(1, data.points - 1);
  const pct = (i: number) => `${(Math.max(0, Math.min(last, i)) / last) * 100}%`;
  const firstOnset = data.lanes.find((l) => l.onset !== null)?.service;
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
          const isFirst = l.service === firstOnset;
          const changeText = l.changes.map((c) => `${c.kind} at ${hhmmss(c.ts)}`).join(", ");
          return (
            <li key={l.service} className={`lane${isAnswer ? " answer" : ""}`}>
              <div className="lane-name">
                <span className="mono">{l.service}</span>
                {isAnswer ? <span className="lane-flag">Kaval&rsquo;s answer</span> : !answer && isFirst ? <span className="lane-flag">First to break</span> : null}
              </div>
              <div className="lane-track" aria-hidden="true">
                <span className="lane-base" />
                {l.onset !== null && <span className="lane-bar" style={{ left: pct(l.onset) }} />}
                {l.changes.map((c, i) => (
                  <span key={i} className="lane-change" style={{ left: pct(c.index) }} title={`${c.kind} at ${hhmmss(c.ts)}: ${c.detail}`}>
                    <svg width="12" height="12" viewBox="0 0 12 12">
                      <path d="M1 1h10L6 9z" fill="currentColor" />
                    </svg>
                  </span>
                ))}
              </div>
              <div className="lane-note">
                <span>{l.onset_ts ? `${l.signal} up at ${hhmmss(l.onset_ts)}` : "stayed in range"}</span>
                <span className="muted">
                  {l.alerts ? `${l.alerts} alert${l.alerts === 1 ? "" : "s"}` : "no alerts"}
                  {changeText ? ` · ${changeText}` : ""}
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
          </div>
          <div className="lane-note muted">UTC</div>
        </li>
      </ol>

      <p className="muted t-small lane-legend">
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M1 1h10L6 9z" fill="currentColor" />
        </svg>{" "}
        marks a deploy, config or chaos change.
        {data.quiet.length ? ` Normal throughout: ${data.quiet.join(", ")}.` : ""}
      </p>
    </section>
  );
}
