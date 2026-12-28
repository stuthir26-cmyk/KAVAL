"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { CirclePlay } from "lucide-react";
import ServiceMap from "./ServiceMap";

// The hero and the replay share a start request, including during a slow
// telemetry fetch. A repeated request restarts only the local timeline.
const Replay = createContext({ request: 0, start: () => {} });
export function ReplayProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState(0);
  return <Replay.Provider value={{ request, start: () => setRequest((n) => n + 1) }}>{children}</Replay.Provider>;
}

export function ReplayTrigger() {
  const { start } = useContext(Replay);
  return (
    <a href="#map" className="btn btn-lg k-watch" onClick={start}>
      <CirclePlay size={20} />
      Replay incident
    </a>
  );
}

export function SampleMap() {
  const { request } = useContext(Replay);
  return <ServiceMap id="S04" replayRequest={request} />;
}
