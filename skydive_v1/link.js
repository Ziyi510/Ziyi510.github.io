// skydive_v1 on the website (https://yang-ziyi.com/skydive_v1/, written by tools/export_page.py): the page connected to
// the board on the hand computer, the same way skydive_v0's page is (lrd/skydive_v0/board/static/remote.js). Same door
// (server.py --public-port), same key, same relay; nothing on the hand computer changes:
//
//   this page --HTTPS--> relay (skydive-relay.yang-ziyi.com) <--HTTPS-- relay_client.py --> board's door --> hand
//
// - The key comes with the link (#key=..., key.js keeps it in this browser under the same name as skydive_v0's page,
//   so a Chrome that has opened either page once opens both).
// - One step per call (README). The first call is answered with a plan of one stage (the step) and a done_when the
//   page writes itself (the protocol needs one; on the real hand the board runs the runner with --set gate.max_rejections=1);
//   every later call with "adjust" and the step. No done, next, replan or continue: the episode ends when the calls
//   run out, with End episode, or by the operator.
// - Grey model: the hand's measured joints and fingertip taxels (/api/real/hand, every 1.5 s during an episode).
//   Blue starts from what the controller holds: THE HAND NOW at takeover, then each step's RESULT (channels.js
//   fromReport), kept in localStorage so a reload of the page does not lose it.
const STATE_MS = 1500, HAND_MS = 1500, CURRENT_MS = 3000;
const MEM = "skydive_v1_now";
const FINGER_JOINTS = { thumb: [0, 1, 2], index: [3, 4, 5], middle: [6, 7], ring: [8, 9], little: [10, 11] };
const RESULT_KEYS = new Set(["listed", "asked", "bend", "reached", "contact", "force", "peak_force", "met"]);
const $ = (id) => document.getElementById(id);

export function connect(app) {
  const { C, M } = app;
  const key = localStorage.getItem("skydive_key");
  const base = (localStorage.getItem("skydive_api") || window.SKYDIVE_API || "").replace(/\/+$/, "");
  let MEDIA = "";
  let shown = null;            // the episode on show (null: none)
  let phase = "idle";
  let cur = null;              // the request on show
  let sent = null;             // the request this page answered
  let lost = false;            // the last /api/current failed
  let ended = false;

  // ------------------------------------------------------------------ the board, through the relay
  async function api(path, body) {
    const opt = { headers: { "X-Board-Key": key || "" }, credentials: "omit", cache: "no-store" };
    if (body !== undefined) {
      opt.method = "POST";
      opt.headers["Content-Type"] = "application/json";
      opt.body = JSON.stringify(body);
    }
    let r;
    try { r = await fetch(base + path, opt); } catch (e) { return { status: 0, ok: false, j: { error: "the relay does not answer" } }; }
    let j = {};
    try { j = await r.json(); } catch (e) { j = {}; }
    if (!r.ok && !j.error) j.error = "HTTP " + r.status;
    return { status: r.status, ok: r.ok, j };
  }
  // a board URL for an <img>: an image cannot send the key header; the picture token opens pictures and the camera only
  const media = (url) => base + url + (url.includes("?") ? "&" : "?") + "m=" + encodeURIComponent(MEDIA);

  function chip(text, cls, title) {
    const c = $("chip");
    c.className = "chip " + cls;
    c.textContent = text;
    c.title = title || "";
  }

  // ------------------------------------------------------------------ waiting, connection problems
  function idle(text) {
    chip("waiting for task", "idle");
    $("task").textContent = "No task yet";
    $("task").title = "";
    $("count").textContent = "";
    $("resultHead").textContent = "Last step's result";
    $("resultText").textContent = text;
    $("btnEnd").disabled = true;
    app.setTurn(false, "No task yet: the controls open when the hand waits for a step.");
  }
  function problem(text) {
    chip("no connection", "err", text);
    app.setTurn(false, text, true);
  }

  async function current() {
    const c = await api("/api/current");
    if (c.status === 403) {                  // a wrong key: stop asking (each wrong try counts towards a lockout)
      localStorage.removeItem("skydive_key");
      return problem("Key not accepted: open the page with the link the operator gives you (it ends in #key=…).");
    }
    if (!c.ok) {
      lost = true;
      problem((shown ? "Connection lost: " : "Not connected: ") + (c.j.error || "HTTP " + c.status) +
              ". This page keeps trying" + (shown ? "; the episode goes on when it is back." : "."));
      return setTimeout(current, c.status === 429 ? 60000 : CURRENT_MS);
    }
    const j = c.j, live = j.id && j.phase !== "ended";
    MEDIA = j.media || MEDIA;
    if (shown !== null && j.id !== shown) return location.reload();      // ended and gone, or a new episode
    if (lost) {
      lost = false;
      if (!shown) idle(WAITING);
      else if (phase === "your_turn" && sent !== (cur && cur.n)) { chip("your turn", "turn"); app.setTurn(true, null); }
      else chip(phase === "ended" ? "ended" : "hand moving", phase === "ended" ? "ended" : "busy");
    }
    if (shown === null && live) {
      shown = j.id;
      $("btnEnd").disabled = false;
      stateLoop();
      handLoop();
    }
    setTimeout(current, CURRENT_MS);
  }

  // ------------------------------------------------------------------ the episode
  async function stateLoop() {
    const c = await api(`/api/run/${shown}/state`);
    if (c.ok && c.j.phase) render(c.j);
    setTimeout(stateLoop, phase === "ended" ? 5000 : STATE_MS);
  }

  async function handLoop() {
    if (phase === "ended") return;
    const c = await api("/api/real/hand");
    if (c.ok && c.j.ok) {
      const q = new Array(12).fill(null), tips = {};
      for (const f of c.j.fingers || []) {
        (FINGER_JOINTS[f.name] || []).forEach((id, i) => (q[id] = (f.q || [])[i]));
        tips[f.name] = { fz: f.fz, calc: f.calc || [0, 0, 0] };
      }
      app.setLive({ q, tips, mode: c.j.mode });
      if (c.j.mode === "estop") chip("HAND STOPPED", "err", "the hand is in emergency stop: reset it on the hand computer");
    }
    setTimeout(handLoop, HAND_MS);
  }

  function render(st) {
    phase = st.phase;
    $("btnEnd").disabled = phase === "ended";
    if (phase === "booting") {
      chip("starting", "busy");
      $("task").textContent = "The task is starting";
      $("resultText").textContent = "The runner is taking over the hand as it is (usually under a minute). The task, the " +
        "hand and the pictures come with the first call.";
      if (!camList.length) setCams([LIVE], 0, "boot");
      app.setTurn(false, "The task is starting…");
      return;
    }
    if (phase === "running") {
      chip("hand moving", "busy");
      app.setTurn(false, "The hand is running the step: the result comes when it ends.");
      return;
    }
    if (phase === "ended") return showEnded(st);
    if (phase !== "your_turn" || !st.request) return;
    const r = st.request;
    if (cur && cur.n === r.n) return;
    cur = r;
    showRequest(r);
  }

  function showRequest(r) {
    const sec = r.sections || {}, sys = r.system || {};
    $("task").textContent = "Task: " + (sec.task || "");
    $("task").title = sec.task || "";
    $("count").textContent = r.call_limit ? `step ${r.call} of ${r.call_limit}` : `step ${r.call}`;
    // this run's setup: the system prompt's head (lrd_v5_12_16b, as lrd_v5) without its first line (the API model's instructions: one JSON object, the fewest
    // stages ...), and REACH; the hand's side goes into the prompt's first line
    const head = String(sys.head || ""), side = (head.match(/robotic (left|right) hand/) || [])[1] || null;
    const setup = head.split("\n").filter((l, i) => !(i === 0 && /\bJSON\b/.test(l))).join("\n").trim();
    app.setSetup([setup, sys.reach].filter(Boolean).join("\n\n"), side);
    app.setNow(nowFor(r));
    showResult(r);
    const pics = requestPictures(r);
    setCams([LIVE, ...pics], 0, "req-" + r.n);
    if (sent === r.n) return;
    chip("your turn", "turn");
    app.setTurn(true, null);
  }

  // what the controller holds now: the last state this page worked out, brought up to date with this request's
  // THE HAND NOW / RESULT (channels.js fromReport)
  function nowFor(r) {
    const sec = r.sections || {};
    let mem = null;
    try { mem = JSON.parse(localStorage.getItem(MEM) || "null"); } catch (e) { mem = null; }
    if (mem && mem.ep === shown && mem.n === r.n && mem.now) return mem.now;
    let s = mem && mem.ep === shown && mem.n < r.n ? mem.now : null;
    if (sec.hand_now && typeof sec.hand_now === "object") s = C.fromReport(s, sec.hand_now, M.slots, M.sways);
    if (sec.result && typeof sec.result === "object") s = C.fromReport(s, sec.result, M.slots, M.sways);
    if (!s) s = C.fromReport(null, null, M.slots, M.sways);
    try { localStorage.setItem(MEM, JSON.stringify({ ep: shown, n: r.n, now: s })); } catch (e) { /* private mode */ }
    return s;
  }

  async function execute(st) {
    if (!cur || sent === cur.n || phase !== "your_turn") return;
    const r = cur;
    const reply = C.replyOf(r.kind, st, r.call);                    // plan (first call) or "adjust"
    app.setTurn(false, "Sending the step…");
    const c = await api(`/api/run/${shown}/answer`, { n: r.n, reply });
    if (c.ok && c.j.ok) {
      sent = r.n;
      chip("hand moving", "busy");
      app.setTurn(false, "Sent: the hand runs the step. The result comes when it ends.");
    } else {
      const why = (c.j.errors && c.j.errors.length ? c.j.errors : [c.j.error || "not sent"]).join("; ");
      app.setTurn(cur === r && phase === "your_turn", "Not sent: " + why, true);
    }
  }

  // ------------------------------------------------------------------ the last step's result (left, under the camera)
  function txt(v) {
    if (v === null || v === undefined) return "–";
    if (Array.isArray(v)) return v.map(txt).join(", ");
    if (typeof v === "object") return Object.entries(v).map(([k, x]) => `${k} ${txt(x)}`).join(", ");
    return String(v);
  }
  function stageText(st) {
    if (!st || typeof st !== "object") return txt(st);
    return Object.entries(st.fingers || {}).map(([f, fs]) => `${f} ` + Object.entries(fs || {})
      .map(([k, v]) => `${k} ${txt(v)}`).join(", ")).join("; ") || "no finger";
  }

  function showResult(r) {
    const sec = r.sections || {}, L = [];
    const res = sec.result;
    if (res && typeof res === "object") {
      $("resultHead").textContent = `Last step's result · step ${res.stage}: ${res.result || "?"}` +
        (res.seconds !== null && res.seconds !== undefined ? ` (${res.seconds} s)` : "");
      if (sec.just_ran) L.push("You asked: " + stageText(sec.just_ran), "");
      for (const [f, x] of Object.entries(res.fingers || {})) {
        if (!x || typeof x !== "object") { L.push(`${f}: ${txt(x)}`); continue; }
        L.push([f, x.listed ? "in the step" : "not in the step", "asked " + txt(x.asked),
          "now " + txt(x.bend) + ("reached" in x ? (x.reached ? " (reached)" : " (not reached)") : ""),
          "contact " + txt(x.contact),
          "force" in x ? "force " + txt(x.force) + ("peak_force" in x ? ` (peak ${txt(x.peak_force)})` : "") : null,
          "met" in x ? "met " + (x.met === true ? "✓" : x.met === false ? "✗" : txt(x.met)) : null]
          .filter(Boolean).join(" · "));
        for (const [k, v] of Object.entries(x)) if (!RESULT_KEYS.has(k)) L.push(`    ${k}: ${txt(v)}`);
      }
      for (const [k, v] of Object.entries(res)) {
        if (!["stage", "name", "result", "seconds", "fingers"].includes(k)) L.push(`${k}: ${txt(v)}`);
      }
    } else if (sec.hand_now && typeof sec.hand_now === "object") {
      $("resultHead").textContent = "The hand at takeover · first call: nothing has run yet";
      for (const [f, x] of Object.entries(sec.hand_now.fingers || {})) {
        if (!x || typeof x !== "object") continue;
        L.push([f, "bend " + txt(x.bend), x.opp !== undefined ? "opp " + txt(x.opp) : null,
          x.sway !== undefined ? "sway " + txt(x.sway) : null, "contact " + txt(x.contact),
          "force" in x ? "force " + txt(x.force) : null, x.kept ? "kept: " + txt(x.kept) : null].filter(Boolean).join(" · "));
      }
      if (sec.hand_now.down) L.push(`down (gravity): ${txt(sec.hand_now.down)}`);
    } else {
      $("resultHead").textContent = "Last step's result";
      L.push("This is the first call: nothing has run yet. Set the first step on the hand model.");
    }
    // the page wrote done_when itself: its registration line is not Skydive's
    const episode = (sec.episode || []).filter((x) => !x.startsWith("done_when registered"));
    if (episode.length) L.push("", "Steps so far:", ...episode.map((x) => "  " + x));
    if (sec.other && sec.other.length) L.push("", "Also in this request:", ...sec.other);
    setResult(L.join("\n"));
  }

  // the largest text (12.5 px down to 10 px) that fits the panel; smaller is hard to read in a screenshot, so a longer
  // result scrolls, and the heading says so
  function setResult(text) {
    const box = $("resultText");
    box.textContent = text;
    box.scrollTop = 0;
    for (let px = 12.5; px >= 10; px -= 0.5) {
      box.style.fontSize = px + "px";
      if (box.scrollHeight <= box.clientHeight + 1) break;
    }
    const more = () => $("resultMore").classList.toggle("hidden", box.scrollTop + box.clientHeight >= box.scrollHeight - 2);
    box.onscroll = more;
    more();
  }

  function showEnded(st) {
    if (ended) return;
    ended = true;
    const o = st.outcome || {};
    chip("ended", "ended");
    app.setTurn(false, "The episode has ended. Stay on this page: the next task appears here by itself.");
    $("count").textContent = st.request ? `steps used: ${st.request.call} of ${st.request.call_limit}` : "";
    $("resultHead").textContent = "The episode has ended";
    setResult([`Ended by: ${o.status || "?"}` + (o.note ? ` (${o.note})` : ""),
      "The operator judges the result on the hand computer.",
      ...(!(st.end_pictures || []).length && st.log_tail && st.log_tail.length
        ? ["", "The runner's last lines:", ...st.log_tail.slice(-6)] : []),
      "", "Stay on this page: the next task appears here by itself."].join("\n"));
    const ends = (st.end_pictures || []).map((e) => ({ label: "the end", url: e.url }));
    setCams([...ends, ...(st.request ? requestPictures(st.request) : [])], 0, "end-" + st.id);
  }

  // ------------------------------------------------------------------ the camera (left, top)
  const LIVE = { label: "live", url: "/api/real/camera.jpg", live: true };
  let camList = [], camSel = 0, camKey = null;
  function picLabel(text) {
    const line = (text || "").trim().split("\n").pop();
    return /before/i.test(line) ? "before the step" : /after/i.test(line) ? "after the step"
         : /current|now/i.test(line) ? "now" : line.replace(/[:(,].*$/, "").trim().toLowerCase();
  }
  function requestPictures(r) {
    const out = [];
    let prev = "";
    for (const p of r.parts || []) {
      if ("text" in p) prev = p.text;
      else if (p.url) out.push({ label: picLabel(prev), url: p.url });
    }
    return out;
  }
  function setCams(list, sel, k) {
    if (k === camKey) return;
    camKey = k; camList = list; camSel = sel;
    drawCam();
  }
  function drawCam() {
    const btns = $("camBtns");
    btns.innerHTML = "";
    if (camList.length > 1) camList.forEach((p, i) => {
      const b = document.createElement("button");
      b.textContent = p.label;
      b.className = i === camSel ? "on" : "";
      b.onclick = () => { camSel = i; drawCam(); };
      btns.appendChild(b);
    });
    const box = $("cam"), p = camList[camSel];
    if (!p) {
      box.dataset.url = "";
      box.innerHTML = '<div class="camnote">No picture: no task yet.</div>';
      return;
    }
    $("camCap").textContent = (p.live ? "live" : p.label) + " · click to enlarge";
    if (box.dataset.url === p.url && box.querySelector("img")) return;
    box.dataset.url = p.url;
    box.innerHTML = "";
    const img = document.createElement("img");
    box.appendChild(img);
    if (p.live) {                            // the relay carries no stream: the picture again ~0.7 s after the last
      const next = () => { if (img.isConnected) img.src = media(p.url + "?t=" + Date.now()); };
      img.onload = () => setTimeout(next, 700);
      img.onerror = () => setTimeout(next, 1500);
      next();
    } else img.src = media(p.url);
  }

  // ------------------------------------------------------------------ STOP HAND, End episode
  $("btnStop").disabled = !key || !base;
  $("btnStop").onclick = async () => {
    const c = await api("/api/real/estop", {});
    const ok = c.ok && c.j.ok;
    chip(ok ? "HAND STOPPED" : "STOP FAILED", "err");
    app.setTurn(false, ok ? (c.j.message || "The hand is stopped.") :
      "Emergency stop FAILED: " + (c.j.error || "no answer") + ". Use the hand's own stop.", true);
  };
  $("btnEnd").classList.remove("hidden");
  $("btnEnd").disabled = true;
  $("btnEnd").onclick = async () => {
    if (!shown || !confirm("End the whole episode now? (It cannot be continued.)")) return;
    const c = await api(`/api/run/${shown}/halt`, {});
    if (!(c.ok && c.j.ok)) app.setTurn(false, "End episode failed: " + (c.j.error || "no answer"), true);
  };

  // ------------------------------------------------------------------ start
  const WAITING = "No task yet. The operator starts it on the hand computer; this page fills in by itself. Stay on this page.";
  idle(WAITING);
  setCams([], 0, "none");
  if (!key) problem("Not connected: this page needs its link with the key (it ends in #key=…). Ask the operator for it.");
  else if (!base) problem("Not connected: no board address. Open the page with &api=<board URL>.");
  else current();
  window.__link = { state: () => ({ shown, phase, cur: cur && cur.n, kind: cur && cur.kind, sent, base }) };
  return { execute };
}
