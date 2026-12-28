"use client";

// Atlas's team page: the running release, its history, and the button that ships the
// next release. Kaval never ships anything; it only notices what this page does.

import { useCallback, useEffect, useState } from "react";

interface Release { id: string; n: number; at: string; by: string; note: string; routes: { checkout: string }; guard: boolean }
interface Blocked { id: string; at: string; reason: string }
interface Data { release: Release; releases: Release[]; blocked: Blocked[]; healthy_run: number; code_required: boolean }

const BASELINE = 30;
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", second: "2-digit" });

export default function Releases() {
  const [d, setD] = useState<Data | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const load = useCallback(async () => {
    const r = await fetch("/api/atlas/releases", { cache: "no-store" }).catch(() => null);
    if (r?.ok) setD((await r.json()) as Data);
  }, []);
  useEffect(() => {
    const first = setTimeout(load, 0);
    const t = setInterval(load, 2000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [load]);

  const ship = async () => {
    setBusy(true);
    setMsg(null);
    const r = await fetch("/api/atlas/releases", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
    const j = (await r.json().catch(() => ({}))) as { ok?: boolean; reason?: string; release?: Release };
    setMsg(j.ok ? `Release ${j.release?.id} is live.` : `Not shipped. ${j.reason ?? "Atlas refused."}`);
    setBusy(false);
    void load();
  };

  const next = d ? `r${d.release.n + 1}` : "next";
  const ready = (d?.healthy_run ?? 0) >= BASELINE;
  return (
    <div className="atlas">
      <header className="a-head">
        <div className="a-wrap a-row">
          <a className="a-rel-brand" href="/atlas">Atlas</a>
          <span className="a-muted">Team · Releases</span>
          <a className="a-muted" href="/atlas">Customer site</a>
        </div>
      </header>
      <main className="a-wrap a-rel">
        <h1>Releases</h1>
        <p className="a-muted">For the Atlas engineering team. Customers never see this page.</p>

        <section className="a-card a-rel-card">
          <div className="a-rel-facts">
            <div>
              <div className="a-label">Running</div>
              <div className="a-mono a-big">{d?.release.id ?? "…"}</div>
            </div>
            <div>
              <div className="a-label">Payment route</div>
              <div className="a-mono">{d?.release.routes.checkout ?? "…"}</div>
            </div>
            <div>
              <div className="a-label">Release check</div>
              <div>{d ? (d.release.guard ? "On" : "Off") : "…"}</div>
            </div>
          </div>
        </section>

        <section className="a-card a-rel-card">
          <h2>Ship {next}</h2>
          <p>Payments v2 migration and a new help link label.</p>
          <p className="a-muted">
            {ready ? "Monitoring is ready. Have a customer on Review & pay, then ship." : `Monitoring is learning normal traffic: ${Math.min(d?.healthy_run ?? 0, BASELINE)}/${BASELINE} checks.`}
          </p>
          {d?.code_required && (
            <label className="a-code">
              Team code <input type="password" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" />
            </label>
          )}
          <button className="a-primary" onClick={ship} disabled={busy || !d}>
            {busy ? "Shipping…" : `Ship ${next}`}
          </button>
          {msg && <p role="status" className="a-msg">{msg}</p>}
        </section>

        <section className="a-card a-rel-card">
          <h2>History</h2>
          <ol className="a-hist">
            {d?.blocked.map((b) => (
              <li key={`b-${b.at}`}>
                <span className="a-mono">{b.id}</span> <b>Blocked</b> · {time(b.at)} · {b.reason}
              </li>
            ))}
            {d?.releases.filter((r, i, all) => all.findIndex((x) => x.id === r.id) === i).map((r) => (
              <li key={`${r.id}-${r.at}`}>
                <span className="a-mono">{r.id}</span> {r.id === d.release.id ? <b>Live</b> : "Replaced"} · {time(r.at)} · {r.by} · {r.note} · <span className="a-mono">{r.routes.checkout}</span>
              </li>
            ))}
          </ol>
        </section>
      </main>
    </div>
  );
}
