import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import {
  base,
  port,
  home,
  id,
  check,
  internal,
  listen,
  read,
  Failure,
} from "../../shared";
import {
  diagnosed,
  eventId,
  minimum,
  normal,
  proposed,
  verified,
  type Probe,
  type State,
  type Release,
} from "../contract";
import {
  confirm,
  compareDelay,
  relinquish,
  empty,
  hold,
  inventory,
  simulate,
  type Ledger,
} from "./booking";
import { accepts } from "../release/guard.mjs";
import { accepts as acceptsRehearsal } from "../rehearsal/guard.mjs";
import {
  fixtureFor,
  prepare,
  sample,
  validated,
  type Review,
} from "../correction";
type Store = { ledger: Ledger; state: State; review?: Review };
const file = join(home, "ticketing.json");
function fresh(): Store {
  const baseline = {
    version: id("REL"),
    seconds: sample.seconds,
    label: "Main entrance",
    at: Date.now(),
    guarded: true,
  };
  check(simulate(baseline).ticket, "Invalid baseline");
  return {
    ledger: empty(),
    state: {
      run: id("NIGHT"),
      active: baseline,
      baseline,
      paired: false,
      attempts: [],
      audit: [],
    },
  };
}
let store: Store = existsSync(file)
  ? JSON.parse(readFileSync(file, "utf8"))
  : fresh();
function save() {
  writeFileSync(file + ".new", JSON.stringify(store));
  renameSync(file + ".new", file);
}
save();
const note = (actor: string, action: string) =>
  store.state.audit.push({ actor, action, at: Date.now() });
function snapshot() {
  const { state, review } = store;
  return { state, review };
}
export type Snapshot = ReturnType<typeof snapshot>;
function probe(release: Release): Probe {
  const a = simulate(release);
  return {
    version: a.version,
    ref: a.ref,
    created: a.created,
    expires: a.expires,
    at: a.at,
    passed: !!a.ticket && a.seconds === normal && a.at < a.expires,
  };
}
async function change(body: Awaited<ReturnType<typeof read>>) {
  const { op, actor, run, version, input } = body;
  const s = store.state;
  check(
    run === s.run && version === s.active.version,
    "Stale run or release. Refresh before approving.",
  );
  check(
    typeof actor === "string" && actor.length > 0,
    "Operator missing.",
    403,
  );
  if (op === "reset") {
    writeFileSync(join(home, s.run + ".json"), JSON.stringify(snapshot()));
    store = fresh();
    note(actor, "Started a clean rehearsal");
    return;
  }
  if (op === "pair") {
    check(!s.paired, "Already connected.");
    s.paired = true;
    note(actor, "Connected Night Shift · monitoring only");
    return;
  }
  check(s.paired, "Connect the application first.");
  const proposal = proposed(s);
  if (op === "publish" || op === "rehearse") {
    const injecting = op === "rehearse";
    if (injecting)
      check(
        !s.failed && !s.released && s.active.version === s.baseline.version,
        "A rehearsal fault requires a fresh baseline.",
      );
    check(
      !s.failed || s.released,
      "Finish this incident or reset the rehearsal.",
    );
    const seconds = input?.seconds ?? sample.seconds;
    check(
      Number.isInteger(seconds) && seconds >= 1 && seconds <= 900,
      "Use 1 to 900 whole seconds.",
      400,
    );
    if (injecting)
      check(
        seconds < minimum,
        "Choose 1–29 seconds for the rehearsal fault.",
        400,
      );
    const validate = injecting
      ? acceptsRehearsal
      : s.released
        ? (await validated(s.run, store.review!, s.failed!)).validate
        : accepts;
    if (!validate(seconds)) {
      s.blocked = "Rejected " + seconds + "s · running version unchanged";
      note(actor, s.blocked);
      return;
    }
    const next = {
      version: id("REL"),
      seconds,
      label: sample.label,
      at: Date.now(),
      guarded: !injecting,
    };
    if (injecting) s.failed = next;
    s.active = next;
    delete s.blocked;
    note(
      actor,
      (injecting ? "Rehearsal fault · " : "Published ") +
        next.version +
        " · " +
        seconds +
        "s · " +
        next.label,
    );
    return;
  }
  if (op === "grant" || op === "restore") {
    check(
      proposal &&
        input?.incident === proposal.incident &&
        input.from === proposal.from &&
        input.to === proposal.to &&
        input.version === proposal.version &&
        input.run === proposal.run &&
        Object.keys(input).length === 5,
      "The repair does not match this incident.",
    );
    check(
      Date.now() - diagnosed(s)!.at < 600000,
      "Approval expired. Start a new rehearsal.",
    );
    if (op === "grant") {
      check(!s.grant, "Already granted.");
      s.grant = proposal.incident;
      note(
        actor,
        "Granted one restore for " + s.grant + " on " + proposal.version,
      );
      return;
    }
    check(
      s.grant === proposal.incident,
      "Monitoring only. Grant this specific repair first.",
      403,
    );
    check(
      s.failed && compareDelay(s.failed, s.baseline, diagnosed(s)!).verified,
      "Replaying this checkout did not isolate the duration change.",
    );
    delete s.grant;
    s.active = s.restored = {
      ...s.active,
      seconds: s.baseline.seconds,
      version: id("FIX"),
      at: Date.now(),
    };
    note(
      actor,
      "Approved " +
        proposal.incident +
        " · " +
        proposal.from +
        "s → " +
        s.active.seconds +
        "s on new holds · " +
        s.active.version,
    );
    return;
  }
  if (op === "verify") {
    check(
      s.restored && s.active.version === s.restored.version,
      "Restore the service first.",
    );
    s.verification = probe(s.active);
    note(
      "Independent checkout",
      s.verification.ref +
        (verified(s) ? " succeeded" : " failed") +
        " · isolated inventory",
    );
    return;
  }
  check(
    verified(s) &&
      s.failed &&
      s.restored?.version === s.active.version &&
      !s.released,
    "Verified recovery required.",
  );
  if (op === "prepare") {
    const a = diagnosed(s)!;
    const fixture = fixtureFor(s.failed, a.at - a.created, input.alternate);
    store.review = await prepare(
      s.run,
      s.failed,
      fixture,
      input.edit,
      input.origin,
    );
    note(
      actor,
      "Reviewed tests for " + store.review.head + " · " + store.review.origin,
    );
    return;
  }
  if (op === "release") {
    const review = store.review;
    check(
      review && review.head === input?.head && review.at === input?.at,
      "Review changed. Inspect the latest tests.",
    );
    const { configuration } = await validated(s.run, review, s.failed);
    const test = probe(s.active);
    check(
      test.passed && test.version === s.restored.version,
      "Fresh verification failed.",
    );
    const candidate = {
      ...s.active,
      ...configuration,
      version: review.head,
      at: Date.now(),
      guarded: true,
    };
    check(probe(candidate).passed, "Candidate checkout failed.");
    s.active = s.released = candidate;
    note(
      actor,
      "Approved local release " +
        review.head +
        " after fresh checkout " +
        test.ref,
    );
    return;
  }
  throw new Failure("Unsupported operation", 400);
}
const files: Record<string, [string, string]> = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/embed": ["index.html", "text/html; charset=utf-8"],
  "/style.css": ["style.css", "text/css"],
  "/app.js": ["app.js", "text/javascript"],
};
let busy = false;
listen(base + (port + 3), async (req, res, path) => {
  if (req.method === "GET" && path === "/geist.woff2") {
    res.setHeader("Content-Type", "font/woff2");
    res.end(
      readFileSync(
        join(
          process.cwd(),
          "node_modules",
          "@fontsource-variable",
          "geist",
          "files",
          "geist-latin-wght-normal.woff2",
        ),
      ),
    );
    return;
  }
  if (req.method === "GET" && Object.hasOwn(files, path)) {
    const [name, mime] = files[path];
    res.setHeader("Content-Type", mime);
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; base-uri 'none'; frame-ancestors " +
        (path === "/embed" && process.env.KAVAL_APP_PORT
          ? base + Number(process.env.KAVAL_APP_PORT)
          : "'none'"),
    );
    res.end(
      readFileSync(join(process.cwd(), "lab", "ticketing", "site", name)),
    );
    return;
  }
  const s = store.state;
  if (path === "/api/seats" && req.method === "GET") {
    return {
      run: s.run,
      now: Date.now(),
      event: eventId,
      active: s.active,
      ...inventory(store.ledger, Date.now()),
    };
  }
  if (path === "/internal") {
    internal(req);
    if (req.method === "GET") return snapshot();
    const body = await read(req);
    check(!busy, "Release in progress.");
    busy = true;
    try {
      await change(body);
      save();
      return snapshot();
    } catch (err) {
      note(
        body.actor || "Operator",
        "Refused " +
          String(body.op).slice(0, 32) +
          " · " +
          (err instanceof Failure ? err.message : "Release unavailable"),
      );
      save();
      throw err;
    } finally {
      busy = false;
    }
  }
  check(
    req.method === "POST" &&
      ["/api/hold", "/api/confirm", "/api/relinquish"].includes(path),
    "Unknown request",
    404,
  );
  check(
    req.headers["content-type"]?.startsWith("application/json"),
    "Send JSON",
    400,
  );
  const body = await read(req);
  check(
    !busy && s === store.state && body.run === s.run,
    "The rehearsal changed. Refresh the page.",
  );
  check(
    typeof body.key === "string" && /^[a-f0-9-]{36}$/i.test(body.key),
    "Invalid booking key",
    400,
  );
  if (path === "/api/hold") {
    const h = hold(store.ledger, s.active, body.key, body.seat, Date.now());
    save();
    return { ...h, now: Date.now() };
  }
  if (path === "/api/relinquish") {
    relinquish(store.ledger, body.key, body.hold);
    save();
    return { released: true };
  }
  const a = confirm(store.ledger, body.key, body.hold, Date.now());
  if (!s.attempts.some((x) => x.ref === a.ref)) {
    s.attempts.push(a);
    if (a.outcome === "expired")
      note(
        "Box office",
        a.ref + " · " + a.booking + " expired on " + a.version,
      );
    else
      note(
        "Box office",
        a.booking + " · " + a.ticket + " issued for " + a.seat,
      );
    save();
  }
  return a;
});
