// skydive_v2: the page Skydive answers the controller on. It shows what an API model gets in each call (the system
// prompt and the message's text), the live camera in place of the call's pictures (runda 2026-12-18), the hand of the
// message on the 3D model, and one box for the reply. Check asks the server to read the reply as the runner does; Send
// is open only for the text that has just passed Check.
import * as view3d from "./view3d.js?v=bd46d82779";

const $ = (id) => document.getElementById(id);
const API = window.SKYDIVE_API || "";                   // the website: the relay; on the hand computer: this server
const V = window.SKYDIVE_VERSION ? "?v=" + window.SKYDIVE_VERSION : "";
const KEY = (() => {                                     // the website: #key=... once, then kept for this tab
  const m = location.hash.match(/key=([^&]+)/);
  if (m) { sessionStorage.setItem("skydive_v2_key", decodeURIComponent(m[1])); history.replaceState(null, "", location.pathname); }
  return sessionStorage.getItem("skydive_v2_key") || "";
})();
const POLL_MS = 1500;
const REFUSED_MS = 60000;            // key refused or address locked: ask once a minute, the camera waits (one wrong key
                                     // asked over and over must never lock the lab's shared address out)
const KEY_WHERE = "Open the link that ends in #key=... (the key is in ~/.config/skydive/v2_key on the hand computer).";
let refused = false;

let ep = null, st = null, req = null, reqKey = null, checked = null, busy = false;
const CAM_MS = 700, CAM_RETRY_MS = 1500;                 // the live camera: the next picture this long after one arrives

async function api(path, body) {
  const opt = { headers: {}, cache: "no-store" };
  if (KEY) opt.headers["X-Board-Key"] = KEY;
  if (body !== undefined) { opt.method = "POST"; opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(body); }
  const r = await fetch(API + path, opt);
  if (!r.ok) throw await failure(r);
  return r.json();
}
async function failure(r) {                // an Error carrying the HTTP status and the other side's own words
  const t = await r.text();
  let said = t.slice(0, 300);
  try { said = JSON.parse(t).error || said; } catch (_) { /* not JSON */ }
  return Object.assign(new Error(`${r.status} ${said}`), { status: r.status, said });
}
// what went wrong between this page and the hand computer: [chip, the whole story]
function trouble(e) {
  if (e.status === 403) return ["Key not accepted", "The hand computer did not accept this page's key: " + e.said + ". "
    + KEY_WHERE + " Trying again once a minute."];
  if (e.status === 429) return ["Locked for 10 minutes", "Too many wrong keys reached the hand computer from this "
    + "network (" + e.said + "). Close any page with an old key; trying again once a minute."];
  if (e.status) return ["No connection: retrying…", e.said];
  return ["No connection: retrying…", "The relay does not answer (" + e.message + ")."];
}
// the live camera: camera.jpg asked again shortly after the last one arrived (the relay carries no stream; the
// picture needs the key, so it is fetched, not put in an <img src>)
let camUrl = null;
async function camLoop() {
  let wait = CAM_MS;
  try {
    if (refused) { setTimeout(camLoop, 1000); return; }   // the poll asks again; the camera waits for it
    const r = await fetch(API + "/api/live/camera.jpg?t=" + Date.now(), { headers: KEY ? { "X-Board-Key": KEY } : {}, cache: "no-store" });
    if (!r.ok) throw r.status === 404 ? new Error("no picture yet") : await failure(r);
    const u = URL.createObjectURL(await r.blob()), old = camUrl;
    camUrl = u;
    $("cam").src = u;
    if (!$("zoom").classList.contains("hidden")) $("zoomImg").src = u;
    $("camNone").classList.add("hidden");
    if (old) setTimeout(() => URL.revokeObjectURL(old), 2000);
  } catch (e) {
    if (e.status === 403 || e.status === 429) refused = true;
    $("camNone").textContent = "No camera picture: " + (e.status ? trouble(e)[1] : e.message);
    $("camNone").classList.remove("hidden");
    wait = CAM_RETRY_MS;
  }
  setTimeout(camLoop, wait);
}

function chip(text, cls) { const c = $("chip"); c.textContent = text; c.className = "chip " + (cls || ""); }
const draftKey = () => (st && req ? `skydive_v2_draft:${st.id}:${req.n}` : null);

// the message's text as sent, word for word (its pictures left out: the live camera is on the left); only shown:
// its section names in bold
function showMessage(text) {
  const pre = $("msg");
  pre.textContent = "";
  for (const line of text.split("\n")) {
    const m = line.match(/^([A-Z][A-Z0-9 _()'/,-]*?:)(.*)$/);
    if (m && m[1].length > 3) { const b = document.createElement("b"); b.textContent = m[1]; pre.append(b, m[2]); }
    else pre.append(line);
    pre.append("\n");
  }
}

function setCheck(cls, text) { const o = $("checkOut"); o.className = "checkout " + cls; o.textContent = text; }

function summary(kind, v) {
  if (kind === "plan") {
    const names = v.stages.map((s, i) => `${i + 1}. ${s.name || "(no name)"}`).join(", ");
    return `a plan of ${v.stages.length} stage${v.stages.length === 1 ? "" : "s"} (${names}), ` +
      `done_when: ${v.done_when.length ? v.done_when.length + " condition" + (v.done_when.length === 1 ? "" : "s") : "none"}`;
  }
  const n = { adjust: v.stage ? 1 : 0, replan: (v.stages || []).length };
  const more = v.verdict === "adjust" ? ` (stage "${(v.stage && v.stage.name) || "?"}")`
    : v.verdict === "replan" ? ` (${n.replan} stage${n.replan === 1 ? "" : "s"}${v.done_when ? ", new done_when" : ""})` : "";
  return `verdict "${v.verdict}"${more}`;
}

function renderTurn() {
  const ta = $("reply"), mine = st && st.phase === "your_turn" && req && !req.answered;
  ta.disabled = !mine || busy;
  $("btnCheck").disabled = !mine || busy || !ta.value.trim();
  $("btnSend").disabled = !mine || busy || !checked || checked.text !== ta.value || !checked.ok;
  $("sendNote").textContent = !mine ? "" : checked && checked.ok && checked.text === ta.value ? "passed Check: ready to send"
    : checked && checked.text !== ta.value ? "changed since Check: check again" : "";
}

async function showRequest() {
  const key = st && st.request_n ? `${st.id}:${st.request_n}` : null;
  if (key === reqKey && !(req && st && st.answered !== req.answered)) return;
  const fresh = key !== reqKey;
  reqKey = key;
  if (!key) {
    req = null;
    $("msg").textContent = ""; $("system").textContent = ""; $("msgCap").textContent = "";
    view3d.show("", []);
    return;
  }
  req = await api(`/api/run/${st.id}/request/${st.request_n}`);
  $("system").textContent = req.system;
  showMessage(req.text);
  $("msgCap").textContent = `call ${req.call ?? req.n}${req.call_limit ? " of at most " + req.call_limit : ""} · ` +
    (req.kind === "plan" ? "asks for the plan" : "asks for a verdict");
  view3d.show(req.system, req.reports);
  const ta = $("reply");
  if (fresh) { $("msg").scrollTop = 0; checked = null; setCheck("", ""); }
  if (req.answered) { ta.value = req.reply || ""; setCheck("info", "Sent. The controller runs it; the next call comes here."); }
  else if (fresh) ta.value = localStorage.getItem(draftKey()) || "";
  $("replyCap").textContent = req.kind === "plan" ? 'one JSON object: {"stages": [...], "done_when": [...]}'
    : 'one JSON object: {"verdict": ..., "reason": ...}';
}

function showPhase() {
  if (!st) { chip("No episode. The person at the hand starts one.", ""); return; }
  const n = st.request_n;
  if (st.phase === "booting") { chip("Starting…", "wait"); setCheck("info", "The hand is being set up. Call 1 comes here."); }
  else if (st.phase === "your_turn") chip(`Call ${req && req.call ? req.call : n}: your turn`, "turn");
  else if (st.phase === "running") chip(`Call ${n} sent: the hand is moving`, "wait");
  else {
    const o = st.outcome || {};
    chip("Episode over", "over");
    const how = [o.status, o.reason].filter(Boolean).join(": ");
    setCheck("info", (req && !req.answered ? "The episode ended before this call was answered." : "The episode is over.")
      + (how ? " " + how : ""));
  }
}

async function poll() {
  let next = POLL_MS;
  try {
    const cur = await api("/api/current");
    if (!cur.id) { st = null; ep = null; $("task").textContent = "(no episode yet)"; $("task").className = "muted"; await showRequest(); showPhase(); }
    else {
      ep = cur.id;
      st = await api(`/api/run/${ep}/state`);
      $("task").textContent = st.instruction || "(the task sentence is not known yet)";
      $("task").className = st.instruction ? "" : "muted";
      await showRequest();
      showPhase();
    }
    refused = false;
  } catch (e) {
    const [short, story] = trouble(e);
    chip(short, "over");
    $("chip").title = story;
    refused = e.status === 403 || e.status === 429;
    if (refused) next = REFUSED_MS;
    $("camNone").textContent = story;
    $("camNone").classList.remove("hidden");
  }
  renderTurn();
  setTimeout(poll, next);
}

async function check() {
  const text = $("reply").value;
  busy = true; renderTurn();
  try {
    const out = await api(`/api/run/${st.id}/check`, { n: req.n, text });
    checked = { text, ok: out.ok };
    if (out.ok) {
      const lines = [`✓ Usable: the controller reads ${summary(req.kind, out.value)}.`];
      for (const w of out.repairs || []) lines.push("• " + w);
      for (const w of out.warnings || []) lines.push("! " + w);
      setCheck(out.warnings && out.warnings.length ? "ok" : "ok", lines.join("\n"));
    } else {
      setCheck("bad", "✗ Not usable. What the controller would say:\n" + out.errors.map((e) => "- " + e).join("\n"));
    }
  } catch (e) {
    setCheck("bad", "Check did not reach the hand computer: " + e.message);
  }
  busy = false; renderTurn();
}

async function send() {
  const text = $("reply").value;
  if (!checked || !checked.ok || checked.text !== text) return;
  busy = true; renderTurn();
  try {
    const out = await api(`/api/run/${st.id}/answer`, { n: req.n, text });
    if (out.ok) {
      localStorage.removeItem(draftKey());
      req.answered = true; req.reply = text;
      setCheck("info", "Sent. The controller runs it; the next call comes here.");
    } else {
      checked = { text, ok: false };
      setCheck("bad", "✗ Not sent. What the controller would say:\n" + out.errors.map((e) => "- " + e).join("\n"));
    }
  } catch (e) {
    setCheck("bad", "Send did not reach the hand computer: " + e.message);
  }
  busy = false; renderTurn();
}

$("reply").addEventListener("input", () => { const k = draftKey(); if (k) localStorage.setItem(k, $("reply").value); renderTurn(); });
$("btnCheck").onclick = check;
$("btnSend").onclick = send;
$("zoom").onclick = () => $("zoom").classList.add("hidden");
$("camBox").onclick = () => { if (camUrl) { $("zoomImg").src = camUrl; $("zoom").classList.remove("hidden"); } };
window.__v2 = { state: () => ({ st, req, checked }) };

view3d.start("config.json" + V).catch((e) => { $("cap3d").textContent = "3D model not loaded: " + e.message; });
window.addEventListener("hashchange", () => { if (/key=/.test(location.hash)) location.reload(); });
if (API && !KEY) {                         // the website with no key: ask nothing (every ask would count as a wrong key)
  chip("No key", "over");
  $("camNone").textContent = "This page has no key. " + KEY_WHERE;
} else {
  poll();
  camLoop();
}
