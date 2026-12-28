export type ReplayPosition = {
  id: string;
  sample: number;
  service: string;
  view: "path" | "all" | "lanes";
};

export function readReplayPosition(query: URLSearchParams): ReplayPosition | null {
  const id = query.get("incident");
  const sample = query.get("sample");
  const service = query.get("service");
  const view = query.get("view");
  if (!id || !service || !sample || !/^\d{1,7}$/.test(sample)) return null;
  return { id, service, sample: Number(sample), view: view === "all" || view === "lanes" ? view : "path" };
}

export function replayLink(origin: string, id: string, position?: ReplayPosition | null) {
  const url = new URL("/workspace", origin);
  url.searchParams.set("incident", id);
  if (position?.id === id) {
    url.searchParams.set("sample", String(position.sample));
    url.searchParams.set("service", position.service);
    if (position.view !== "path") url.searchParams.set("view", position.view);
  }
  return url.href;
}
