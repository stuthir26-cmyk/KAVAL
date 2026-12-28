"use client";
import { useState } from "react";
import Link from "next/link";
import Brand from "@/components/Brand";
import { ArrowLeft, ArrowRight, LockKeyhole } from "lucide-react";
export function Login({ error }: { error: string }) {
  const [msg, set] = useState("");
  return (
    <div className="rl-login">
      <Brand />
      <section className="rl-card">
        <div className="rl-kicker">
          <LockKeyhole size={15} />
          Local workspace
        </div>
        <h1>Recovery lab</h1>
        <p>Sign in to monitor Atlas Travel and Night Shift.</p>
        {error !== "Sign in" ? (
          <p role="alert">{error || "Connecting…"}</p>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const code = new FormData(e.currentTarget).get("code");
              try {
                const r = await fetch("/api/auth/login", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ code }),
                });
                if (r.ok) location.reload();
                else set((await r.json()).error);
              } catch {
                set("Couldn’t reach Kaval.");
              }
            }}
          >
            <label>
              Team access code
              <input
                name="code"
                type="password"
                autoComplete="current-password"
                placeholder="Enter local code"
                required
              />
            </label>
            {msg && <p role="alert">{msg}</p>}
            <button className="rl-btn primary">
              Enter workspace <ArrowRight size={16} />
            </button>
            <small>
              Use the last field of an entry in{" "}
              <code>.kaval/phase2/access.txt</code> on this computer.
            </small>
          </form>
        )}
      </section>
      <Link href="/workspace">
        <ArrowLeft size={15} /> Replay workspace
      </Link>
    </div>
  );
}
