"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { ArrowRight, CircleAlert, Eye, EyeOff, KeyRound, LockKeyhole } from "lucide-react";

export default function LoginForm({ configured }: { configured: boolean }) {
  const [code, setCode] = useState("");
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  if (!configured)
    return (
      <section className="k-login-card">
        <div className="k-key">
          <LockKeyhole size={22} />
        </div>
        <h1>Explore Kaval</h1>
        <p>Team sign-in isn’t configured on this deployment. You can still investigate every incident in the demo.</p>
        <Link className="btn btn-lg btn-primary" href="/workspace?incident=S04">
          Open demo workspace <ArrowRight size={18} />
        </Link>
        <details className="k-access-help">
          <summary>How do I get team access?</summary>
          <p>Ask your Kaval administrator to enable team sign-in and issue a personal viewer or approver code.</p>
        </details>
      </section>
    );
  return (
    <form
      className="k-login-card"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy || !code.trim() || !configured) return;
        setBusy(true);
        setError("");
        try {
          const r = await fetch("/api/auth/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ code: code.trim() }),
          });
          if (r.ok) {
            setCode("");
            window.location.replace("/workspace");
            return;
          }
          setError(
            r.status === 401
              ? "That code didn’t match. Check it and try again."
              : r.status === 429
                ? "Too many attempts. Try again in a minute."
                : "Couldn’t sign in. Please try again.",
          );
        } catch {
          setError("Can’t reach Kaval. Check your connection and try again.");
        }
        setBusy(false);
        requestAnimationFrame(() => input.current?.select());
      }}
    >
      <div className="k-key">
        <LockKeyhole size={22} />
      </div>
      <h1>Sign in to Kaval</h1>
      <p>Use the access code from your team to open your incident workspace.</p>
      <label htmlFor="access">Access code</label>
      <div className="k-input">
        <KeyRound size={18} />
        <input
          id="access"
          ref={input}
          type={visible ? "text" : "password"}
          name="access-code"
          required
          autoComplete="current-password"
          autoCapitalize="none"
          spellCheck="false"
          maxLength={100}
          value={code}
          placeholder="Enter your access code"
          readOnly={busy}
          aria-invalid={!!error}
          aria-describedby={error ? "login-note" : undefined}
          onChange={(e) => {
            setCode(e.target.value);
            setError("");
          }}
        />
        <button
          className="btn btn-quiet"
          type="button"
          aria-label={visible ? "Hide access code" : "Show access code"}
          onClick={() => setVisible(!visible)}
        >
          {visible ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </div>
      {error && (
        <div className="k-note" role="alert" id="login-note">
          <CircleAlert size={16} />
          {error}
        </div>
      )}
      <details className="k-access-help">
        <summary>Where do I get a code?</summary>
        <p>Your Kaval administrator issues personal access codes. Enter just your code, without your name or role.</p>
      </details>
      <button className="btn btn-lg btn-primary" disabled={busy || !code.trim()} aria-busy={busy}>
        {busy ? "Signing in…" : "Sign in"} <ArrowRight size={18} />
      </button>
      <div className="k-login-alt">
        Just exploring? <Link href="/workspace?incident=S04">Explore the demo</Link>
      </div>
    </form>
  );
}
