const $ = (s) => document.querySelector(s);
const plans = [
  {
    name: "Essential",
    cover: "$50,000",
    bags: "$500",
    cancel: "$1,000",
    desc: "The basics for a short break.",
  },
  {
    name: "Explorer",
    cover: "$150,000",
    bags: "$1,500",
    cancel: "$3,500",
    desc: "Extra cover for the unexpected.",
  },
  {
    name: "Signature",
    cover: "$500,000",
    bags: "$3,000",
    cancel: "$7,500",
    desc: "Our highest limits, coast to coast.",
  },
];
const fmt = (v) => "₹" + Number(v).toLocaleString("en-IN");
const icons = {
  arrow: "M4 12h16m-6-6 6 6-6 6",
  check: "m4 12 5 5L20 6",
  shield: "m12 2 9 4v6q0 6-9 10-9-4-9-10V6z M8 12l3 3 5-6",
  plane: "m3 5 3-1 6 5 7-3q4-1 2 2l-7 5 1 7-2 1-4-6-4 1-3-2 1-1 3-1Z",
  card: "M2 5h20v14H2zM2 10h20m-17 5h3",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3",
  bag: "M4 7h16v14H4zM9 7V3h6v4M9 11v6m6-6v6",
  heart: "M12 21 3 12C-3 3 9 0 12 7c3-7 15-4 9 5Z",
  back: "M20 12H4m6 6-6-6 6-6",
  alert: "M12 8v5m0 3v.5M12 2a10 10 0 1 0 .01 0",
  clock: "M12 2a10 10 0 1 0 .01 0M12 6v6l4 2",
};
const icon = (k) =>
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' +
  icons[k] +
  '"/></svg>';
let selected = 1,
  quote,
  fail,
  info,
  waiting = false;
const main = $("#main");
$("#help").onclick = () => $("#support").showModal();
const saved = "atlas.purchase";
async function post(path, data) {
  const r = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  });
  const body = await r.json();
  if (!r.ok && !(r.status === 502 && body.ref))
    throw Error(body.error || "Please retry.");
  return body;
}
async function run(button, fn) {
  if (waiting) return;
  waiting = true;
  button.disabled = true;
  const html = button.innerHTML;
  button.textContent = "Please wait…";
  try {
    await fn();
  } catch (e) {
    $("#notice").textContent = e.message;
  } finally {
    button.innerHTML = html;
    button.disabled = false;
    waiting = false;
  }
}
function progress(step) {
  return (
    "<ol>" +
    ["Select cover", "Review & pay", "Confirmation"]
      .map(
        (name, i) =>
          '<li class="' +
          (step === i ? "here" : step > i ? "done" : "") +
          '" ' +
          (step === i ? 'aria-current="step"' : "") +
          "><b>" +
          (step > i ? icon("check") : i + 1) +
          "</b>" +
          name +
          "</li>",
      )
      .join("") +
    "</ol>"
  );
}
const hero =
  '<div class="art"><img src="/coast.svg" alt="Illustration of a sailing boat and terraced Italian coastal village at sunset"></div>';
function start() {
  quote = null;
  fail = null;
  sessionStorage.removeItem(saved);
  main.innerHTML =
    '<section class="hero"><div class="copy"><small>' +
    icon("plane") +
    ' International travel</small><h1>Go a little<br><i>farther.</i></h1><p>From lost bags to a change of plans, take cover that travels with you.</p><div class="trip"><b>India ' +
    icon("arrow") +
    " Italy</b><span>7 days</span><span>1 traveller</span></div></div>" +
    hero +
    '</section><section class="picker"><div class="row"><h2>Choose your cover</h2><span>One-time premium · All taxes included</span></div><div id="plans"></div><div class="row continue"><span>' +
    icon("shield") +
    ' 24/7 trip assistance with every plan</span><span id="selected-plan" aria-live="polite"></span><button id="next" class="primary"></button></div></section><p id="notice" role="alert"></p>';
  $("#plans").innerHTML = plans
    .map(
      (p, i) =>
        '<button data-plan="' +
        i +
        '" class="choice"><span class="row"><strong>' +
        p.name +
        "</strong>" +
        (i === 1 ? "<em>Popular</em>" : "") +
        '<b class="radio">' +
        icon("check") +
        '</b></span><span class="price">' +
        fmt(info.plans[p.name]) +
        "</span><span>" +
        p.desc +
        '</span><span class="benefits">' +
        benefits(p) +
        "</span></button>",
    )
    .join("");
  function pick(i) {
    selected = i;
    $("#selected-plan").textContent = plans[i].name + " selected · 7 days";
    document
      .querySelectorAll(".choice")
      .forEach((el, k) =>
        el.setAttribute("aria-pressed", i === k ? "true" : "false"),
      );
    $("#next").innerHTML =
      "Review quote · " + fmt(info.plans[plans[i].name]) + icon("arrow");
  }
  pick(selected);
  document
    .querySelectorAll(".choice")
    .forEach((el) => (el.onclick = () => pick(Number(el.dataset.plan))));
  $("#next").onclick = (e) =>
    run(e.currentTarget, async () => {
      quote = await post("/quotes", { plan: plans[selected].name });
      save();
      review();
      window.scrollTo(0, 0);
    });
}
function benefits(p) {
  return [
    ["heart", "Medical", p.cover],
    ["bag", "Baggage", p.bags],
    ["clock", "Cancellation", p.cancel],
  ]
    .map(([k, t, n]) => "<span>" + icon(k) + t + "<b>" + n + "</b></span>")
    .join("");
}
function save() {
  sessionStorage.setItem(saved, JSON.stringify({ key: quote.id, ref: fail }));
}
function summary() {
  return (
    '<aside class="summary">' +
    hero +
    '<div class="details"><small>' +
    icon("plane") +
    " India to Italy</small><h2>" +
    quote.plan +
    ' cover</h2><p>7 days · Single trip · 1 adult</p><div class="benefits">' +
    benefits(plans[selected]) +
    '</div><div class="row total">Total premium <b>' +
    fmt(quote.price) +
    "</b></div></div></aside>"
  );
}
function review() {
  const failed = Boolean(fail);
  main.innerHTML =
    progress(1) +
    '<div class="checkout"><section class="pay"><button id="back">' +
    icon("back") +
    ' Change plan</button><h1>Review & pay</h1><p>One last step before your Italian getaway.</p><div class="line"><small>Traveller</small><strong>Riya Sen</strong><span>Adult · Sample profile</span></div><div class="line"><small>Payment method</small><div class="method">' +
    icon("card") +
    " Test card •••• 4242 <em>Sandbox</em></div></div>" +
    (failed
      ? '<div class="error" role="alert">' +
        icon("alert") +
        '<div><strong>We couldn’t complete your purchase.</strong><p>No payment was taken. Your quote is safe.</p><div>Support reference <b id="ref"></b></div><div id="recovery"></div></div></div>'
      : "") +
    '<button class="primary" id="pay">' +
    (failed ? "Retry payment" : "Pay " + fmt(quote.price)) +
    icon("arrow") +
    '</button><p class="muted">' +
    icon("lock") +
    ' Test transaction · No real charge</p><p id="notice" role="alert"></p></section>' +
    summary() +
    "</div>";
  if (failed) $("#ref").textContent = fail;
  $("#back").onclick = () => {
    if (!waiting) start();
  };
  $("#pay").onclick = (e) =>
    run(e.currentTarget, async () => {
      const res = await post("/purchase", { quote: quote.id });
      if (res.policy) {
        quote = res;
        fail = null;
        save();
        receipt();
      } else {
        fail = res.ref;
        save();
        review();
        await status();
        $("#ref").scrollIntoView({ block: "center" });
      }
    });
}
function receipt() {
  main.innerHTML =
    progress(2) +
    '<div class="checkout"><section class="pay"><div class="tick">' +
    icon("check") +
    '</div><h1>You’re all set.</h1><p>Your test policy for Italy is confirmed. Enjoy the journey, Riya.</p><div class="line"><small>Policy number</small><strong>' +
    quote.policy +
    "</strong><span>Atlas " +
    quote.plan +
    " · " +
    fmt(quote.price) +
    ' paid with test card</span></div><button class="primary" id="again">Start another quote ' +
    icon("arrow") +
    '</button><p class="muted">For demonstration only. This is not a valid policy.</p></section>' +
    summary() +
    "</div>";
  $("#again").onclick = () => {
    start();
    window.scrollTo(0, 0);
  };
  window.scrollTo(0, 0);
}
async function status() {
  try {
    info = await (await fetch("/status")).json();
    $("#version").textContent = "Release " + info.version;
    $("#help-label").textContent = info.support;
    if ($("#recovery"))
      $("#recovery").textContent = info.ready
        ? "Checkout is available again. You can retry."
        : "We’re checking availability…";
  } catch {
    if ($("#recovery"))
      $("#recovery").textContent = "Waiting for a connection…";
  }
}
async function init() {
  await status();
  if (!info) {
    main.innerHTML = '<p role="alert">Unable to load plans. Please reload.</p>';
    return;
  }
  try {
    const prior = JSON.parse(sessionStorage.getItem(saved));
    if (prior) {
      quote = await post("/quote", { quote: prior.key });
      if (quote) {
        selected = plans.findIndex((p) => p.name === quote.plan);
        fail = prior.ref;
        return quote.policy ? receipt() : review();
      }
    }
  } catch {
    sessionStorage.removeItem(saved);
  }
  start();
}
init();
setInterval(status, 1800);
