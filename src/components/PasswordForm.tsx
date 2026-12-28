"use client";

import { useState } from "react";
import { ArrowRight, CircleAlert, Eye, EyeOff, LockKeyhole } from "lucide-react";

// Plain email and password sign-in, the way on-call tools usually work.
export default function PasswordForm() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="k-login-card"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setError("");
        try {
          const r = await fetch("/api/auth/password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
          if (r.ok) {
            const next = new URLSearchParams(window.location.search).get("next");
            window.location.replace(next && next.startsWith("/") && !next.startsWith("//") ? next : "/oncall");
            return;
          }
          setError(r.status === 429 ? "Too many tries. Wait a minute and try again." : "Email or password is incorrect.");
        } catch {
          setError("Can’t reach Kaval. Check your connection.");
        }
        setBusy(false);
      }}
    >
      <div className="k-key">
        <LockKeyhole size={22} />
      </div>
      <h1>Sign in to Kaval</h1>
      <p>Use your work email.</p>
      <label htmlFor="email">Email</label>
      <div className="k-input">
        <input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" readOnly={busy} />
      </div>
      <label htmlFor="password">Password</label>
      <div className="k-input">
        <input
          id="password"
          type={visible ? "text" : "password"}
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setError("");
          }}
          readOnly={busy}
          aria-invalid={!!error}
          aria-describedby={error ? "login-note" : undefined}
        />
        <button className="btn btn-quiet" type="button" aria-label={visible ? "Hide password" : "Show password"} onClick={() => setVisible(!visible)}>
          {visible ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </div>
      {error && (
        <div className="k-note" role="alert" id="login-note">
          <CircleAlert size={16} />
          {error}
        </div>
      )}
      <button className="btn btn-lg btn-primary" disabled={busy || !email || !password} aria-busy={busy}>
        {busy ? "Signing in…" : "Sign in"} <ArrowRight size={18} />
      </button>
    </form>
  );
}
