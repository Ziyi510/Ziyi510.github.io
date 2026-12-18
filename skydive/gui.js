// Page B: build lrd's plan / review verdict with buttons. The page writes the JSON; the board checks it with lrd's own
// check_plan / check_verdict before it goes to the method (runda's choice 3).
"use strict";
const G = window.GuiModel;
let cur = null, schema = null, hand = {}, S = null;
const OFF_TARGET = 0.1;        // bend units: measured this far from the target is marked in the hand table

setTabs($("ltabs"), ["p-req", "p-sys"]);

// ------------------------------------------------------------------ small widgets
function seg(options, value, onPick, opts = {}) {
  return el("span", {class: "seg"}, options.map(o => {
    const v = typeof o === "object" ? o.v : o, label = typeof o === "object" ? o.label : o;
    const dis = opts.disabled && opts.disabled(v);
    return el("button", {class: v === value ? "on" : "", disabled: dis || undefined, title: opts.title,
                         onclick: () => { onPick(v); redraw(); }}, label);
  }));
}

function stepper(value, lo, hi, steps, onSet, digits = 2) {
  const inp = el("input", {type: "number", step: "any", min: lo, max: hi,
                           value: typeof value === "number" ? value : ""});
  inp.addEventListener("change", () => {     // a typed value is kept as typed (choice 2: no precision limit);
    const v = parseFloat(inp.value);           // only whole-number fields (repeat) are rounded
    if (!isNaN(v)) onSet(digits === 0 ? Math.round(G.clamp(v, lo, hi)) : G.clamp(v, lo, hi));
    redraw();
  });
  const btn = d => el("button", {onclick: () => { onSet(+G.clamp((typeof value === "number" ? value : 0) + d, lo, hi)
                                                         .toFixed(digits)); redraw(); }},
                      (d > 0 ? "+" : "−") + Math.abs(d));
  const neg = steps.map(s => btn(-s)).reverse(), pos = steps.map(s => btn(s));
  return el("span", {class: "row"}, neg, inp, pos);
}

function fmt(v) { return typeof v === "number" ? v.toFixed(2) : (v === null || v === undefined ? "–" : String(v)); }

// ------------------------------------------------------------------ the finger fields
function fieldBox(label, remove, ...kids) {
  return el("div", {class: "field"}, el("span", {class: "lbl"}, label), kids,
            el("button", {class: "x", title: "remove this field", onclick: () => { remove(); redraw(); }}, "×"));
}

function deltaNote(v, base) {
  if (typeof base !== "number" || typeof v !== "number") return el("span", {class: "note"},
    base === null || base === undefined ? "(current value unknown)" : `now ${fmt(base)}`);
  const d = G.r2(v - base);
  return el("span", {}, el("span", {class: "note"}, `now ${fmt(base)} `),
            el("span", {class: "delta"}, `Δ ${d >= 0 ? "+" : ""}${d.toFixed(2)}`));
}

function fingerRow(cards, idx, f) {
  const fs = cards[idx].fingers[f];
  const allowed = new Set(schema.fields[f]);
  const head = el("div", {class: "row"},
    el("button", {class: "fname " + (fs.on ? "on" : ""), title: "list this finger in the stage (others keep what they do)",
                  onclick: () => { fs.on = !fs.on; redraw(); }}, (fs.on ? "✓ " : "") + f));
  const row = el("div", {class: "frow"}, head);
  if (!fs.on) { head.append(el("span", {class: "note"}, "not listed: keeps its target and hold")); return row; }
  const base = field => G.base(cards, idx, f, field, hand);
  // add buttons for the fields not set yet
  const add = el("span", {class: "row add"});
  const adders = {
    bend: () => { fs.bend = typeof base("bend") === "number" ? base("bend") : 0; },
    tip: () => { fs.tip = typeof base("tip") === "number" ? base("tip") : 0; },
    opp: () => { const b = base("opp"); fs.opp = typeof b === "number" ? G.r2(b) : (b || Object.keys(schema.slots)[0]); },
    sway: () => { fs.sway = base("sway") || schema.sways[0]; },
    contact: () => { fs.contact = {force: "touch", part: "pad"}; },
    stroke: () => { fs.stroke = G.newStroke(); },
    sweep: () => { fs.sweep = "close"; },
  };
  for (const k of ["bend", "tip", "opp", "sway", "contact", "stroke", "sweep"]) {
    if (!allowed.has(k) || fs[k] !== null) continue;
    add.append(el("button", {onclick: () => { adders[k](); redraw(); }}, "+ " + k));
  }
  head.append(add);
  if (fs.bend !== null) row.append(fieldBox("bend", () => fs.bend = null,
    stepper(fs.bend, 0, 1, [0.05, 0.2], v => fs.bend = v), deltaNote(fs.bend, base("bend")),
    el("span", {class: "note"}, "0 open … 1 curled")));
  if (fs.tip !== null) row.append(fieldBox("tip", () => fs.tip = null,
    stepper(fs.tip, 0, 1, [0.05, 0.2], v => fs.tip = v), deltaNote(fs.tip, base("tip")),
    el("span", {class: "note"}, "last joint: 0 straight … 1 curled")));
  if (fs.opp !== null) {
    const rad = G.oppRad(fs.opp, schema);
    const [lo, hi] = schema.swing_range;
    row.append(fieldBox("opp", () => fs.opp = null,
      seg(Object.keys(schema.slots), fs.opp, v => fs.opp = v),
      el("span", {class: "note"}, "or swing (rad)"),
      stepper(rad, lo, hi, [0.05], v => fs.opp = v),
      deltaNote(rad, base("opp") === null ? null : G.oppRad(base("opp"), schema))));
  }
  if (fs.sway !== null) row.append(fieldBox("sway", () => fs.sway = null, seg(schema.sways, fs.sway, v => fs.sway = v),
    el("span", {class: "note"}, (hand.index || {}).sway ? `now ${(hand.index || {}).sway}` : "")));
  if (fs.contact !== null) {
    const bad = new Set(schema.not_allowed.map(x => x.join("@")));
    row.append(fieldBox("contact", () => fs.contact = null,
      seg(schema.contacts, fs.contact.force, v => fs.contact.force = v),
      el("span", {class: "note"}, "with"),
      seg(schema.parts, fs.contact.part, v => fs.contact.part = v,
          {disabled: p => fs.contact.force === "none" || bad.has(`${fs.contact.force}@${p}`)})));
  }
  if (fs.sweep !== null) row.append(fieldBox("sweep", () => fs.sweep = null, seg(["open", "close"], fs.sweep, v => fs.sweep = v),
    el("span", {class: "note"}, "whole arc; the only finger in its stage; only opp / sway beside it")));
  if (fs.stroke !== null) row.append(strokeBox(fs));
  return row;
}

function dirButtons(list, onChange) {
  return el("span", {class: "seg"}, schema.dir_words.map(w => el("button", {class: list.includes(w) ? "on" : "",
    onclick: () => { onChange(G.toggleDir(list, w, schema)); redraw(); }}, w)));
}

function strokeBox(fs) {
  const s = fs.stroke;
  const box = fieldBox("stroke", () => fs.stroke = null,
    seg([{v: "dir", label: "slide dir"}, {v: "about", label: "turn about"}, "apart", "together"], s.mode, v => s.mode = v));
  const sub = el("div", {style: "width:100%"});
  if (s.mode === "dir") {
    sub.append(el("div", {class: "row"}, el("span", {class: "note"}, "direction (1–2):"), dirButtons(s.dirs, v => s.dirs = v)));
    sub.append(el("div", {class: "row"}, el("span", {class: "note"}, "surface normal (optional):"),
                  dirButtons(s.normal, v => s.normal = v)));
  } else if (s.mode === "about") {
    sub.append(el("div", {class: "row"}, el("span", {class: "note"}, "axis (1–2):"), dirButtons(s.about, v => s.about = v)));
    sub.append(el("div", {class: "row"}, el("span", {class: "note"}, "sense, seen from the axis tip:"),
                  seg(schema.senses, s.sense, v => s.sense = v)));
  } else {
    sub.append(el("div", {class: "note"}, `"${s.mode}": two pads move ${s.mode === "apart" ? "away from" : "toward"} each other along the surface (give the other finger the same stroke)`));
    sub.append(el("div", {class: "row"}, el("span", {class: "note"}, "surface normal (optional):"),
                  dirButtons(s.normal, v => s.normal = v)));
  }
  const [mlo, mhi] = schema.stroke_mm, [rlo, rhi] = schema.stroke_repeat, [blo, bhi] = schema.stroke_back;
  sub.append(el("div", {class: "row"}, el("span", {class: "note"}, "mm per stroke"),
                stepper(s.mm, mlo, mhi, [1, 5], v => s.mm = v, 1),
                el("span", {class: "note"}, "repeat"), stepper(s.repeat, rlo, rhi, [1, 5], v => s.repeat = v, 0)));
  sub.append(el("div", {class: "row"}, el("span", {class: "note"}, "force"),
                seg(schema.stroke_forces, s.force, v => s.force = v),
                el("span", {class: "note"}, "after the last stroke"),
                seg([{v: "default", label: "default"}, "return", "stay", {v: "back", label: "back N mm"}], s.ending,
                    v => s.ending = v),
                s.ending === "back" ? stepper(s.back, blo, bhi, [1, 5], v => s.back = v, 1) : null));
  box.insertBefore(sub, box.lastChild);
  return box;
}

// ------------------------------------------------------------------ stages and done_when
function stageCard(cards, idx, removable) {
  const c = cards[idx];
  const name = el("input", {class: "name", value: c.name, placeholder: "name"});
  name.addEventListener("input", () => { c.name = name.value; preview(); });
  const goal = el("input", {class: "goal", value: c.goal, placeholder: "goal: one short sentence (your words)"});
  goal.addEventListener("input", () => { c.goal = goal.value; preview(); });
  const move = d => { const j = idx + d; if (j < 0 || j >= cards.length) return; [cards[idx], cards[j]] = [cards[j], cards[idx]]; redraw(); };
  const head = el("div", {class: "head"}, el("b", {}, `Stage ${idx + 1}`), name, goal,
    removable ? el("button", {onclick: () => move(-1), title: "earlier"}, "↑") : null,
    removable ? el("button", {onclick: () => move(1), title: "later"}, "↓") : null,
    removable ? el("button", {class: "danger", onclick: () => { cards.splice(idx, 1); redraw(); }}, "remove") : null);
  const opts = el("div", {class: "row opts"},
    el("span", {class: "note"}, "speed"), seg(schema.speeds, c.speed, v => c.speed = v),
    el("span", {class: "note"}, "then"), seg(schema.after, c.after, v => c.after = v,
                                             {title: "review: new pictures and your decision; continue: next stage at once if met"}),
    el("span", {class: "note"}, "hold s"), stepper(c.hold_s, 0, schema.max_hold_s, [0.5], v => c.hold_s = v, 1));
  return el("div", {class: "card stage"}, head, opts, schema.fingers.map(f => fingerRow(cards, idx, f)));
}

function doneWhenBox(list) {
  const box = el("div", {class: "card"}, el("div", {class: "head"}, el("b", {}, "done_when"),
    el("span", {class: "note"}, "the task's physical completion signature (at least one); the gate checks it at done")));
  list.forEach((c, i) => {
    const sel = (opts, v, on) => {
      const s = el("select", {}, opts.map(o => el("option", {value: o, selected: o === v || undefined}, o)));
      s.addEventListener("change", () => { on(s.value); redraw(); });
      return s;
    };
    box.append(el("div", {class: "row", style: "margin:4px 0"},
      sel(schema.fingers, c.finger, v => c.finger = v),
      sel(["event", "state"], c.type, v => { c.type = v; c.value = (v === "event" ? schema.events : schema.states)[0]; }),
      sel(c.type === "event" ? schema.events : schema.states, c.value, v => c.value = v),
      el("span", {class: "note"}, c.type === "event" ? "happens (after registration)" : "holds at the end"),
      el("button", {class: "x", onclick: () => { list.splice(i, 1); redraw(); }}, "×")));
  });
  box.append(el("button", {onclick: () => { list.push(G.newCondition()); redraw(); }}, "+ condition"));
  return box;
}

function newState(kind) {
  return {kind, cards: [G.newCard(0)], done_when: [G.newCondition()], verdict: kind === "plan" ? null : null,
          reason: "", change_done_when: false};
}

// ------------------------------------------------------------------ the builder
function redraw() {
  const b = $("builder");
  const keep = b.scrollTop;
  b.innerHTML = "";
  if (!cur || !S) return;
  if (S.kind === "plan") {
    b.append(el("div", {class: "banner okb"}, `Write the plan (call ${cur.call} of ${cur.call_limit}): the stages run in order.`));
    S.cards.forEach((_, i) => b.append(stageCard(S.cards, i, S.cards.length > 1)));
    b.append(el("button", {onclick: () => { S.cards.push(G.newCard(S.cards.length)); redraw(); }}, "+ stage"));
    b.append(el("div", {style: "height:8px"}), doneWhenBox(S.done_when));
  } else {
    b.append(el("div", {class: "banner okb"}, `Review (call ${cur.call} of ${cur.call_limit}): what next?`));
    const help = {next: "run the next stage of the remaining plan", adjust: "run one new stage now, keep the rest of the plan",
                  replan: "replace the remaining plan", done: "the task is complete (the gate checks done_when)",
                  fail: "the task cannot be completed"};
    b.append(el("div", {class: "row verdicts"}, seg(schema.verdicts, S.verdict, v => {
      S.verdict = v;
      if (v === "adjust") S.cards = S.cards.slice(0, 1);
    })), el("div", {class: "note", style: "margin:4px 0"}, S.verdict ? help[S.verdict] : "pick one"));
    const reason = el("input", {class: "reason", value: S.reason, placeholder: "reason: one sentence", style: "width:100%;margin:4px 0 8px"});
    reason.addEventListener("input", () => { S.reason = reason.value; preview(); });
    b.append(reason);
    if (S.verdict === "adjust") b.append(stageCard(S.cards, 0, false));
    if (S.verdict === "replan") {
      S.cards.forEach((_, i) => b.append(stageCard(S.cards, i, S.cards.length > 1)));
      b.append(el("button", {onclick: () => { S.cards.push(G.newCard(S.cards.length)); redraw(); }}, "+ stage"));
      b.append(el("div", {class: "row", style: "margin:8px 0"},
        el("button", {class: S.change_done_when ? "on" : "", onclick: () => { S.change_done_when = !S.change_done_when; redraw(); }},
           (S.change_done_when ? "✓ " : "") + "change done_when"),
        el("span", {class: "note"}, "(otherwise the registered one stays)")));
      if (S.change_done_when) b.append(doneWhenBox(S.done_when));
    }
  }
  b.scrollTop = keep;
  preview();
}

function reply() { return G.replyOf(S.kind, S); }

function preview() {
  if (!S) return;
  const ok = S.kind === "plan" || S.verdict;
  $("preview").textContent = ok ? JSON.stringify(reply(), null, 1) : "(pick a verdict)";
  $("btn-send").disabled = !(ok && cur && $("chip").textContent === "your turn");
}

async function check(send) {
  if (!cur || !S) return;
  if (S.kind !== "plan" && !S.verdict) { $("msg").textContent = "pick a verdict"; return; }
  if (send && S.verdict === "done" && !confirm("Tell the controller the task is complete?")) return;
  const j = await api(`/api/run/${RUN_ID}/${send ? "answer" : "check"}`, {n: cur.n, reply: reply()});
  $("msg").className = j.ok ? "note" : "errors";
  $("msg").textContent = j.ok ? (send ? "sent" : "passes the check") : (j.errors || [j.error]).join("\n");
  if (j.ok && send) $("btn-send").disabled = true;
}
$("btn-check").addEventListener("click", () => check(false));
$("btn-send").addEventListener("click", () => check(true));
$("btn-halt").addEventListener("click", async () => {
  if (!confirm("End the whole episode now? (It cannot be continued.)")) return;
  await api(`/api/run/${RUN_ID}/halt`, {});
});

// ------------------------------------------------------------------ the request and the hand
function renderRequest(r) {
  const box = $("req");
  box.innerHTML = "";
  for (const p of r.parts) {
    if ("text" in p) box.append(el("pre", {class: "rt mono", text: p.text}));
    else box.append(el("div", {class: "rp"}, el("img", {src: media(p.url), title: p.name, onclick: () => zoom(p.url)})));
  }
  $("sysprompt").textContent = r.system_prompt;
  const t = el("table", {}, el("tr", {}, ["finger", "target", "measured", "contact", "opp / sway", "tip"].map(h => el("th", {}, h))));
  for (const f of schema.fingers) {
    const h = hand[f] || {};
    // choice 2: the page adds deltas to the target; when the finger is far from it (blocked, held back by the
    // controller, still moving), say so next to both numbers
    const off = typeof h.target === "number" && typeof h.bend === "number" && Math.abs(h.target - h.bend) > OFF_TARGET;
    const tip = off ? `measured ${fmt(h.bend)} is ${Math.abs(h.target - h.bend).toFixed(2)} from the target ${fmt(h.target)}: ` +
                      "the finger is blocked, held back, or still moving. Deltas start from the target." : undefined;
    t.append(el("tr", {class: off ? "off" : ""}, el("td", {}, f),
                el("td", {title: tip}, fmt(h.target) + (h.asked_text ? ` (${h.asked_text})` : "") + (off ? " ⚠" : "")),
                el("td", {title: tip}, fmt(h.bend)), el("td", {}, h.contact || "–"),
                el("td", {}, f === "thumb" ? [h.opp_text || "", typeof h.swing === "number" ? ` (swing ${h.swing.toFixed(2)} rad)` : ""].join("") || "–"
                              : f === "index" ? (h.sway || "–") : ""),
                el("td", {}, typeof h.tip_measured === "number" && h.tip_measured !== h.tip
                              ? `${fmt(h.tip)} (measured ${fmt(h.tip_measured)})` : fmt(h.tip))));
  }
  $("handtab").innerHTML = "";
  $("handtab").append(t);
}

// ---- the camera panel: the pictures of the current request (and the end), newest first by default
let cam = {list: [], sel: 0, key: null};

function picLabel(text) {
  const line = (text || "").trim().split("\n").pop();
  const camName = (line.match(/(\w+) camera/) || [])[1];
  const kind = /before/i.test(line) ? "before the stage" : /after/i.test(line) ? "after the stage"
             : /current/i.test(line) ? "now" : line.replace(/[:(].*$/, "").trim().toLowerCase();
  return camName ? `${kind} · ${camName}` : kind;
}

function requestPictures(r) {
  const out = [];
  let prev = "";
  for (const p of r.parts) {
    if ("text" in p) prev = p.text;
    else out.push({label: picLabel(prev), url: p.url, call: r.call});
  }
  return out;
}

function showCam(list, sel, key, caption) {
  if (cam.key !== key) cam = {list, sel, key, caption};
  const btns = $("cambtns");
  btns.innerHTML = "";
  if (cam.list.length > 1)
    cam.list.forEach((p, i) => btns.append(el("button", {class: i === cam.sel ? "on" : "",
      onclick: () => { cam.sel = i; showCam(cam.list, i, cam.key, cam.caption); }}, p.label)));
  const box = $("camimg");
  const p = cam.list[cam.sel];
  if (!p) {
    box.dataset.url = "";
    box.innerHTML = "";
    box.append(el("div", {class: "none", text: caption || "No picture yet."}));
    $("camcap").textContent = "";
    return;
  }
  if (box.dataset.url !== p.url) {          // the same picture (or the live stream) is not reloaded
    box.dataset.url = p.url;
    box.innerHTML = "";
    const img = el("img", {onclick: () => zoom(p.live ? "/api/real/camera.jpg?t=" + Date.now() : p.url)});
    box.append(img);
    if (p.live && REMOTE) livePoll(img);
    else img.src = media(p.url);
  }
  $("camcap").textContent = (p.live ? "Live camera. " : (cam.caption ? cam.caption + " " : "")) +
    `Showing: ${p.label}. Click the picture to enlarge it.`;
}

// ---- the real hand: live camera first, fingertip forces, emergency stop, the operator's judgement
const REAL = {on: false, zero: {}, judge: null};
const dash = v => (v === null || v === undefined ? "–" : v);
const LIVE = {label: "live", url: "/api/real/camera.mjpg", live: true};

function withLive(list) { return REAL.on ? [LIVE, ...list] : list; }

// The Skydive page reaches the board through the relay, which cannot carry the camera.mjpg stream: the live picture
// is camera.jpg asked again shortly after the last one arrived (about one a second). It stops when the picture
// leaves the page.
function livePoll(img) {
  const next = () => { if (img.isConnected) img.src = media("/api/real/camera.jpg?t=" + Date.now()); };
  img.onload = () => setTimeout(next, 700);
  img.onerror = () => setTimeout(next, 1000);
  next();
}

function drawTaxels(cv, fz) {
  const ctx = cv.getContext("2d");
  cv.width = 12; cv.height = 10;               // tactile.py: k % 12 along the finger, k // 12 around it
  const img = ctx.createImageData(12, 10);
  (fz || []).forEach((v, k) => {
    const x = k % 12, y = Math.floor(k / 12), a = Math.max(0, Math.min(1, v / 255)), o = (y * 12 + x) * 4;
    img.data[o] = Math.round(255 * a); img.data[o + 1] = Math.round(176 * a); img.data[o + 2] = Math.round(32 * a);
    img.data[o + 3] = 255;
  });
  ctx.putImageData(img, 0, 0);
}

function renderForces(j) {
  if (!j.ok) { $("fstat").textContent = j.error || "no hand data"; return; }
  const fl = j.flags || {};
  $("fstat").textContent = `hand: ${j.mode}${fl.overheat ? " · OVERHEAT" : ""}${fl.stale ? " · no data" : ""}` +
    ` · ${j.hz || "?"} Hz · raw sensor units`;
  $("fstat").style.color = j.mode === "estop" || fl.overheat ? "#ff8a8a" : "";
  const box = $("fcards");
  if (box.children.length !== j.fingers.length) {
    box.innerHTML = "";
    for (const f of j.fingers)
      box.append(el("div", {class: "fcard", id: "fc-" + f.name}, el("div", {class: "fn"}, f.name),
        el("div", {class: "fz"}), el("div", {class: "fd muted"}), el("canvas"), el("div", {class: "fj"})));
  }
  for (const f of j.fingers) {
    const c = $("fc-" + f.name), calc = f.calc || [null, null, null], fz = calc[2];
    if (typeof fz === "number" && !(f.name in REAL.zero)) REAL.zero[f.name] = fz;
    const d = typeof fz === "number" ? fz - REAL.zero[f.name] : null;
    c.classList.toggle("touch", d !== null && d >= 10);
    c.querySelector(".fz").textContent = `fz ${dash(fz)}`;
    c.querySelector(".fd").textContent = `Δ ${d === null ? "–" : (d > 0 ? "+" : "") + d}  fx ${dash(calc[0])} fy ${dash(calc[1])}`;
    drawTaxels(c.querySelector("canvas"), f.fz);
    const tq = (f.torque || []).filter(x => typeof x === "number");
    const peak = tq.length ? Math.max(...tq.map(Math.abs)) : null;
    const fj = c.querySelector(".fj");
    fj.innerHTML = "";
    fj.append(`torque ${dash(peak)}` + (typeof f.temp === "number" ? ` · ${f.temp}°` : ""));
    if (f.stalled && f.stalled.length) fj.append(el("span", {class: "stall"}, " STALL"));
  }
}

async function pollForces() {
  while (REAL.on) {
    try { renderForces(await api("/api/real/hand")); } catch (e) { $("fstat").textContent = "hand: " + e; }
    await new Promise(r => setTimeout(r, REMOTE ? 1500 : 300));
  }
}

function startReal() {
  if (REAL.on) return;
  REAL.on = true;
  document.body.classList.add("real");
  $("btn-estop").classList.remove("hidden");
  $("force").classList.remove("hidden");
  $("btn-zero").onclick = () => { REAL.zero = {}; };
  $("btn-estop").onclick = async () => {
    const j = await api("/api/real/estop", {});
    $("banner").className = "banner err";
    $("banner").textContent = j.ok ? j.message : "Emergency stop FAILED: " + (j.error || "no answer") + ". Use the hand's own stop.";
  };
  const opts = [["success", "success"], ["not_done", "not done"], ["unsure", "unsure"]];
  const pick = v => { REAL.judge = v; $("judgebtns").querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.v === v)); };
  for (const [v, t] of opts) $("judgebtns").append(el("button", {"data-v": v, onclick: () => pick(v)}, t));
  $("btn-judge").onclick = async () => {
    if (!REAL.judge) { $("judgemsg").textContent = "choose one first"; return; }
    const j = await api(`/api/run/${RUN_ID}/judge`, {verdict: REAL.judge, note: $("judgenote").value});
    $("judgemsg").textContent = j.ok ? "saved" : (j.error || "not saved");
  };
  pollForces();
}

function camForRequest(r, ended, endPics) {
  const list = requestPictures(r);
  const newest = list.findIndex(p => /^(after|now)/.test(p.label));   // the first camera's newest picture
  if (ended && endPics.length) {
    const ends = endPics.map(e => {
      const c = (e.caption.match(/the (\w+) camera/) || [])[1];
      return {label: "the end" + (c ? " · " + c : ""), url: e.url};
    });
    showCam(withLive([...ends, ...list]), 0, "end-" + r.n,
            `The episode has ended. "the end" is the last picture ${REAL.on ? "the runner" : "the simulator"} saved; ` +
            `the others are from call ${r.call}.`);
    return;
  }
  showCam(withLive(list), REAL.on ? 0 : (newest >= 0 ? newest : 0), "req-" + r.n, `Pictures of call ${r.call}.`);
}

function taskLine(r) {
  return (r.parts.find(p => "text" in p) || {text: ""}).text.split("\n")[0].replace(/^TASK: /, "");
}

function render(st, changed) {
  if (st.combo === "gui_real") startReal();
  $("chip").className = "chip " + st.phase;
  $("chip").textContent = {your_turn: "your turn", running: "running", booting: "starting", ended: "ended"}[st.phase];
  $("btn-halt").disabled = st.phase === "ended";
  document.querySelector(".bar").classList.toggle("hidden", st.phase === "ended");
  if (st.phase === "booting") {
    const since = st.started ? ` ${fmtS(st.now - st.started)} so far` : "";
    $("banner").className = "banner wait";
    const what = REAL.on ? "the real-hand runner (it takes over the hand as it is)" : "the simulator";
    $("banner").textContent = `Starting ${what}:${since} (usually ${REAL.on ? "under a minute" : "1–3 minutes"}). ` +
      "The first request and picture come when it is ready.";
    $("bootlog").textContent = "";
    if (REAL.on) showCam([LIVE], 0, "boot-live", "");
    else showCam([], 0, "boot", "No picture yet: the simulator is starting" + since + ".\n\nIts last log lines:\n" +
                 (st.log_tail || []).join("\n"));
  } else {
    $("bootlog").textContent = "";
  }
  if (st.phase === "running") {
    $("banner").className = "banner wait";
    $("banner").textContent = `The controller is running your answer ${st.running_n}… ${fmtS(st.now - st.running_since)}. ` +
      "New pictures come when the stage ends.";
    if (cam.caption && !cam.caption.startsWith("Before your answer"))
      cam.caption = "Before your answer (the hand is moving now; the next picture comes when the stage ends).";
    showCam(cam.list, cam.sel, cam.key, cam.caption);
    $("builder").classList.add("hidden");
  }
  if (st.phase === "ended") {
    $("banner").className = "banner " + ((st.outcome || {}).success ? "okb" : "err");
    // the Skydive page: the operator judges on the hand computer; this page waits for the next task
    $("banner").textContent = endedBanner(st) +
      (REMOTE ? " Stay on this page: the next task appears here by itself." : "");
    $("builder").classList.add("hidden");
    $("btn-send").disabled = true;
    $("bootlog").textContent = (st.log_tail || []).slice(-6).join("\n");
    if (REAL.on && !REMOTE) {
      $("judge").classList.remove("hidden");
      const op = (st.outcome || {}).operator;
      if (op && !REAL.judge) {
        REAL.judge = op.verdict;
        $("judgebtns").querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.v === op.verdict));
        $("judgenote").value = op.note || "";
        $("judgemsg").textContent = "saved earlier";
      }
    }
  }
  if (st.phase === "ended" && st.request && !(cur && cur.final)) {     // the last request and the end, read-only
    cur = st.request; cur.final = true; schema = cur.schema; hand = cur.hand || {};
    $("task").textContent = taskLine(cur);
    $("count").textContent = `calls ${cur.call} of ${cur.call_limit}`;
    renderRequest(cur);
    $("handtitle").textContent = `Hand at the last request (call ${cur.call}), not at the end`;
    for (const e of (st.end_pictures || [])) {
      $("req").append(el("pre", {class: "rt mono", text: e.caption + ":"}),
                      el("div", {class: "rp"}, el("img", {src: media(e.url), onclick: () => zoom(e.url)})));
    }
    camForRequest(cur, true, st.end_pictures || []);
    return;
  }
  if (st.phase !== "your_turn" || !st.request) { preview(); return; }
  const r = st.request;
  if (cur && cur.n === r.n) return;
  cur = r; schema = r.schema; hand = r.hand || {};
  $("task").textContent = taskLine(r);
  $("count").textContent = `call ${r.call} of ${r.call_limit}`;
  $("banner").className = "banner okb";
  $("banner").textContent = r.kind === "plan" ? "Your turn: read the request, then build the plan below and Send."
                                              : "Your turn: look at the new pictures and the RESULT, then choose what next and Send.";
  $("builder").classList.remove("hidden");
  $("msg").textContent = "";
  renderRequest(r);
  camForRequest(r, false, []);
  S = newState(r.kind);
  redraw();
}

pollState(render);
