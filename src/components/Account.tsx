"use client";

import { useState } from "react";
import { LogOut } from "lucide-react";
import type { Person } from "@/lib/live/auth";

export default function Account({ person }: { person: Person }) {
  const [status, setStatus] = useState<"ready" | "busy" | "failed">("ready");
  async function logout() {
    setStatus("busy");
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error();
      window.location.replace("/login");
    } catch {
      setStatus("failed");
    }
  }
  return (
    <div className="k-account">
      <span title={person.name}>
        {person.name} · {person.role}
      </span>
      <button className="btn btn-quiet" aria-label="Sign out" title="Sign out" onClick={logout} disabled={status === "busy"}>
        <LogOut size={18} />
      </button>
      {status === "failed" && <small role="alert">Sign out failed. Try again.</small>}
    </div>
  );
}
