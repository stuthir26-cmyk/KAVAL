"use client";
import { createContext, useContext, useState, type ReactNode } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { ArrowUpRight, Play } from "lucide-react";

const ServiceMap = dynamic(() => import("./ServiceMap"), {
  loading: () => (
    <div role="status" className="sm-loading">
      Loading service map…
    </div>
  ),
});
const samples = [
  { id: "S04", label: "Cart latency", title: "Why did checkout slow down?" },
  { id: "S07", label: "Payment failure", title: "Why did every payment fail?" },
  { id: "S03", label: "Home page errors", title: "Why did the home page return 500s?" },
];

const Replay = createContext({ request: 0, start: () => {} });
export function ReplayProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState(0);
  return <Replay.Provider value={{ request, start: () => setRequest((n) => n + 1) }}>{children}</Replay.Provider>;
}

export function ReplayTrigger() {
  const { start } = useContext(Replay);
  return (
    <a href="#replay" className="btn btn-lg k-watch" onClick={start}>
      <Play size={16} /> Play incident
    </a>
  );
}

export function SampleMap() {
  const { request } = useContext(Replay);
  const [selected, setSelected] = useState(samples[0]);
  return (
    <>
      <div className="k-eyebrow">
        <span className="k-dot" />
        Interactive replay · {selected.id}
      </div>
      <div className="k-sample-head">
        <h2>{selected.title}</h2>
        <Link className="btn k-outline" href={`/workspace?incident=${selected.id}`}>
          Investigate {selected.id} <ArrowUpRight size={16} />
        </Link>
      </div>
      <div className="k-chooser" role="group" aria-label="Choose a synthetic incident">
        {samples.map((sample) => (
          <button key={sample.id} className="btn btn-quiet" aria-pressed={sample.id === selected.id} onClick={() => setSelected(sample)}>
            {sample.label}
          </button>
        ))}
      </div>
      <div id="replay">
        <ServiceMap key={selected.id} id={selected.id} replayRequest={request} />
      </div>
      <p className="k-caption">Select a service to inspect its metrics. Drag the timeline to compare signals.</p>
    </>
  );
}
