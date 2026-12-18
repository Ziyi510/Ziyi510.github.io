// Page B: build lrd's replies with buttons, one stage at a time. The page writes the JSON; the board checks it with
// lrd's own check_plan / check_verdict before it goes to the method (runda's choice 3). One screen (2026-12-18): left =
// what you see (camera, fingertip forces, the hand, what the last stage did), right = what you do (the stage, or done /
// fail). With no task the whole page is there, empty, the form greyed out.
"use strict";
const G = window.GuiModel;
let cur = null, schema = null, hand = {}, S = null;
const OFF_TARGET = 0.1;        // bend units: measured this far from the target is marked in the hand table

// ------------------------------------------------------------------ small widgets
function seg(options, value, onPick, opts = {}) {
  return el("span", {class: "seg"}, options.map(o => {
    const v = typeof o === "object" ? o.v : o, label = typeof o === "object" ? o.label : o;
    const dis = opts.disabled && opts.disabled(v);
    return el("button", {class: v === value ? "on" : "", disabled: dis || undefined, title: opts.title,
                         onclick: () => { onPick(v); redraw(); }}, label);
  }));
}

function stepper(value, lo, hi, steps, onSet, digits = 2, from = null) {
  // an empty box is a field not in the stage: no grey placeholder value in it (in a screenshot it reads like a value
  // already set); where the finger is now is the "now X" note next to it
  const start = typeof value === "number" ? value : (typeof from === "number" ? from : 0);
  const inp = el("input", {type: "number", step: "any", min: lo, max: hi,
                           value: typeof value === "number" ? value : ""});
  inp.addEventListener("change", () => {     // a typed value is kept as typed (choice 2: no precision limit);
    const v = parseFloat(inp.value);           // only whole-number fields (repeat) are rounded
    if (!isNaN(v)) onSet(digits === 0 ? Math.round(G.clamp(v, lo, hi)) : G.clamp(v, lo, hi));
    redraw();
  });
  const btn = d => el("button", {onclick: () => { onSet(+G.clamp(start + d, lo, hi).toFixed(digits)); redraw(); }},
                      (d > 0 ? "+" : "−") + Math.abs(d));
  const neg = steps.map(s => btn(-s)).reverse(), pos = steps.map(s => btn(s));
  return el("span", {class: "row"}, neg, inp, pos);
}

function fmt(v) { return typeof v === "number" ? v.toFixed(2) : (v === null || v === undefined ? "–" : String(v)); }

// ------------------------------------------------------------------ the finger fields
// Every field of every finger is on the page (the user, 2026-12-18): a field is in the stage once you touch it (click a
// value or type one: its name lights up); "×" takes it out. A finger with no field set is not listed (keeps its target
// and hold). With "sweep" set, only opp / sway may go with it: setting sweep clears the finger's other fields and locks
// them (G.setField), so nothing set on the page is left out of the reply unseen.
function fieldBox(label, active, remove, locked, ...kids) {
  const box = el("div", {class: "field" + (active ? " on" : "") + (locked ? " dim" : "")}, el("span", {class: "lbl"}, label),
                 kids, active ? el("button", {class: "x", title: "take this field out of the stage",
                                              onclick: () => { remove(); redraw(); }}, "×") : null);
  if (locked) box.querySelectorAll("button, input").forEach(x => { x.disabled = true; });
  return box;
}

function deltaNote(v, base) {
  if (typeof base !== "number" || typeof v !== "number") return el("span", {class: "note"},
    base === null || base === undefined ? "" : `now ${fmt(base)}`);
  const d = G.r2(v - base);
  return el("span", {}, el("span", {class: "note"}, `now ${fmt(base)} `),
            el("span", {class: "delta"}, `Δ ${d >= 0 ? "+" : ""}${d.toFixed(2)}`));
}

function fingerRow(cards, idx, f) {
  const fs = cards[idx].fingers[f];
  const allowed = new Set(schema.fields[f]);
  const base = field => G.base(cards, idx, f, field, hand);
  const set = (k, v) => G.setField(fs, k, v);
  const clear = k => () => G.setField(fs, k, null);
  const dim = k => G.locked(fs, k);
  const row = el("div", {class: "frow" + (fs.on ? " on" : "")},
    el("div", {class: "fhead"}, el("span", {class: "fname"}, f),
       el("span", {class: "note"}, fs.on ? "in this stage" : "not listed: keeps its target and hold")));
  const add = (k, ...kids) => { if (allowed.has(k)) row.append(fieldBox(k, fs[k] !== null, clear(k), dim(k), ...kids)); };
  add("bend", stepper(fs.bend, 0, 1, [0.05, 0.2], v => set("bend", v), 2, base("bend")), deltaNote(fs.bend, base("bend")));
  add("tip", stepper(fs.tip, 0, 1, [0.05, 0.2], v => set("tip", v), 2, base("tip")), deltaNote(fs.tip, base("tip")));
  if (allowed.has("opp")) {
    const [lo, hi] = schema.swing_range;
    const now = base("opp") === null ? null : G.oppRad(base("opp"), schema);
    add("opp", seg(Object.keys(schema.slots), fs.opp, v => set("opp", v)), el("span", {class: "note"}, "or swing (rad)"),
        stepper(fs.opp === null ? null : G.oppRad(fs.opp, schema), lo, hi, [0.05], v => set("opp", v), 2, now),
        deltaNote(fs.opp === null ? null : G.oppRad(fs.opp, schema), now));
  }
  add("sway", seg(schema.sways, fs.sway, v => set("sway", v)),
      el("span", {class: "note"}, (hand.index || {}).sway ? `now ${(hand.index || {}).sway}` : ""));
  if (allowed.has("contact")) {
    const bad = new Set(schema.not_allowed.map(x => x.join("@")));
    const c = fs.contact || {};
    add("contact", seg(schema.contacts, fs.contact ? c.force : null, v => set("contact", {force: v, part: c.part || "pad"})),
        el("span", {class: "note"}, "with"),
        seg(schema.parts, fs.contact ? c.part : null, v => set("contact", {force: c.force || "touch", part: v}),
            {disabled: p => c.force === "none" || bad.has(`${c.force || "touch"}@${p}`)}));
  }
  add("sweep", seg(["open", "close"], fs.sweep, v => set("sweep", v)));
  if (allowed.has("stroke")) row.append(strokeBox(fs, set, clear("stroke"), dim("stroke")));
  return row;
}

function dirButtons(list, onChange) {
  return el("span", {class: "seg"}, schema.dir_words.map(w => el("button", {class: list.includes(w) ? "on" : "",
    onclick: () => { onChange(G.toggleDir(list, w, schema)); redraw(); }}, w)));
}

// A stroke's kind is chosen in its finger's card; its options go to the "stroke options" box, the grid's empty cell
// next to "little" (2026-12-18), so opening them moves no other button on the page.
const KINDS = {dir: "slide dir", about: "turn about", apart: "apart", together: "together"};
function strokeBox(fs, set, clear, dim) {
  const s = fs.stroke;
  return fieldBox("stroke", s !== null, clear, dim,
    seg(Object.entries(KINDS).map(([v, label]) => ({v, label})), s ? s.mode : null,
        v => set("stroke", {...(s || G.newStroke()), mode: v})),
    s ? el("span", {class: "note"}, "→ stroke options") : null);
}

// The stroke's "normal" is the way the pad presses INTO the surface (lrd_v5: "direction into surface"); "surface
// normal" read as the surface's outward normal, the opposite way (runda 2026-12-18). The sense of a turn is seen from
// the end the axis words point to (the rules' "positive end"; "axis tip" read like the fingertip).
const PRESS = "press toward (optional):";
function strokeOptions(f, s) {
  const sub = el("div", {class: "sopts", "data-finger": f},
                 el("div", {class: "sohead"}, el("b", {}, f), ` stroke: ${KINDS[s.mode]}`));
  if (s.mode === "dir") {
    sub.append(el("div", {class: "row"}, el("span", {class: "note"}, "direction (1–2):"), dirButtons(s.dirs, v => s.dirs = v)));
    sub.append(el("div", {class: "row"}, el("span", {class: "note"}, PRESS), dirButtons(s.normal, v => s.normal = v)));
  } else if (s.mode === "about") {
    sub.append(el("div", {class: "row"}, el("span", {class: "note"}, "axis (1–2):"), dirButtons(s.about, v => s.about = v)));
    sub.append(el("div", {class: "row"}, el("span", {class: "note"}, "sense, seen from the end the axis points to:"),
                  seg(schema.senses, s.sense, v => s.sense = v)));
  } else {
    sub.append(el("div", {class: "note"}, `"${s.mode}": two pads move ${s.mode === "apart" ? "away from" : "toward"} each other along the surface (give the other finger the same stroke)`));
    sub.append(el("div", {class: "row"}, el("span", {class: "note"}, PRESS), dirButtons(s.normal, v => s.normal = v)));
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
  return sub;
}

// the grid's sixth cell: the options of each finger's stroke (none: a note)
let PANEL_H = 0;                       // its height with one stroke open (fitRight), kept for the whole turn
function strokePanel(card) {
  const open = schema.fingers.filter(f => card.fingers[f].stroke);
  return el("div", {class: "frow strokes" + (open.length ? " on" : ""), style: PANEL_H ? `min-height:${PANEL_H}px` : ""},
    el("div", {class: "fhead"}, el("span", {class: "fname"}, "stroke options"),
       open.length ? null : el("span", {class: "note"}, "appear here once a finger's stroke kind is chosen")),
    open.map(f => strokeOptions(f, card.fingers[f].stroke)));
}

// ------------------------------------------------------------------ stages and done_when
function stageCard(cards, idx, removable) {
  const c = cards[idx];
  const name = el("input", {class: "name", value: c.name, placeholder: "name"});
  name.addEventListener("input", () => { c.name = name.value; preview(); });
  // one stage per reply (the user, 2026-12-18): no order to change, and every stage ends in a review ("after"
  // stays the protocol's default, review). No goal (the user, 2026-12-18; optional in the protocol).
  const opts = el("span", {class: "row opts"},
    el("span", {class: "note"}, "speed"), seg(schema.speeds, c.speed, v => c.speed = v),
    el("span", {class: "note"}, "hold s"), stepper(c.hold_s, 0, schema.max_hold_s, [0.5], v => c.hold_s = v, 1));
  const head = el("div", {class: "head"}, el("b", {}, "Stage"), name, opts);
  return el("div", {class: "card stage"}, head,
            el("div", {class: "fingers"}, schema.fingers.map(f => fingerRow(cards, idx, f)), strokePanel(c)));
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

// every call shows one empty stage card, named after the stage's number in the episode (the controller's count: the
// last result's stage + 1), so "Episode so far" does not read "stage 3 stage 1"
function nextStage(r) {
  const res = r && r.sections && r.sections.result;
  return res && typeof res === "object" && Number.isInteger(res.stage) ? res.stage + 1 : 1;
}

function newState(kind, r) {
  return {kind, cards: [G.newCard(0, nextStage(r))], done_when: [G.newCondition()]};
}

// ------------------------------------------------------------------ the builder
// One stage at a time, nothing to choose but the stage (the user, 2026-12-18): every call shows one stage card and Send
// runs it (the first call sends it as the plan, later ones as lrd_v5's "adjust": the page writes the verdict). From
// the second call "done" and "fail" are buttons of their own. lrd_v5's "next", "replan", multi-stage plans,
// "continue", reasons and goals are not offered (README, "one stage at a time").
// On the real hand the page writes done_when itself (lrd_v5 needs one) and the board runs the runner with
// --set gate.max_rejections=1, so "done" always ends the episode; the operator judges the result (README).
const REAL_DONE_WHEN = [{finger: "thumb", type: "event", value: "contact"}];
const ENDS = {
  done: () => REAL.on || REMOTE ? "Done: this ends the task now, and the person at the hand judges it. End it?"
                                : "Done: the task is complete (the controller's gate checks done_when). Send it?",
  fail: () => "Fail: the task cannot be completed. This ends it now. End it?",
};

function build() {
  const b = $("builder");
  b.innerHTML = "";
  if (!S || !schema) {
    b.append(el("div", {class: "note"}, "The form appears once the page reaches the hand computer."));
    return;
  }
  if (cur) {                           // no task: the top banner says to wait; no "your turn" line here
    const call = `call ${cur.call} of ${cur.call_limit}`;
    const fill = REAL.on || REMOTE;    // the real hand: no done_when card (see REAL_DONE_WHEN)
    b.append(S.kind === "plan"
      ? el("div", {class: "banner okb"}, `Your turn (${call}): the first stage` + (fill ? "." : ", and done_when."))
      : el("div", {class: "banner okb row"}, `Your turn (${call}): the next stage, or end the task:`,
           ...Object.keys(ENDS).map(v => el("button", {class: "end", onclick: () => end(v)}, v))));
  }
  b.append(stageCard(S.cards, 0, false));
  if (S.kind === "plan") {
    if (REAL.on || REMOTE) S.done_when = REAL_DONE_WHEN.map(c => ({...c}));
    else b.append(doneWhenBox(S.done_when));
  }
}

function redraw() {
  const sc = $("rscroll"), keep = sc.scrollTop;
  build();
  sc.scrollTop = keep;
  preview();
  fitRight();
}

function reply(endWith) { return G.replyOf(S.kind, S, endWith); }
let SENT = null;                       // the last reply this page sent (tests read it)

// One page, nothing to scroll (the user, 2026-12-18): the form is scaled down until it fits the right column, and the
// "Last stage" text gets smaller until it fits its panel (each with a floor, so it stays legible).
// The form's scale is set once per turn, and the "stroke options" cell keeps the height it has with one stroke open,
// so a click that opens a stroke's options neither rescales the form nor moves a button the agent aimed at from its
// last screenshot. Within a turn the scale only ever gets smaller (two strokes open at once).
let ZOOM = null;                       // this turn's scale (null: measure at the next redraw)
function shrinkTo(z) {
  const sc = $("rscroll"), b = $("builder");
  b.style.zoom = String(z);
  for (let i = 0; i < 4 && sc.scrollHeight > sc.clientHeight + 1 && sc.clientHeight > 0; i++) {
    z = Math.max(0.55, z * (sc.clientHeight / sc.scrollHeight) * 0.99);
    b.style.zoom = String(z);
  }
  return z;
}
function fitRight() {
  if (ZOOM === null && $("rscroll").clientHeight > 0) {
    $("builder").style.zoom = "1";
    const f = S && S.cards && schema && schema.fingers.find(x => (schema.fields[x] || []).includes("stroke"));
    const fs = f ? S.cards[0].fingers[f] : null;
    if (fs && fs.stroke === null && !Object.values(S.cards[0].fingers).some(x => x.stroke)) {
      PANEL_H = 0;
      fs.stroke = G.newStroke();       // "slide dir": the most options of the four kinds
      build();
      const p = document.querySelector("#builder .frow.strokes");
      PANEL_H = p ? p.offsetHeight : 0;
      fs.stroke = null;
      build();
    }
    ZOOM = shrinkTo(1);
  }
  ZOOM = shrinkTo(ZOOM || 1);
}
function fitInfo() {
  const box = $("info");
  for (let px = 13; px >= 8; px -= 0.5) {
    box.style.fontSize = px + "px";
    if (box.scrollHeight <= box.clientHeight + 1) break;
  }
}
function fitAll() { ZOOM = null; fitRight(); fitInfo(); }
window.addEventListener("resize", fitAll);

// Check and Send only while it is your turn (the form stays visible, greyed out, at any other time); the line above
// them says in words what Send will send
function preview() {
  if (!S) return;
  const live = !!cur && $("chip").dataset.phase === "your_turn";
  $("btn-check").disabled = !live;
  $("btn-send").disabled = !live;
  $("builder").classList.toggle("off", !live);
  $("sum").textContent = !cur ? "" : G.summary(S.cards[0]) +
    (S.kind === "plan" && !(REAL.on || REMOTE) ? " done_when: " + S.done_when.map(c => `${c.finger} ${c.type} ${c.value}`).join("; ") : "");
}

async function send(path, body) {
  const j = await api(`/api/run/${RUN_ID}/${path}`, body);
  $("msg").className = j.ok ? "note" : "errors";
  return j;
}

async function check(sendIt) {
  if (!cur || !S) return;
  const r = reply();
  const j = await send(sendIt ? "answer" : "check", {n: cur.n, reply: r});
  $("msg").textContent = j.ok ? (sendIt ? "sent" : "passes the check") : (j.errors || [j.error]).join("\n");
  if (j.ok && sendIt) { SENT = r; $("btn-send").disabled = true; }
}

// "done" / "fail": one click and a confirmation, then the task ends (no Check: they carry no stage)
async function end(v) {
  if (!cur || !S || S.kind === "plan" || $("chip").dataset.phase !== "your_turn" || !confirm(ENDS[v]())) return;
  const r = reply(v);
  const j = await send("answer", {n: cur.n, reply: r});
  $("msg").textContent = j.ok ? `sent: ${v}` : (j.errors || [j.error]).join("\n");
  if (j.ok) { SENT = r; document.querySelectorAll("#builder button.end, #btn-send").forEach(b => { b.disabled = true; }); }
}
$("btn-check").addEventListener("click", () => check(false));
$("btn-send").addEventListener("click", () => check(true));
$("btn-halt").addEventListener("click", async () => {
  if (!RUN_ID || !confirm("End the whole episode now? (It cannot be continued.)")) return;
  await api(`/api/run/${RUN_ID}/halt`, {});
});

// ------------------------------------------------------------------ what the request says, shown as it is meant
// Everything in the method's request is on the page: the task in the header, the hand in "Hand now", the run's setup
// (mount, camera, REACH) in "Setup of this task", the rest of a review in the panel above the form. Only the reply
// instructions are left out: the form is the reply. The method's rules are in the Skydive prompt (prompts/).
function txt(v) {
  if (v === null || v === undefined) return "–";
  if (Array.isArray(v)) return v.map(txt).join(", ");
  if (typeof v === "object") return Object.entries(v).map(([k, x]) => `${k} ${txt(x)}`).join(", ");
  return String(v);
}

function stageText(st) {
  if (!st || typeof st !== "object") return txt(st);
  const fingers = Object.entries(st.fingers || {}).map(([f, fs]) => `${f} ` + Object.entries(fs || {})
    .map(([k, v]) => `${k} ${txt(v)}`).join(", ")).join("; ");
  const extra = ["speed", "after", "hold_s"].filter(k => k in st).map(k => `${k} ${st[k]}`).join(", ");
  return `${st.name || "?"}: ${fingers || "no finger"}` + (extra ? ` (${extra})` : "") + (st.goal ? ` · goal: "${st.goal}"` : "");
}

function condText(c) { return `${c.finger} ${"event" in c ? "event " + c.event : "state " + c.state}`; }

const H = (t) => el("div", {class: "sec"}, t);
const L = (t, cls) => el("div", {class: "line" + (cls ? " " + cls : "")}, t);

// The setup's sentences on the hand, the mount, gravity and the camera, under the picture they describe (runda
// 2026-12-18: in the Prompt window only, they had to be remembered at every step). To keep the room of "Last stage",
// "The camera looks from ..." is left to the Prompt window when "In the camera picture ..." is there: that sentence
// places every hand direction in the picture, the other one only the picture's up and right. REACH stays there too.
function camSetup(r) {
  const lines = (((r && r.system) || {}).head || "").split("\n");
  const side = (lines[0].match(/\b(left|right) hand\b/) || [""])[0];
  let rest = lines.slice(1).join(" ").trim();
  if (/In the camera picture/.test(rest)) rest = rest.replace(/The camera looks from [^.]*\.\s*/, "");
  return (side ? side[0].toUpperCase() + side.slice(1) + ". " : "") + rest;
}

function renderTask(r) {
  const sec = (r && r.sections) || {};
  const setup = r ? camSetup(r) : "";
  $("camset").classList.toggle("hidden", !setup);
  $("camset").innerHTML = "";
  if (setup) $("camset").append(el("b", {}, "Setup: "), setup);
  $("task").textContent = r ? (sec.task || taskLine(r)) : "No task yet";
  $("task").classList.toggle("none", !r);
  $("count").textContent = r ? `call ${r.call} of ${r.call_limit}` : "";
}

const HAND_KEYS = new Set(["bend", "asked", "contact", "force", "opp", "sway", "tip", "expect", "shape"]);
// "base joint 7° less bent than its usual curve" -> "base −7°" (the method's own words when they do not match)
function shapeShort(t) {
  if (typeof t !== "string") return txt(t);
  const m = [...t.matchAll(/(\w+) joint (\d+)° (more|less) bent/g)];
  return m.length ? m.map(x => `${x[1]} ${x[3] === "more" ? "+" : "−"}${x[2]}°`).join(", ") : t;
}

function renderHand(r) {
  const sec = (r && r.sections) || {};
  const src = (sec.hand_now && sec.hand_now.fingers) || (sec.result && sec.result.fingers) || {};
  const fingers = (schema && schema.fingers) || G.FINGERS;
  const live = REAL.on || REMOTE;
  const t = el("table", {class: "t"}, el("tr", {}, ["finger", "target", "measured", "contact", "force",
    ...(live ? ["fz now"] : []), "opp / sway", "tip"].map(h => el("th", {}, h))));
  const more = [];
  for (const f of fingers) {
    const h = r ? (hand[f] || {}) : {}, x = src[f] || {};
    // choice 2: the page adds deltas to the target; when the finger is far from it (blocked, held back by the
    // controller, still moving), say so next to both numbers
    const off = typeof h.target === "number" && typeof h.bend === "number" && Math.abs(h.target - h.bend) > OFF_TARGET;
    const why = off ? `measured ${fmt(h.bend)} is ${Math.abs(h.target - h.bend).toFixed(2)} from the target ${fmt(h.target)}: ` +
                      "the finger is blocked, held back, or still moving. Deltas start from the target." : undefined;
    const force = "force" in x ? txt(x.force) + ("peak_force" in x ? ` (peak ${txt(x.peak_force)})` : "") : "–";
    const expect = "";
    t.append(el("tr", {class: off ? "off" : ""}, el("td", {}, f),
      el("td", {title: why}, fmt(h.target) + (h.asked_text ? ` (${h.asked_text})` : "") + (off ? " ⚠ far from the target" : "")),
      el("td", {title: why}, fmt(h.bend)), el("td", {}, (h.contact || "–") + expect), el("td", {}, force),
      ...(live ? [el("td", {class: "fznow", id: "fz-" + f}, el("canvas"), el("span", {class: "v"}, "–"))] : []),
      el("td", {}, f === "thumb" ? [h.opp_text || "", typeof h.swing === "number" && !/\brad\b/.test(h.opp_text || "")
                                    ? ` (swing ${h.swing.toFixed(2)} rad)` : ""].join("") || "–"
                    : f === "index" ? (h.sway || "–") : ""),
      el("td", {}, typeof h.tip_measured === "number" && h.tip_measured !== h.tip
                    ? `${fmt(h.tip)} (measured ${fmt(h.tip_measured)})` : fmt(h.tip))));
    if (sec.hand_now) {                      // a value the page does not know yet (none in lrd_v5 so far)
      const rest = Object.entries(x).filter(([k]) => !HAND_KEYS.has(k));
      if (rest.length) more.push(`${f}: ` + rest.map(([k, v]) => `${k} ${txt(v)}`).join(" · "));
    }
  }
  const hn = sec.hand_now || {};
  for (const [k, v] of Object.entries(hn)) if (!["fingers", "down", "unit"].includes(k)) more.push(`${k}: ${txt(v)}`);
  $("handtab").innerHTML = "";
  $("handtab").append(t, more.length ? el("div", {class: "more"}, more.join("\n")) : "");
  if (LASTFORCE) renderForces(LASTFORCE);
}

// The opening of lrd_v5's system prompt, written for API models, says three things this page does otherwise (the
// controls write the JSON; one stage per reply): they are left out of the setup shown here (README).
const SETUP_DROP = [" Return one JSON object.", " Use the fewest stages that accomplish the goal.",
                    " Prefer a single coordinated motion when possible."];
function setupText(r) {
  const sys = (r && r.system) || {};
  const head = SETUP_DROP.reduce((t, s) => t.replace(s, ""), sys.head || "");
  return r ? ([head, sys.reach].filter(Boolean).join("\n\n") || "(no setup text in this request)")
           : "No task yet: the setup (which hand, the mount, the camera, REACH) appears here when a task starts.";
}

// ---- the prompt window: this task's setup + the Skydive prompt (the page, the method's rules), sized to fit
// without scrolling; a click anywhere outside the window, or Esc, closes it
let PROMPT_TEXT = window.SKYDIVE_PROMPT || null;
async function openPrompt() {
  if (!PROMPT_TEXT) {
    try { const j = await api("/api/prompt"); if (j.text) PROMPT_TEXT = j.text; } catch (e) { /* the embedded one */ }
  }
  const box = $("ptext");
  box.innerHTML = "";
  box.append(el("span", {class: "h"}, "SETUP OF THIS TASK (from this task's request)\n"),
             el("span", {class: "setup"}, setupText(cur || LAST) + "\n\n"),
             el("span", {}, PROMPT_TEXT || "(the prompt could not be loaded)"));
  $("pwin").classList.remove("hidden");
  for (let px = 13; px >= 9; px -= 0.5) {        // the largest text that fits in the window's columns (at least 9 px)
    box.style.fontSize = px + "px";
    box.style.columnWidth = Math.round(px * 27) + "px";
    if (box.scrollWidth <= box.clientWidth + 2 && box.scrollHeight <= box.clientHeight + 2) break;
  }
}
function closePrompt() { $("pwin").classList.add("hidden"); }
$("btn-prompt").addEventListener("click", openPrompt);
$("pwin").addEventListener("click", e => { if (e.target === $("pwin")) closePrompt(); });
document.addEventListener("keydown", e => { if (e.key === "Escape") closePrompt(); });
let LAST = null;            // the last request seen (the setup stays readable after the episode ends)

const RESULT_KEYS = new Set(["listed", "asked", "bend", "reached", "contact", "force", "peak_force", "met"]);
function renderInfo(r) {
  const box = $("info");
  box.innerHTML = "";
  const sec = (r && r.sections) || {};
  const c = el("div", {});
  const res = sec.result;
  if (res && typeof res === "object") {
    c.append(H(`Stage ${res.stage} ${res.name || ""} · ${res.result || "?"}` + (res.seconds != null ? ` (${res.seconds} s)` : "")));
    if (sec.ran_since) c.append(L("Ran since your last reply: " + sec.ran_since));
    if (sec.just_ran) c.append(L("You asked: " + stageText(sec.just_ran)));
    const t = el("table", {class: "t"}, el("tr", {}, ["finger", "listed", "asked", "reached", "contact", "force", "met"]
      .map(h => el("th", {}, h))));
    for (const [f, x] of Object.entries(res.fingers || {})) {
      if (!x || typeof x !== "object") { t.append(el("tr", {}, el("td", {}, f), el("td", {colspan: 7}, txt(x)))); continue; }
      const rest = Object.entries(x).filter(([k]) => !RESULT_KEYS.has(k)).map(([k, v]) => `${k} ${txt(v)}`).join(" · ");
      t.append(el("tr", {}, el("td", {}, f), el("td", {}, txt(x.listed)), el("td", {}, txt(x.asked)),
        el("td", {}, txt(x.bend) + ("reached" in x ? (x.reached ? " (reached)" : " (not reached)") : "")),
        el("td", {}, txt(x.contact)), el("td", {}, txt(x.force) + ("peak_force" in x ? ` (peak ${txt(x.peak_force)})` : "")),
        el("td", {class: x.met === true ? "ok" : x.met === false ? "bad" : ""}, txt(x.met))));
      // every other measurement on one full-width line under the finger's row (a narrow column would wrap it)
      if (rest) t.append(el("tr", {class: "more"}, el("td", {}), el("td", {colspan: 6}, "more: " + rest)));
    }
    c.append(t);
    for (const [k, v] of Object.entries(res)) if (!["stage", "name", "result", "seconds", "fingers"].includes(k)) c.append(L(`${k}: ${txt(v)}`));
  } else if (res !== null && res !== undefined) {
    c.append(H("Result"), L(txt(res)));
  }
  if (sec.gate !== null && sec.gate !== undefined && !(REAL.on || REMOTE))
    c.append(H("Gate (your done was checked)"), L(txt(sec.gate)));
  const dw = REAL.on || REMOTE ? null : sec.done_when;      // the page's own done_when on the real hand: not shown
  if (dw) {
    c.append(H("done_when" + (dw.stage !== undefined ? ` (registered at stage ${dw.stage})` : "")));
    if (Array.isArray(dw.registered)) c.append(L(dw.registered.map(condText).join("; ")));
    if (dw.met) c.append(L("✓ met so far: " + dw.met, "ok"));
    if (dw.not_yet) c.append(L("✗ not yet: " + dw.not_yet, "bad"));
    if (dw.not_measurable) c.append(L("not measurable on this hand: " + dw.not_measurable));
  }
  if (Array.isArray(sec.remaining) && sec.remaining.length) {      // (one stage at a time: normally none)
    c.append(H("Remaining plan"));
    sec.remaining.forEach((s, i) => c.append(L(`${i + 1}. ${stageText(s)}`)));
  }
  // (not shown: "your last decision", which carries only the verdict the page wrote, adjust, with no reason;
  // on the real hand the page wrote done_when itself: its registration line is not Skydive's)
  const episode = (sec.episode || []).filter(x => !((REAL.on || REMOTE) && x.startsWith("done_when registered")));
  if (episode.length) { c.append(H("Episode so far")); episode.forEach(x => c.append(L(x))); }
  if (sec.other && sec.other.length) { c.append(H("Also in this request")); sec.other.forEach(x => c.append(L(x))); }
  if (c.children.length) box.append(c);
  else box.append(el("div", {class: "empty"}, r ? "This is the first call: nothing has run yet. Write the first stage."
                                                : "Nothing yet: the result of each stage appears here."));
  fitInfo();
}

// ---- the camera panel: the pictures of the current request (and the end), newest first by default
let cam = {list: [], sel: 0, key: null};

function picLabel(text) {
  const line = (text || "").trim().split("\n").pop();
  const camName = (line.match(/(\w+) camera/) || [])[1];
  const kind = /before/i.test(line) ? "before the stage" : /after/i.test(line) ? "after the stage"
             : /current/i.test(line) ? "now" : line.replace(/[:(].*$/, "").trim().toLowerCase();
  return camName && MULTICAM ? `${kind} · ${camName}` : kind;
}
let MULTICAM = false;          // the real hand has one camera: its name is left off the buttons

function requestPictures(r) {
  MULTICAM = new Set(r.parts.filter(p => "text" in p).map(p => (p.text.match(/(\w+) camera/) || [])[1]).filter(Boolean)).size > 1;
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
    const img = el("img", {title: "click to enlarge", onclick: () => zoom(p.live ? "/api/real/camera.jpg?t=" + Date.now() : p.url)});
    box.append(img);
    if (p.live && REMOTE) livePoll(img);
    else { img.addEventListener("load", () => camShape(img)); img.src = media(p.url); }
  }
  $("camcap").textContent = (p.live ? "live camera" : (cam.caption || "")) + " · click to enlarge";
}

// ---- the real hand: live camera first, fingertip forces (only during an episode), emergency stop, judgement
const REAL = {on: false, judge: null, polling: false};
const dash = v => (v === null || v === undefined ? "–" : v);
const LIVE = {label: "live", url: "/api/real/camera.mjpg", live: true};

function withLive(list) { return REAL.on ? [LIVE, ...list] : list; }

// The Skydive page reaches the board through the relay, which cannot carry the camera.mjpg stream: the live picture
// is camera.jpg asked again shortly after the last one arrived (about one a second). It stops when the picture
// leaves the page.
// the camera box and the left column take the shape of the camera's pictures (1280 x 720 on the real hand)
function camShape(img) {
  if (img.naturalWidth && img.naturalHeight)
    document.documentElement.style.setProperty("--cam-ar", (img.naturalWidth / img.naturalHeight).toFixed(4));
}

function livePoll(img) {
  const next = () => { if (img.isConnected) img.src = media("/api/real/camera.jpg?t=" + Date.now()); };
  img.onload = () => { camShape(img); setTimeout(next, 700); };
  img.onerror = () => setTimeout(next, 1000);
  next();
}

function drawTaxels(cv, fz) {
  const ctx = cv.getContext("2d");
  cv.width = 12; cv.height = 10;               // tactile.py: k % 12 along the finger, k // 12 around it
  const img = ctx.createImageData(12, 10);
  (fz || []).forEach((v, k) => {
    // the real taxels read 1..36 in contact (lrd_v5 real runs, 2026-12-16: median 8): full brightness at 30, on a
    // square-root scale so a light touch shows
    const x = k % 12, y = Math.floor(k / 12), a = Math.min(1, Math.sqrt(Math.max(0, v) / 30)), o = (y * 12 + x) * 4;
    img.data[o] = Math.round(255 * a); img.data[o + 1] = Math.round(176 * a); img.data[o + 2] = Math.round(32 * a);
    img.data[o + 3] = 255;
  });
  ctx.putImageData(img, 0, 0);
}

// the fingertip forces live in Hand now's "fz now" column: the value, a 12 x 10 map, STALL. The colour is the value
// itself against the method's own levels (controller_real.json sensing.tip_force, on calc fz as it is: free air reads
// exactly 0, a contact starts at 10), not a change from a page-made zero: a finger already holding something when the
// page loads (S1's pen) shows its force.
let LASTFORCE = null;
const FSTAT = "fz now = fingertip force sensor, live (0 = nothing, contact from 10)";
function blankForces(why) {
  LASTFORCE = null;
  for (const n of G.FINGERS) {
    const c = $("fz-" + n);
    if (!c) continue;
    c.classList.remove("felt", "touch", "strong");
    c.querySelector(".v").textContent = "–";
    drawTaxels(c.querySelector("canvas"), []);
  }
  $("fstat").textContent = why === "no task" ? FSTAT + " · no task" : why;
  $("fstat").style.color = "";
}

function renderForces(j) {
  if (!j.ok) { $("fstat").textContent = j.error || "no hand data"; return; }
  LASTFORCE = j;
  const fl = j.flags || {};
  $("fstat").textContent = `${FSTAT} · hand: ${j.mode}${fl.overheat ? " · OVERHEAT" : ""}${fl.stale ? " · no data" : ""}`;
  $("fstat").style.color = j.mode === "estop" || fl.overheat ? "#ff8a8a" : "";
  for (const f of j.fingers) {
    const c = $("fz-" + f.name);
    if (!c) continue;
    const calc = f.calc || [null, null, null], fz = calc[2];
    const d = typeof fz === "number" ? fz : null;
    c.classList.toggle("felt", d !== null && d >= 3 && d < 10);
    c.classList.toggle("touch", d !== null && d >= 10 && d < 40);
    c.classList.toggle("strong", d !== null && d >= 40);
    const v = c.querySelector(".v");
    v.innerHTML = "";
    v.append(String(dash(fz)));
    if (f.stalled && f.stalled.length) v.append(el("span", {class: "stall"}, " STALL"));
    drawTaxels(c.querySelector("canvas"), f.fz);
  }
}

async function pollForces() {
  if (REAL.polling) return;
  REAL.polling = true;
  while (REAL.on && REAL.polling) {
    try { renderForces(await api("/api/real/hand")); } catch (e) { $("fstat").textContent = "hand: " + e; }
    await new Promise(r => setTimeout(r, REMOTE ? 1500 : 300));
  }
}

function realButtons() {                     // STOP HAND and the force panel: on the real hand, task or not
  if (REAL.buttons) return;
  REAL.buttons = true;
  $("btn-estop").classList.remove("hidden");
  $("btn-estop").onclick = async () => {
    const j = await api("/api/real/estop", {});
    $("banner").parentElement.classList.remove("hidden");
    $("banner").className = "banner err";
    $("banner").textContent = j.ok ? j.message : "Emergency stop FAILED: " + (j.error || "no answer") + ". Use the hand's own stop.";
  };
}

function startReal() {
  if (REAL.on) return;
  REAL.on = true;
  document.body.classList.add("real");
  realButtons();
  const opts = [["success", "success"], ["not_done", "not done"], ["unsure", "unsure"]];
  const pick = v => { REAL.judge = v; $("judgebtns").querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.v === v)); };
  for (const [v, t] of opts) $("judgebtns").append(el("button", {"data-v": v, onclick: () => pick(v)}, t));
  $("btn-judge").onclick = async () => {
    if (!REAL.judge) { $("judgemsg").textContent = "choose one first"; return; }
    const j = await api(`/api/run/${RUN_ID}/judge`, {verdict: REAL.judge, note: $("judgenote").value});
    $("judgemsg").textContent = j.ok ? "saved" : (j.error || "not saved");
  };
}

function camForRequest(r) {
  const list = requestPictures(r);
  const newest = list.findIndex(p => /^(after|now)/.test(p.label));   // the first camera's newest picture
  showCam(withLive(list), REAL.on ? 0 : (newest >= 0 ? newest : 0), "req-" + r.n, `call ${r.call}`);
}

function taskLine(r) {
  return (r.parts.find(p => "text" in p) || {text: ""}).text.split("\n")[0].replace(/^TASK: /, "");
}

// ------------------------------------------------------------------ phases
const CHIP = {idle: "waiting for task", booting: "starting", your_turn: "your turn", running: "hand moving",
              ended: "ended"};
function setPhase(ph) {
  const chip = $("chip");
  chip.dataset.phase = ph;
  chip.className = "chip " + (ph === "idle" ? "booting" : ph);
  chip.textContent = CHIP[ph] || ph;
  $("banner").parentElement.classList.toggle("hidden", ph === "your_turn");   // the form's own banner says it then
  $("btn-halt").disabled = !RUN_ID || ph === "ended" || ph === "idle";
  preview();
}

// no task (no episode yet, or the last one has ended): the whole page, empty, with the form greyed out
function emptyPage(banner, camCaption, keepTask) {
  cur = null; hand = {};
  if (!keepTask) renderTask(null);
  renderHand(null);
  renderInfo(null);
  $("msg").textContent = "";
  S = newState("plan");
  ZOOM = null;
  redraw();
  $("banner").className = "banner wait";
  $("banner").textContent = banner;
  if (REAL.on || REMOTE) { realButtons(); REAL.polling = false; blankForces("no task"); }
  if (camCaption !== undefined) showCam([], 0, "empty", camCaption);
}

async function idle() {
  let sc = null;
  try { sc = await api("/api/schema"); } catch (e) { sc = null; }
  schema = sc && sc.fingers ? sc : (window.SKYDIVE_SCHEMA || null);
  setPhase("idle");
  const problem = window.SKYDIVE_IDLE_NOTE;    // remote.js: no key, wrong key, or the relay / board not reachable
  emptyPage(problem || (REMOTE
    ? "No task yet. The operator starts it on the hand computer; this page fills in by itself. Stay on this page."
    : "No task yet."), "No picture: no task yet.");
  if (problem) { $("banner").className = "banner err"; $("chip").textContent = "no connection"; }
}

function render(st) {
  if (st.combo === "gui_real") startReal();
  if (!schema && st.request) schema = st.request.schema;
  setPhase(st.phase);
  if (st.phase === "booting") {
    const since = st.started ? ` ${fmtS(st.now - st.started)} so far` : "";
    $("banner").className = "banner wait";
    const what = REAL.on ? "the real-hand runner (it takes over the hand as it is)" : "the simulator";
    $("banner").textContent = `The task is starting: ${what}${since} (usually ${REAL.on ? "under a minute" : "1–3 minutes"}). ` +
      "The task text, the hand and the pictures come with the first request.";
    if (REAL.on) { showCam([LIVE], 0, "boot-live", ""); pollForces(); }
    else showCam([], 0, "boot", "No picture yet: the simulator is starting" + since + ".\n\nIts last log lines:\n" +
                 (st.log_tail || []).join("\n"));
    if (!S) { S = newState("plan"); redraw(); }
    return;
  }
  if (st.phase === "running") {
    $("banner").className = "banner wait";
    $("banner").textContent = `The hand is running your answer ${st.running_n}… ${fmtS(st.now - st.running_since)}. ` +
      "New pictures and the result come when the stage ends.";
    if (cam.caption && !cam.caption.startsWith("before your answer"))
      cam.caption = "before your answer (next picture when the stage ends)";
    showCam(cam.list, cam.sel, cam.key, cam.caption);
    if (REAL.on) pollForces();
    return;
  }
  if (st.phase === "ended") {
    if (cam.key && cam.key.startsWith("end-")) return;          // drawn once
    const o = st.outcome || {};
    const ends = (st.end_pictures || []).map(e => {
      const c = (e.caption.match(/the (\w+) camera/) || [])[1];
      return {label: "the end" + (c ? " · " + c : ""), url: e.url};
    });
    const last = st.request ? requestPictures(st.request) : [];
    emptyPage(endedBanner(st) + (REMOTE ? " Stay on this page: the next task appears here by itself." : ""), undefined, true);
    // the real hand has no automatic judge (o.success is the operator's, later): a neutral banner, not an error
    $("banner").className = "banner " + (REAL.on || REMOTE ? "wait" : o.success ? "okb" : "err");
    $("count").textContent = st.request ? `calls used: ${st.request.call} of ${st.request.call_limit}` : "";
    showCam([...ends, ...last], 0, "end-" + st.id,
            ends.length ? `ended · "the end" = the last picture ${REAL.on ? "the runner" : "the simulator"} saved` : "ended");
    if (REAL.on && !REMOTE) {                                    // the board's own page judges (no operator console)
      $("judge").classList.remove("hidden");
      ZOOM = null;                                               // less room for the (greyed) form now
      fitRight();
      const op = o.operator;
      if (op && !REAL.judge) {
        REAL.judge = op.verdict;
        $("judgebtns").querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.v === op.verdict));
        $("judgenote").value = op.note || "";
        $("judgemsg").textContent = "saved earlier";
      }
    }
    if (!(st.end_pictures || []).length && st.log_tail && st.log_tail.length)
      $("info").append(H("The runner's last lines"), L(st.log_tail.slice(-6).join("\n")));
    return;
  }
  if (st.phase !== "your_turn" || !st.request) return;
  const r = st.request;
  if (cur && cur.n === r.n) return;
  cur = r; schema = r.schema; hand = r.hand || {};
  renderTask(r);
  renderHand(r);
  renderInfo(r);
  LAST = r;
  $("banner").className = "banner okb";
  $("banner").textContent = r.kind === "plan" ? "Your turn: build the stage below, press Check, then Send."
    : "Your turn: look at the pictures and the last stage (bottom left), then write the next stage, or done / fail.";
  $("msg").textContent = "";
  camForRequest(r);
  if (REAL.on) pollForces();
  S = newState(r.kind, r);
  setPhase("your_turn");           // first: it hides the top banner, which changes the room the form is fitted to
  ZOOM = null;
  redraw();
  $("rscroll").scrollTop = 0;
}

if (RUN_ID) pollState(render);
else idle();
