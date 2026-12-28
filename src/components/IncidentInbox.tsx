"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ChevronDown, ClipboardPaste, PanelLeftClose, PanelLeftOpen, Search, SearchX, X } from "lucide-react";
import type { CaseState, ScenarioSummary } from "./Workspace";
import { LiveInbox, type LiveData } from "./LiveView";
import "./incident-inbox.css";

const preferenceKey = "kaval.sidebar.collapsed";
const changeEvent = "kaval:sidebar";
let fallback = false;

function readPreference() {
  try {
    return localStorage.getItem(preferenceKey) === "true";
  } catch {
    return fallback;
  }
}

function savePreference(value: boolean) {
  fallback = value;
  try {
    localStorage.setItem(preferenceKey, String(value));
  } catch {
    // Private browsing may restrict storage. Still toggle for this session.
  }
  window.dispatchEvent(new Event(changeEvent));
}

function subscribe(onChange: () => void) {
  window.addEventListener(changeEvent, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(changeEvent, onChange);
    window.removeEventListener("storage", onChange);
  };
}

const mobileQuery = "(max-width: 799px)";
const isMobile = () => window.matchMedia(mobileQuery).matches;
const serverDefault = () => false;

// Desktop width preference and temporary mobile visibility are independent.
export function useIncidentInbox() {
  const collapsed = useSyncExternalStore(subscribe, readPreference, serverDefault);
  const [mobileOpen, setMobileOpen] = useState(false);
  const desktopButton = useRef<HTMLButtonElement>(null);
  const mobileButton = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const mq = window.matchMedia(mobileQuery);
    const reset = () => setMobileOpen(false);
    const keys = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || document.querySelector("dialog[open]")) return;
      const target = event.target;
      const editing =
        target instanceof HTMLElement && (target.isContentEditable || target.matches('input:not([type="range"]),textarea,select'));
      const toggle = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "b";
      if (editing && !(target === search.current && toggle)) return;
      if (document.querySelector(".scrim.open") && matchMedia("(max-width:1599px)").matches) return;
      if (toggle) {
        event.preventDefault();
        if (mq.matches) {
          setMobileOpen((value) => !value);
          mobileButton.current?.focus();
        } else {
          savePreference(!readPreference());
          desktopButton.current?.focus();
        }
      } else if (event.key === "/" && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        if (mq.matches) setMobileOpen(true);
        else savePreference(false);
        requestAnimationFrame(() => search.current?.select());
      }
    };
    mq.addEventListener("change", reset);
    window.addEventListener("keydown", keys);
    return () => {
      mq.removeEventListener("change", reset);
      window.removeEventListener("keydown", keys);
    };
  }, []);

  const name = collapsed ? "Expand incident sidebar" : "Collapse incident sidebar";
  const desktopToggle = (
    <button
      type="button"
      className="btn btn-quiet inbox-toggle"
      aria-label={name}
      title={name + " (Ctrl+B)"}
      ref={desktopButton}
      aria-keyshortcuts="Control+B Meta+B"
      aria-expanded={!collapsed}
      aria-controls="incident-list"
      onClick={() => savePreference(!collapsed)}
    >
      {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />} Incidents
    </button>
  );
  return { collapsed, mobileOpen, setMobileOpen, desktopToggle, mobileButton, search };
}

type Inbox = ReturnType<typeof useIncidentInbox>;

function IncidentGroup({ name, count, searching, children }: { name: string; count: number; searching: boolean; children: ReactNode }) {
  const [folded, setFolded] = useState(false);
  const open = searching || !folded;
  if (!count) return null;
  return (
    <section className="inbox-group" aria-label={name}>
      <h3>
        <button className="inbox-group-button t-label" aria-expanded={open} disabled={searching} onClick={() => setFolded(!folded)}>
          <ChevronDown size={16} />
          {name} <span className="mono">{count}</span>
          <span className="inbox-alert-label">Alerts</span>
        </button>
      </h3>
      <div hidden={!open}>{children}</div>
    </section>
  );
}

interface Props {
  inbox: Inbox;
  scenarios: ScenarioSummary[] | null;
  listError: string | null;
  live: LiveData | null;
  liveShown: string | null;
  selectedId: string | null;
  cases: Record<string, CaseState>;
  onReplay: (id: string) => void;
  onLive: (id: string) => void;
  children: ReactNode;
}

export default function IncidentInbox({
  inbox,
  scenarios,
  listError,
  live,
  liveShown,
  selectedId,
  cases,
  onReplay,
  onLive,
  children,
}: Props) {
  const [filter, setFilter] = useState("");
  const { mobileButton, mobileOpen, setMobileOpen, search } = inbox;
  const results = useRef<HTMLDivElement>(null);
  const words = filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const searching = !!words.length;
  const matches = (...fields: (string | undefined)[]) => {
    const text = fields.join(" ").toLowerCase();
    return words.every((w) => text.includes(w));
  };
  const replays =
    scenarios?.filter((s) =>
      matches(s.id, s.title, s.dataset, s.first_alert?.name, s.first_alert?.service, cases[s.id]?.verdict?.top?.service),
    ) ?? [];
  const incidents = live?.incidents.filter((i) => matches(i.id, i.title, i.state, ...i.alerts.map((a) => a.service))) ?? [];
  const count = replays.length + incidents.length;

  function closeMobile() {
    setMobileOpen(false);
    mobileButton.current?.focus({ preventScroll: true });
  }

  function choose(id: string, liveIncident: boolean) {
    if (isMobile()) {
      closeMobile();
      setFilter("");
    }
    if (liveIncident) onLive(id);
    else onReplay(id);
  }

  function clear() {
    setFilter("");
    search.current?.focus();
  }

  // Keep the active row in reach when returning to a long list.
  useEffect(() => {
    const list = results.current;
    if (!list || searching || (isMobile() ? !mobileOpen : inbox.collapsed)) return;
    const row = list.querySelector<HTMLElement>('[aria-current="true"]');
    if (!row) return;
    const rect = row.getBoundingClientRect(),
      view = list.getBoundingClientRect();
    if (rect.top < view.top || rect.bottom > view.bottom) list.scrollTop += rect.top - view.top - (view.height - rect.height) / 2;
  }, [inbox.collapsed, mobileOpen, searching, liveShown, selectedId]);

  return (
    <>
      <button
        className="btn k-inbox-toggle"
        ref={mobileButton}
        aria-expanded={mobileOpen}
        aria-controls="incident-list"
        onClick={() => setMobileOpen(!mobileOpen)}
      >
        Incidents <span className="mono">{liveShown ?? selectedId}</span>
        <ChevronDown size={16} />
      </button>
      {mobileOpen && <button type="button" className="inbox-dismiss" tabIndex={-1} aria-label="Dismiss incidents" onClick={closeMobile} />}
      <nav
        className="pane pane-left"
        id="incident-list"
        data-open={mobileOpen}
        aria-label="Incidents"
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape" && filter) {
            e.preventDefault();
            e.stopPropagation();
            clear();
            return;
          }
          if (e.key === "Escape" && mobileOpen) {
            closeMobile();
            return;
          }
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Enter") return;
          const items = Array.from(results.current?.querySelectorAll<HTMLButtonElement>(".inbox-item") ?? []).filter((b) => b.offsetWidth);
          const fromSearch = e.target === search.current;
          const index = items.indexOf(e.target as HTMLButtonElement);
          if (!items.length || (!fromSearch && index < 0)) return;
          if (e.key === "Enter") {
            if (fromSearch && searching) {
              e.preventDefault();
              items[0].click();
            }
            return;
          }
          e.preventDefault();
          if (e.key === "ArrowDown") items[Math.min(items.length - 1, index + 1)].focus();
          else if (fromSearch) items[items.length - 1].focus();
          else if (index === 0) search.current?.focus();
          else items[index - 1].focus();
        }}
      >
        <div className="inbox-search">
          <Search size={16} />
          <input
            type="search"
            ref={search}
            value={filter}
            placeholder="Find an incident"
            aria-label="Search incidents"
            autoComplete="off"
            spellCheck="false"
            aria-keyshortcuts="/"
            onChange={(e) => {
              setFilter(e.target.value);
              if (results.current) results.current.scrollTop = 0;
            }}
          />
          {filter ? (
            <button type="button" aria-label="Clear search" className="btn btn-quiet" onClick={clear}>
              <X size={16} />
            </button>
          ) : (
            <kbd aria-hidden="true">/</kbd>
          )}
        </div>
        <div className="inbox-results" ref={results}>
          {!searching && (
            <details className="inbox-paste">
              <summary>
                <ClipboardPaste size={16} />
                Paste an alert to match
                <ChevronDown size={16} />
              </summary>
              {children}
            </details>
          )}
          <span role="status" className="sr-only">
            {searching ? `${count} matching incident${count === 1 ? "" : "s"}` : ""}
          </span>
          {live && (!searching || incidents.length > 0) && (
            <LiveInbox data={{ ...live, incidents }} selected={liveShown} onSelect={(id) => choose(id, true)} />
          )}
          {listError && <p className="empty">Couldn’t load incidents ({listError}). Reload to try again.</p>}
          {!scenarios && !listError && (
            <div className="inbox-loading" aria-label="Loading incidents">
              <div className="skeleton" />
              <div className="skeleton" />
              <div className="skeleton" />
            </div>
          )}
          {scenarios && !scenarios.length && !searching && <p className="empty">No replays available.</p>}
          {scenarios && searching && !count && (
            <div className="inbox-empty">
              <SearchX size={24} />
              <b>No matching incidents</b>
              <span>Try an ID, title or alerting service.</span>
              <button className="btn" onClick={clear}>
                Clear search
              </button>
            </div>
          )}
          {(["recorded", "synthetic"] as const).map((set) => {
            const group = replays.filter((s) => (s.dataset ?? "synthetic") === set);
            return (
              <IncidentGroup name={set === "recorded" ? "Recorded" : "Synthetic"} key={set} count={group.length} searching={searching}>
                <ul className="inbox-list">
                  {group.map((s) => {
                    const c = cases[s.id];
                    return (
                      <li key={s.id}>
                        <button
                          className="inbox-item"
                          aria-current={!liveShown && s.id === selectedId}
                          onClick={() => choose(s.id, false)}
                          title={s.title}
                        >
                          <span className="sid">{s.id}</span>
                          <span className="title">{s.title}</span>
                          <span className="count num" aria-label={`${s.alerts} alerts`}>
                            {s.alerts}
                          </span>
                          {c?.verdict && (
                            <span className="done">
                              <span className="mono">{c.verdict.top?.service ?? "No cause"}</span>
                              {c.diagnosis &&
                                " · " + { confirm: "Confirmed", correct: "Corrected", reject: "Rejected" }[c.diagnosis.decision]}
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </IncidentGroup>
            );
          })}
        </div>
      </nav>
    </>
  );
}
