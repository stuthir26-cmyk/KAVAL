const embedded = location.pathname === "/embed";
document.documentElement.classList.toggle("embedded", embedded);
const el = (id) => document.getElementById(id);
const art = el("waves");
for (let i = 0; i < 46; i++) {
  const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
  const y = 40 + i * 4;
  line.setAttribute(
    "d",
    "M -10 " +
      (y + 60) +
      " C 140 " +
      (y - 170) +
      " 198 " +
      (y + 160) +
      " 310 " +
      (y - 14) +
      " S 490 " +
      (y - 80) +
      " 640 " +
      (y - 20),
  );
  line.setAttribute("fill", "none");
  line.setAttribute("stroke", i < 18 ? "#ff7040" : "#ffab72");
  line.setAttribute("stroke-width", i % 7 === 0 ? "3" : "1.4");
  art.append(line);
}
const buttons = new Map();
let state,
  delta = 0,
  selected = "",
  reservation,
  result,
  busy = false,
  error = "";
let key = sessionStorage.getItem("shopper") || crypto.randomUUID();
function persist() {
  sessionStorage.setItem("shopper", key);
  sessionStorage.setItem(
    "checkout",
    JSON.stringify({ run: state.run, selected, reservation, result }),
  );
}
function clear() {
  key = crypto.randomUUID();
  reservation = result = undefined;
  error = selected = "";
}
function remaining() {
  return reservation
    ? Math.max(0, Math.ceil((reservation.expires - Date.now() - delta) / 1000))
    : 0;
}
function tick() {
  const timer = el("timer");
  timer.hidden = !reservation || !!result;
  const progress = el("remaining");
  progress.hidden = timer.hidden;
  if (timer.hidden) return;
  const left = remaining();
  progress.max = reservation.seconds;
  progress.value = left;
  timer.classList.toggle("urgent", left <= 10);
  progress.classList.toggle("urgent", left <= 10);
  timer.textContent = left
    ? "Held for " +
      Math.floor(left / 60) +
      ":" +
      String(left % 60).padStart(2, "0")
    : "Hold elapsed · Check availability";
}
for (const row of "ABCDE") {
  const box = document.createElement("div");
  box.className = "row";
  const label = document.createElement("b");
  label.textContent = row;
  box.append(label);
  for (let n = 1; n <= 12; n++) {
    const seat = row + n;
    const btn = document.createElement("button");
    btn.textContent = n;
    btn.setAttribute("aria-label", "Seat " + seat);
    btn.onclick = () => {
      if (result?.ticket || (reservation && !result)) return;
      selected = seat;
      error = "";
      persist();
      render();
      if (matchMedia("(max-width: 740px)").matches) {
        el("primary").scrollIntoView({ block: "nearest", behavior: "instant" });
      }
    };
    box.append(btn);
    buttons.set(seat, btn);
  }
  el("map").append(box);
}
function render() {
  if (!state) return;
  const { held, taken, active } = state;
  const done = !!result?.ticket,
    failed = result?.outcome === "expired",
    live = !!reservation && !result;
  document.body.dataset.step = done
    ? "receipt"
    : live
      ? "checkout"
      : failed
        ? "retry"
        : "select";
  el("change").hidden = !live;
  el("change").disabled = busy;
  el("save").hidden = !done;
  const unavailable = (seat) => taken.includes(seat) || held.includes(seat);
  const lost = failed && unavailable(result.seat);
  if (!live && !done && unavailable(selected)) selected = "";
  // An expiry can arrive before the next inventory poll removes our old hold.
  if (failed && !selected && !lost) selected = result.seat;
  for (const [seat, b] of buttons) {
    const mine = seat === selected;
    b.className =
      mine && (live || done)
        ? ""
        : taken.includes(seat)
          ? "sold"
          : held.includes(seat)
            ? "held"
            : "";
    b.disabled = busy || live || done || unavailable(seat);
    b.setAttribute("aria-pressed", String(mine));
  }
  el("available").textContent =
    buttons.size - held.length - taken.length + " available";
  el("version").textContent = active.version;
  el("access").textContent = active.label;
  el("phase").textContent = done
    ? "03 / CONFIRMED"
    : live
      ? "02 / CHECKOUT"
      : failed
        ? "02 / RETRY"
        : "01 / SELECTION";
  el("title").textContent = done
    ? "You're going!"
    : live
      ? "Review booking"
      : failed
        ? "Hold expired"
        : "Your ticket";
  el("seat").textContent = selected || "Choose a seat";
  el("reference").textContent = result
    ? result.booking + " · " + result.ref
    : reservation?.booking || "";
  el("notice").className = done && !error ? "success" : "";
  el("notice").textContent =
    error ||
    (done
      ? "Entry confirmed · " + result.ticket
      : failed
        ? lost
          ? "Another guest has " +
            result.seat +
            ". Choose a different seat. No charge was made."
          : active.version !== result.version && active.seconds >= 30
            ? "Reservations are open. Retry with the same booking reference."
            : "Your reservation ended before checkout. No charge was made. Please retry."
        : "");
  el("barcode").hidden = !done;
  const primary = el("primary");
  primary.disabled = busy || (!selected && !done);
  primary.className = live || failed ? "active" : "";
  primary.textContent = busy
    ? "Please wait…"
    : done
      ? "Book another seat"
      : live
        ? "Confirm booking"
        : failed && selected
          ? "Retry " + selected
          : "Hold " + (selected || "seat");
  el("detail").textContent = done
    ? "Demo ticket · Keep this reference"
    : live
      ? "No real payment · Confirm to issue your ticket"
      : "Local checkout · No real payment";
  tick();
}
let polling = false,
  seq = 0;
async function refresh() {
  if (busy || polling) return;
  const version = seq;
  polling = true;
  try {
    const response = await fetch("/api/seats");
    if (!response.ok) throw Error();
    const next = await response.json();
    if (version !== seq) return;
    if (!state) {
      const prev = JSON.parse(sessionStorage.getItem("checkout") || "{}");
      if (prev.run === next.run) {
        selected = prev.selected;
        reservation = prev.reservation;
        result = prev.result;
      } else clear();
    } else if (next.run !== state.run) clear();
    state = next;
    delta = next.now - Date.now();
    if (error.startsWith("Reconnecting")) error = "";
    render();
  } catch {
    error = "Reconnecting to the box office…";
    el("notice").textContent = error;
  } finally {
    polling = false;
  }
}
el("primary").onclick = () => submit(false);
el("change").onclick = () => submit(true);
el("save").onclick = () => {
  if (!result?.ticket) return;
  const lines = [
    "NIGHT SHIFT    /    DEMO TICKET",
    "After Hours",
    "16 Jan 2027, 8 PM · The Foundry, Bengaluru",
    "",
    "Seat " + result.seat,
    "Ticket " + result.ticket,
    "Booking " + result.booking,
    "Confirmed " +
      new Date(result.at).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
      }) +
      " IST",
    "",
    "Sample admission only. No money was charged.",
  ];
  const a = document.createElement("a");
  a.download = result.ticket + ".txt";
  a.href = URL.createObjectURL(
    new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" }),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
async function submit(release) {
  if (!state || busy) return;
  if (result?.ticket) {
    clear();
    persist();
    render();
    return;
  }
  busy = true;
  seq++;
  error = "";
  render();
  try {
    const purchase = reservation && !result;
    const r = await fetch(
      release ? "/api/relinquish" : purchase ? "/api/confirm" : "/api/hold",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          key,
          run: state.run,
          seat: selected,
          hold: reservation?.hold,
        }),
      },
    );
    const body = await r.json();
    if (!r.ok) throw Error(body.error);
    if (release) {
      reservation = undefined;
      result = undefined;
      selected = "";
    } else if (purchase) result = body;
    else {
      result = undefined;
      reservation = body;
      delta = body.now - Date.now();
    }
    persist();
  } catch (e) {
    error = e.message || "The box office is unavailable. Try again.";
  } finally {
    busy = false;
    render();
    await refresh();
    if (release) el("map").querySelector("button:enabled")?.focus();
    else if (!el("primary").disabled)
      el("primary").focus({ preventScroll: true });
  }
}
void refresh();
setInterval(refresh, 1200);
setInterval(tick, 230);
