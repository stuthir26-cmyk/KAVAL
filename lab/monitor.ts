import { readFileSync, existsSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  call,
  check,
  control,
  Failure,
  home,
  healthyCount,
  id,
  internal,
  listen,
  now,
  read,
  shop,
  type Snapshot,
  type Revision,
  type Step,
  steps,
} from "./shared";
import type { Proof } from "./delivery";
import type { Telemetry } from "../src/lib/types";
import { serviceMap } from "../src/lib/service-map";
import {
  baselineLatestChange,
  baselineRawLogPrompt,
} from "../src/lib/baselines";
import { investigate } from "../src/lib/investigate";
import { geminiConfigured } from "../src/lib/gemini";
import { buildPostmortemDraft } from "../src/lib/postmortem";
import { collect, diagnose, cleanReview } from "./diagnosis";

type Site = Snapshot & { failed?: Revision; proof?: Proof; blocked?: string };
type Note = { time: string; actor: string; text: string };
type Ticket = {
  id: string;
  run: string;
  opened: string;
  owner: string;
  notes: Note[];
  telemetry?: Telemetry;
  diagnosis?: Awaited<ReturnType<typeof diagnose>>;
  applied?: string;
  verified?: string;
  receipt?: string;
  denied?: boolean;
  linked?: string[];
  health?: ReturnType<typeof compareChecks>;
  site: Site;
  comparison?: { raw: string; review?: ReturnType<typeof cleanReview> };
};
type Trial = {
  incident: string;
  wrong: string[];
  guess: string;
  ms: number;
  assisted: boolean;
  correct: boolean;
  at: string;
};
type RecordBook = { tickets: Ticket[]; trials: Trial[] };
const path = join(home, "incidents.json");
const recording: Ticket | undefined =
  process.env.KAVAL_RECORDED_DRILL === "true"
    ? JSON.parse(
        readFileSync(join(process.cwd(), "lab", "recording.json"), "utf8"),
      )
    : undefined;
const book: RecordBook = existsSync(path)
  ? JSON.parse(readFileSync(path, "utf8"))
  : { tickets: [], trials: [] };
const persist = () => {
  writeFileSync(path + ".next", JSON.stringify(book));
  renameSync(path + ".next", path);
};
const append = (t: Ticket, actor: string, text: string) => {
  t.notes.push({ actor, text, time: now() });
  persist();
};
let site: Site | undefined,
  locked = false,
  fault = "";
function current() {
  return book.tickets.find((t) => t.run === site?.run);
}
const ready = (s: Site) => healthyCount(s) >= 3;
function compareChecks(s: Site) {
  const failed = s.samples.filter((r) => r.version === s.failed?.version);
  const recovered = s.samples.filter(
    (r) => r.version === s.previous?.version && s.failed && r.at > s.failed.at,
  );
  const n = Math.min(3, failed.length, recovered.length);
  if (n < 2) return;
  const errors = (rs: Site["samples"]) =>
    rs.filter((r) => r.checkout !== 200 || r.issuance !== 200).length;
  return {
    n,
    before: errors(failed.slice(-n)),
    after: errors(recovered.slice(-n)),
  };
}
function impact(s: Site) {
  const lost = new Map(
    s.attempts.filter((a) => !a.policy).map((a) => [a.quote, a.price]),
  );
  const recovered = new Set(
    s.attempts.filter((a) => a.policy && lost.has(a.quote)).map((a) => a.quote),
  );
  return {
    failed: s.attempts.filter((a) => !a.policy).length,
    quotes: lost.size,
    recovered: recovered.size,
    risk: [...lost].reduce((n, [k, v]) => n + (recovered.has(k) ? 0 : v), 0),
  };
}
async function poll() {
  try {
    site = await call<Site>(shop + "/internal/state");
    fault = "";
    const s = site;
    const bad = s.attempts.find((a) => !a.policy);
    if (!bad) return;
    let t = current();
    if (!t) {
      t = {
        id: id("INC"),
        opened: bad.at,
        run: s.run,
        owner: "",
        notes: [],
        site: s,
      };
      book.tickets.unshift(t);
      append(
        t,
        "Monitor",
        "Purchase failed · " + bad.ref + " · opened automatically",
      );
    }
    const changed = t.site.attempts.length !== s.attempts.length;
    t.site = s;
    if (!s.failed && t.notes.length === 1) {
      append(
        t,
        "Kaval",
        "No recorded route change. Assign an engineer to investigate the failed request.",
      );
    }
    if (
      !t.diagnosis &&
      s.failed &&
      s.samples.length >= 26 &&
      s.samples.slice(-2).every((r) => r.version === s.failed!.version)
    ) {
      t.telemetry = collect(s);
      t.diagnosis = await diagnose(t.telemetry);
      append(
        t,
        "Kaval",
        t.diagnosis.confirmed
          ? "Matched changed routes to failed checks. Waiting for approval."
          : "Evidence inconclusive. Hand over to an engineer.",
      );
    }
    if (s.repaired && !t.applied) {
      t.applied = s.active.at;
      append(t, "Monitor", "Rollback observed. Checking for a customer retry.");
    }
    if (t.applied && !t.verified && ready(s)) {
      const applied = t.applied;
      const retry = s.attempts.find(
        (a) =>
          a.policy &&
          a.at >= applied &&
          a.quote === bad.quote &&
          s.attempts.some(
            (b) => !b.policy && b.quote === a.quote && b.at < applied,
          ),
      );
      if (retry) {
        t.verified = now();
        t.receipt = retry.policy;
        t.health = compareChecks(s);
        append(
          t,
          "Monitor",
          "Checkout verified · " + retry.policy + " · three healthy checks",
        );
      }
    }
    if (changed) {
      const fresh = s.attempts.find(
        (a) => s.protected && a.policy && a.version === s.active.version,
      );
      if (fresh && !t.notes.some((n) => n.text.includes(fresh.policy!)))
        append(
          t,
          "Monitor",
          "Reviewed release issued " + fresh.policy + " · " + fresh.ref,
        );
      else persist();
    }
  } catch (e) {
    fault =
      e instanceof Failure ? e.message : "Waiting for the insurance site.";
  }
}
// A background read must never cause an operator click to be refused.
// Wait for its snapshot before checking the submitted run and revision.
let polling: Promise<void> | undefined;
function refresh() {
  if (locked || polling) return;
  polling = poll().finally(() => {
    polling = undefined;
  });
}
setInterval(refresh, 700);
refresh();

function report(t: Ticket) {
  const d = t.diagnosis!,
    p = t.site.proof;
  const s = t.site,
    totals = impact(s);
  const metrics = t.health ?? (t.verified ? compareChecks(s) : undefined);
  const since = (at?: string) =>
    at
      ? ((Date.parse(at) - Date.parse(t.opened)) / 1000).toFixed(1) + " s"
      : "Pending";
  const v = {
    ...d.verdict,
    action: d.confirmed
      ? {
          id: t.id,
          title: "Restore verified payment routes",
          command: "Check provider",
          apply_command: "Local restore " + t.site.previous?.version,
          diff: "",
          risk: "low" as const,
          reversible: true,
        }
      : null,
  };
  return (
    buildPostmortemDraft(v, [], {
      scenarioTitle: t.id + " · Atlas Travel",
      timeline: t.notes,
    }) +
    "\n## Checkout proof\n\n" +
    (t.receipt
      ? "Original quote issued " + t.receipt
      : "Customer retry not verified") +
    "\n\n- Affected routes · " +
    (d.roots.join(", ") || "Unconfirmed") +
    "\n- From first failure to applied change · " +
    since(t.applied) +
    "\n- From first failure to verified retry · " +
    since(t.verified) +
    "\n- From first failure to corrected release · " +
    since(s.protected ? s.active.at : undefined) +
    "\n- Current revision · " +
    s.active.version +
    "\n- Release challenge · " +
    (s.blocked || "Pending") +
    (metrics
      ? "\n- Failed route checks before and after rollback · " +
        metrics.before +
        "/" +
        metrics.n +
        " → " +
        metrics.after +
        "/" +
        metrics.n
      : "") +
    "\n- Failed attempts · " +
    totals.failed +
    "\n- Affected quotes · " +
    totals.quotes +
    "\n- Recovered quotes · " +
    totals.recovered +
    "\n- Estimated test premium at risk · ₹" +
    totals.risk +
    "\n\n### Evidence from Atlas\n\n" +
    d.verdict.evidence
      .map((e) => "- " + e.id + " · " + e.text.replace(/[\r\n]+/g, " "))
      .join("\n") +
    "\n\n### Customer requests\n\n" +
    s.attempts
      .map(
        (a) =>
          "- " +
          a.at +
          " · " +
          a.ref +
          " · " +
          a.version +
          " · " +
          (a.policy || "Failed") +
          " · checkout " +
          a.result.checkout +
          " · issuance " +
          (a.result.issuance || "skipped"),
      )
      .join("\n") +
    "\n\n## Source review\n\n" +
    (p ? draft(t) : "Pending")
  );
}
function draft(t: Ticket) {
  const p = t.site.proof!;
  return (
    "Restore provider routes and reject incompatible releases (" +
    t.id +
    ")\n\n" +
    "Faulty revision " +
    p.red.revision +
    " → candidate " +
    p.green.revision +
    "\n\nRun node --test regression.mjs against both copies using the same input. Verify a fresh quote after release.\n\n" +
    [p.red, p.green]
      .map(
        (test) =>
          "### " +
          test.revision +
          " · exit " +
          test.code +
          "\n\n~~~\n" +
          test.log +
          "\n~~~",
      )
      .join("\n\n") +
    "\n\n~~~diff\n" +
    p.diff +
    "\n~~~"
  );
}
function tickets() {
  return recording ? [...book.tickets, recording] : book.tickets;
}
function view(run?: string) {
  const t = run ? tickets().find((t) => t.run === run) : current();
  check(!run || t, "Unknown incident.", 404);
  const s = t?.site ?? site;
  const active = t === current();
  const recent = tickets().map((a) => ({
    id: a.id,
    sample: a === recording,
    run: a.run,
    at: a.opened,
    roots: a.diagnosis?.roots,
    verified: a.verified,
    owner: a.owner,
  }));
  return {
    shop,
    online: !fault && !!site,
    fault,
    ready: !!s && ready(s),
    baseline: s ? healthyCount(s) : 0,
    site: s,
    impact: s ? impact(s) : undefined,
    history: recent,
    ai: geminiConfigured(),
    ticket: t
      ? {
          ...t,
          expired: !t.applied && Date.now() - Date.parse(t.opened) >= 600000,
          gap:
            !t.diagnosis &&
            (!s?.failed || Date.now() - Date.parse(t.opened) > 7500),
          health: t.health ?? (t.verified ? compareChecks(t.site) : undefined),
          telemetry: undefined,
          map: t.telemetry ? serviceMap(t.telemetry) : undefined,
          latest: t.telemetry
            ? baselineLatestChange(t.telemetry).ranked[0]
            : undefined,
          report: t.diagnosis ? report(t) : undefined,
          draft: t.site.proof ? draft(t) : undefined,
        }
      : undefined,
    active,
    trials: book.trials,
  };
}
export type LabView = ReturnType<typeof view>;
const trials = new Map<
  string,
  {
    start: number;
    run: string;
    assisted: boolean;
    actor: string;
    wrong: string[];
  }
>();
function expireTrials() {
  for (const [key, session] of trials) {
    if (Date.now() - session.start < 1800000) continue;
    const t = tickets().find((record) => record.run === session.run);
    trials.delete(key);
    if (t) {
      book.trials.push({
        incident: t.id,
        assisted: session.assisted,
        wrong: session.wrong,
        guess: "Timeout",
        correct: false,
        at: now(),
        ms: 1800000,
      });
      persist();
    }
  }
}
setInterval(expireTrials, 10000).unref();
listen(control, async (req, res, path) => {
  expireTrials();
  internal(req);
  check(path === "/" && req.method === "POST", "Invalid request", 400);
  const { op, version, run, input, actor, role } = await read(req);
  if (op === "view") return view(run);
  check(typeof actor === "string" && actor.length > 0, "Sign in first", 401);
  const ticket = tickets().find((t) => t.run === run);
  if (op === "lookup") {
    const ref = String(input).trim().toUpperCase();
    const found = tickets().find((t) =>
      t.site.attempts.some((a) => a.ref === ref),
    );
    check(
      found,
      "No matching support reference. Check the ID or wait for detection.",
      404,
    );
    return view(found.run);
  }
  if (op === "attach") {
    check(
      ticket && ticket === current(),
      "Only active incidents accept customer reports.",
    );
    const ref = String(input).trim().toUpperCase();
    check(
      ticket.site.attempts.some((a) => a.ref === ref && !a.policy),
      "Enter a failed purchase reference from this incident.",
    );
    ticket.linked ??= [];
    if (!ticket.linked.includes(ref)) {
      ticket.linked.push(ref);
      append(ticket, actor, "Customer report attached · " + ref);
    }
    return view(run);
  }
  if (op === "begin") {
    check(
      ticket?.telemetry && ticket.diagnosis?.confirmed,
      "No record for this run",
    );
    const trial = id("TRIAL");
    const assisted = input === "assisted";
    const t = ticket.telemetry;
    trials.set(trial, { start: Date.now(), run, assisted, actor, wrong: [] });
    return {
      trial,
      assisted,
      logs: t.logs,
      changes: t.changes,
      services: t.services,
      metrics: t.metrics,
      spans: t.spans,
      roots: assisted ? ticket.diagnosis.roots : undefined,
    };
  }
  if (op === "answer") {
    const a = trials.get(input?.trial);
    check(
      ticket?.diagnosis && a && a.run === run && actor === a.actor,
      "This trial expired.",
    );
    check(
      ticket.telemetry &&
        [...ticket.telemetry.services, "checkout, issuance", "Pass"].includes(
          input.guess,
        ),
      "Choose a service.",
    );
    // Grade against observed checks and changed paths, independently of the suggestion.
    const { failed, previous, samples } = ticket.site;
    const expected = steps.filter(
      (k) =>
        failed &&
        previous &&
        failed.routes[k] !== previous.routes[k] &&
        samples.some(
          (p) =>
            p.version === failed.version && p[k] === 404 && p.payment === 200,
        ),
    );
    check(expected.length, "No independent result for this trial.");
    const correct = input.guess === expected.join(", ");
    if (!correct && input.guess !== "Pass") {
      if (!a.wrong.includes(input.guess)) a.wrong.push(input.guess);
      return { retry: true, wrong: a.wrong };
    }
    trials.delete(input.trial);
    const result = {
      incident: ticket.id,
      assisted: a.assisted,
      ms: Date.now() - a.start,
      guess: String(input.guess).slice(0, 100),
      correct,
      wrong: a.wrong,
      at: now(),
    };
    book.trials.push(result);
    persist();
    return result;
  }
  if (op === "comment" || op === "assign") {
    check(ticket && ticket === current(), "This incident is read-only.");
    check(
      typeof input === "string" && input.trim() && input.length <= 600,
      "Enter a short note.",
      400,
    );
    if (op === "assign") ticket.owner = input.trim().slice(0, 50);
    append(
      ticket,
      actor,
      op === "assign" ? "Assigned to " + ticket.owner : input.trim(),
    );
    return view(run);
  }
  check(role === "approver", "Approver access required", 403);
  if (op === "compare") {
    check(ticket?.telemetry && geminiConfigured(), "Gemini is not configured.");
    check(ticket !== recording, "The backup drill is read-only.");
    const data = ticket.telemetry;
    const [raw, v] = await Promise.all([
      baselineRawLogPrompt(data),
      investigate(structuredClone(data), { useGemini: true }),
    ]);
    ticket.comparison = {
      raw: raw.ok ? raw.ranked[0] : "Unavailable",
      review: cleanReview(v),
    };
    append(
      ticket,
      actor,
      "Compared AI and raw log prompt on the saved window.",
    );
    return view(run);
  }
  if (polling) await polling;
  check(!locked, "Another change is in progress.");
  locked = true;
  try {
    check(
      site && !fault && site.run === run && site.active.version === version,
      "This run changed. Refresh and review.",
    );
    const t = current();
    const release = async (op: string, extra: object = {}) => {
      const next = await call<Site>(
        shop + "/internal/release",
        { op, run, version, ...extra },
        40000,
      );
      site = next;
      if (t && next.run === t.run) t.site = next;
    };
    if (op === "reset") {
      if (t) append(t, actor, "Closed rehearsal. Evidence saved.");
      await release("reset");
      return view();
    }
    if (op === "publish") {
      check(!t || site.protected, "Open a fresh rehearsal first.");
      const profile =
        input === "blind"
          ? Math.random() > 0.5
            ? "payment"
            : "policy"
          : input;
      await release("publish", { profile });
      return view();
    }
    check(t?.diagnosis, "Wait for the investigation.");
    switch (op) {
      case "block":
        check(!t.applied && !t.denied, "Already decided");
        t.denied = true;
        append(t, actor, "Blocked rollback. No change made.");
        break;
      case "reopen":
        check(t.denied && !t.applied, "Nothing to review");
        t.denied = false;
        append(t, actor, "Reopened for review.");
        break;
      case "restore": {
        check(
          t.diagnosis.confirmed &&
            !t.denied &&
            !t.applied &&
            site.failed?.version === version,
          "No verified repair available",
        );
        check(
          Date.now() - Date.parse(t.opened) < 600000,
          "Proposal expired. Start a fresh rehearsal.",
        );
        const roots: Step[] = t.diagnosis.roots;
        check(
          site.samples.length >= 2 &&
            site.samples
              .slice(-2)
              .every(
                (r) => r.payment === 200 && roots.every((k) => r[k] === 404),
              ) &&
            Date.now() - Date.parse(site.samples.at(-1)!.at) < 3500,
          "Live evidence changed. Repair paused.",
        );
        append(t, actor, "Approved rollback of " + version);
        await release("restore");
        t.applied = t.site.active.at;
        append(
          t,
          "Kaval",
          "Trial passed. Restored " +
            t.site.active.version +
            ". Waiting for purchase verification.",
        );
        break;
      }
      case "prepare":
        check(t.verified, "Verify the original quote first");
        await release("prepare");
        append(
          t,
          actor,
          "Prepared " +
            t.site.proof!.green.revision +
            " · tests " +
            (t.site.proof!.ready ? "passed" : "failed"),
        );
        break;
      case "activate":
        check(
          t.verified && input === t.site.proof?.green.revision,
          "Review is stale.",
        );
        await release("activate", { review: input });
        append(t, actor, "Reviewed and released " + input);
        break;
      case "challenge":
        await release("challenge");
        append(
          t,
          actor,
          "Rejected the original bad release. " + t.site.blocked,
        );
        break;
      default:
        throw new Failure("Invalid operation", 400);
    }
    return view();
  } catch (e) {
    if (ticket)
      append(
        ticket,
        "Policy",
        "Refused " +
          op +
          " · " +
          (e instanceof Failure ? e.message : "Service unavailable"),
      );
    throw e;
  } finally {
    locked = false;
  }
});
