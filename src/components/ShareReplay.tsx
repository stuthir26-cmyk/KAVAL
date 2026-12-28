"use client";
import { Check, Link2 } from "lucide-react";
import { useEffect, useState } from "react";

import { replayLink, type ReplayPosition } from "@/lib/replay-link";

export default function ShareReplay({ id, positionRef }: { id: string; positionRef: React.RefObject<ReplayPosition | null> }) {
  const [status, setStatus] = useState("");
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(""), 2600);
    return () => clearTimeout(timer);
  }, [status]);

  async function copy() {
    const link = replayLink(window.location.origin, id, positionRef.current);
    try {
      await navigator.clipboard.writeText(link);
      setStatus("Link copied");
    } catch {
      window.history.replaceState(null, "", link);
      setStatus("Copy the address bar link");
    }
  }

  return (
    <button
      type="button"
      className="btn btn-quiet case-share"
      onClick={copy}
      title="Copy link to this moment"
      aria-label="Copy replay link"
    >
      {status === "Link copied" ? <Check size={15} /> : <Link2 size={15} />}
      <span role="status">{status}</span>
    </button>
  );
}
