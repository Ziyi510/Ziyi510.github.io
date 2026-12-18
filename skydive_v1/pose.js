// skydive_v1 prototype: set the next step on the XHAND's 3D model (view_hand's model, showhand/console/hand3d.js).
// Every pose value is set on the model, none is typed:
//   the middle part of a finger, dragged the way it curls: bend (both joints, coupled as the controller couples them);
//   thumb and index: the same part dragged sideways: thumb opp (5 slots) / index sway (2 positions) — the first few
//   pixels of a drag decide which, then it stays; the thumb's base, dragged: opp;
//   the fingertip part: tip (the last joint alone); a double click gives it back to the bend;
//   the wheel over a part: one step (0.05, or the next slot).
// Beside the model, per finger: contact and part; for thumb and index every stroke setting, always on show.
// One button: Execute next step. Opened on its own (the prototype), nothing reaches a hand: Execute only moves the grey
// model. On the website (tools/export_page.py sets window.SKYDIVE_API), link.js connects it to the board on the hand
// computer: the grey model is the hand's measured joints, and Execute sends the step to the controller.
import * as THREE from "three";
import { Hand3D } from "./hand3d.js";
import { TactileLayout, N_POINTS } from "./tactile.js";

const C = window.Channels;
const $ = (id) => document.getElementById(id);
const FINGERS = C.FINGERS;
// joint id -> [finger, what a drag on the link hanging on that joint sets]; joint 3's link lies inside the palm
const SEG = [["thumb", "opp"], ["thumb", "bend"], ["thumb", "tip"], ["index", "bend"], ["index", "bend"], ["index", "tip"],
  ["middle", "bend"], ["middle", "tip"], ["ring", "bend"], ["ring", "tip"], ["little", "bend"], ["little", "tip"]];
const SIDEWAYS = { thumb: "opp", index: "sway" };          // what a sideways drag of the middle part sets
const DECIDE_PX = 8;                                        // pixels of drag that decide along / sideways
const COLOR = { body: 0xc5cad3, hover: 0xfbbf24, ghost: 0x60a5fa, ghostEdited: 0x2563eb,
  touch: 0x22c55e, press: 0xf59e0b, through: 0xef4444 };
// a stroke's way, one click: off (no stroke), slide (dir), turn (about), apart, together; mm and repeat as buttons
const WAYS = [["off", "off"], ["dir", "slide"], ["about", "turn"], ["apart", "apart"], ["together", "together"]];
const MMS = [5, 10, 15, 20];                       // earlier runs: mostly 15 and 20
const REPEATS = [1, 2, 4, 6, 8, 10, 20, 40];        // earlier runs: mostly 1 to 10, once 40

let cfg, M, h3, now, want, undo = [];
const history = [];
let drag = null, hover = null;
const V = window.SKYDIVE_VERSION ? "?v=" + window.SKYDIVE_VERSION : "";   // the website: one version for every file
const LINKED = window.SKYDIVE_API !== undefined;   // on the website
let link = null;                                   // link.js, on the website
let live = null;                                   // the hand's measured joints and fingertip taxels (link.js)
let turn = !LINKED;                                // on the website: Execute only while the controller waits
let note = null;                                   // link.js: a line instead of "This step changes ..."
let PROMPT = "", setup = "", side = null;
let camInfo = null, worldUp = null, mirrored = false;  // from this run's setup (link.js): the camera, gravity, a left hand

// ------------------------------------------------------------------ model --
function value(f, field) {                         // bend / tip as 0..1 (a coupled tip: where the bend puts it)
  if (field === "bend") return want[f].bend;
  if (want[f].tip !== null) return want[f].tip;
  const keys = M.baseKeys(f, f === "thumb" ? want.thumb.opp : null), j = M.tipJoint(f);
  const a = C.interp(keys, want[f].bend).slice(-1)[0], lo = C.interp(keys, 0).slice(-1)[0], hi = cfg.joints[j].max;
  return C.clamp01((a - lo) / (hi - lo));
}
const choices = (field) => (field === "opp" ? M.slots : M.sways);
const locked = (f) => C.bendLocked(now[f], want[f]);
const edited = (f) => Object.keys(C.fingerChange(f, now[f], want[f])).length > 0;
function pushUndo() { undo.push(C.copy(want)); if (undo.length > 100) undo.shift(); if (note && note.bad) note = null; }

// ------------------------------------------------------------------ 3D --
const rigs = {};                                   // "hand" | "ghost" -> {seg: id -> [meshes]}
function prepareRigs() {
  for (const [name, rig] of [["hand", h3.hand], ["ghost", h3.ghost]]) {
    const seg = {};
    rig.joints.forEach((j, id) => {
      seg[id] = [];
      for (const m of j.group.children) {
        if (!m.isMesh || m.geometry.type !== "CapsuleGeometry") continue;   // the link drawn on this joint
        m.material = m.material.clone();                                    // so one part can be coloured
        m.userData.seg = id;
        seg[id].push(m);
      }
    });
    rigs[name] = { seg };
  }
  h3.tip = document.createElement("div");          // view_hand's joint tooltips (joint status) are not used here
  h3.opts.arrows = false;
}

function tipWorld(rig, f) {
  const t = cfg.geometry.tips[f].joint, link = cfg.geometry.links.find((l) => l.joint === t && l.tip);
  return rig.joints[t].group.localToWorld(new THREE.Vector3(...link.to));
}
function linkPoint(rig, id, s) {                   // a point s of the way along the link on joint id
  const link = cfg.geometry.links.find((l) => l.joint === id);
  return rig.joints[id].group.localToWorld(new THREE.Vector3(...link.to).multiplyScalar(s));
}
function toScreen(v) {                             // world -> pixels in the viewport element
  const r = h3.renderer.domElement, p = v.clone().project(h3.camera);
  return { x: (p.x + 1) / 2 * r.clientWidth, y: (1 - p.y) / 2 * r.clientHeight };
}
// where finger f's blue fingertip would be on the screen with `patch` applied to the next step (the ghost is put back)
function tipAt(f, patch) {
  const s = C.copy(want);
  Object.assign(s[f], patch);
  h3.ghost.setPose(M.pose(s)); h3.ghost.root.updateMatrixWorld(true);
  const p = toScreen(tipWorld(h3.ghost, f));
  h3.ghost.setPose(M.pose(want)); h3.ghost.root.updateMatrixWorld(true);
  return p;
}
function gradient(f, field, v) {                   // screen pixels the fingertip moves per unit of bend / tip, at v
  const e = 0.03, a = Math.max(0, v - e), b = Math.min(1, v + e);
  const pa = tipAt(f, { [field]: a }), pb = tipAt(f, { [field]: b });
  return { x: (pb.x - pa.x) / (b - a), y: (pb.y - pa.y) / (b - a) };
}
function sideways(f) {                             // screen direction of the sideways setting, across its whole range
  const cs = choices(SIDEWAYS[f]), a = tipAt(f, { [SIDEWAYS[f]]: cs[0] }), b = tipAt(f, { [SIDEWAYS[f]]: cs[cs.length - 1] });
  return { x: b.x - a.x, y: b.y - a.y };
}

function render() {
  const zero = { fz: new Array(N_POINTS).fill(0), calc: [0, 0, 0] };
  // grey: the hand as measured (on the website), else what the controller holds
  const q = live && live.q.every((a) => typeof a === "number") ? live.q : M.pose(now);
  const tips = FINGERS.map((f) => (live && live.tips[f] && Array.isArray(live.tips[f].fz) ? live.tips[f] : zero));
  h3.update({ q, target: M.pose(want), tips, torque: new Array(12).fill(0) }, {}, 20);
  h3.hand.root.updateMatrixWorld(true);
  h3.ghost.root.updateMatrixWorld(true);
  const hot = new Set();
  if (drag) hot.add(drag.id);
  else if (hover) SEG.forEach(([g, w], id) => { if (g === hover.f && w === hover.field) hot.add(id); });
  for (const [id, ms] of Object.entries(rigs.hand.seg)) for (const m of ms) m.material.color.setHex(hot.has(+id) ? COLOR.hover : COLOR.body);
  for (const [id, ms] of Object.entries(rigs.ghost.seg)) {
    const [f, field] = SEG[id], e = edited(f), force = want[f].force;
    const tipColor = field === "tip" && force !== "none" ? COLOR[force] : null;
    for (const m of ms) {
      m.material.color.setHex(tipColor ?? (e ? COLOR.ghostEdited : COLOR.ghost));
      m.material.opacity = tipColor ? 0.75 : e ? 0.42 : 0.18;
    }
  }
  renderControls();
  renderStep();
}

function labelText(f) {
  const w = want[f], parts = [f];
  if (w.mode === "pose" && locked(f)) parts.push("→ closes until it touches");
  else parts.push(w.bend.toFixed(2));
  if (w.tip !== null) parts.push(`tip ${w.tip.toFixed(2)}`);
  if (f === "thumb") parts.push(`opp ${M.oppText(w.opp)}`);
  if (f === "index" && w.sway !== "center") parts.push(w.sway);
  if (w.mode === "stroke") parts.push("stroke");
  if (w.force !== "none") parts.push(C.contactWord(w));
  return parts.join(" · ").replace(`${f} · `, `${f} `);
}
function placeLabels() {                           // every frame: labels follow the blue fingertips of the fingers
  if (h3 && want) {                                // that change, and of the one under the mouse; none overlap
    h3.ghost.root.updateMatrixWorld(true);
    const act = drag || hover, shown = [];
    for (const f of FINGERS) {
      const d = $("lbl-" + f), on = edited(f) || (act && act.f === f);
      d.classList.toggle("hidden", !on);
      if (!on) continue;
      const p = toScreen(tipWorld(h3.ghost, f));
      d.textContent = labelText(f);
      d.classList.toggle("edited", edited(f));
      shown.push({ d, x: p.x, y: p.y, w: d.offsetWidth, h: d.offsetHeight });
    }
    const H = h3.renderer.domElement.clientHeight, W = h3.renderer.domElement.clientWidth;
    for (const a of shown) {                       // inside the picture, below the view buttons
      a.y = Math.min(Math.max(a.y, 40 + a.h * 1.35), H - 4);
      a.x = Math.min(Math.max(a.x, a.w / 2 + 4), W - a.w / 2 - 4);
    }
    shown.sort((a, b) => a.y - b.y);
    for (let i = 0; i < shown.length; i++) {
      for (let j = 0; j < i; j++) {
        const a = shown[j], b = shown[i];
        if (Math.abs(a.x - b.x) < (a.w + b.w) / 2 + 4 && Math.abs(a.y - b.y) < a.h + 2) b.y = a.y + a.h + 2;
      }
      shown[i].d.style.left = shown[i].x + "px";
      shown[i].d.style.top = shown[i].y + "px";
    }
  }
  placeAxisLabels();
  requestAnimationFrame(placeLabels);
}

// The view: the hand's whole reach in the picture, tight, from a preset's direction or the camera's. The points are the
// model at every corner of its range (open and curled, each thumb slot, the index centred and spread; the mount below
// left out), so the framing neither crops a curled hand nor moves from step to step.
const PRESETS = { oblique: [190, 70, 330], palm: [0, 0, 420], back: [0, 0, -420], side: [420, 0, 30] };  // hand3d VIEWS - TARGET
let pts = null, center = null, view = "oblique";
function envelope() {
  pts = [];
  for (const slot of M.slots) for (const bend of [0, 1]) for (const sway of M.sways) {
    const s = C.openState();
    for (const f of FINGERS) s[f].bend = bend;
    s.thumb.opp = slot;
    s.index.sway = sway;
    h3.hand.setPose(M.pose(s));
    h3.hand.root.updateMatrixWorld(true);
    h3.hand.root.traverse((m) => {
      if (!m.isMesh || m.geometry.type === "CylinderGeometry") return;
      const a = m.geometry.attributes.position;
      for (let i = 0; i < a.count; i += 5) pts.push(new THREE.Vector3().fromBufferAttribute(a, i).applyMatrix4(m.matrixWorld));
    });
  }
  center = new THREE.Box3().setFromPoints(pts).getCenter(new THREE.Vector3());
  h3.hand.setPose(M.pose(now));
}
const V3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
function viewDirs(name) {                          // -> {back (target to eye), up}, unit vectors
  if (name === "camera" && camInfo) {
    const b = C.cameraBasis(camInfo, mirrored);
    if (b) return { back: V3(b.back), up: V3(b.up) };
  }
  const p = PRESETS[name] || PRESETS.oblique;
  return { back: new THREE.Vector3(mirrored ? -p[0] : p[0], p[1], p[2]).normalize(), up: new THREE.Vector3(0, 1, 0) };
}
function fit(name) {
  view = name || view;
  if (view === "camera" && !camInfo) view = "oblique";
  [...$("views").children].forEach((x) => x.classList.toggle("on", x.dataset.view === view));
  if (!pts) envelope();
  const cam = h3.camera, { back, up } = viewDirs(view);
  const right = up.clone().cross(back).normalize(), up2 = back.clone().cross(right);
  const tv = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) * 0.94, th = tv * cam.aspect;
  let d = 0;
  for (const p of pts) {
    const v = p.clone().sub(center), z = v.dot(back);
    d = Math.max(d, z + Math.abs(v.dot(right)) / th, z + Math.abs(v.dot(up2)) / tv);
  }
  h3.controls.target.copy(center);
  cam.up.copy(up2);
  cam.position.copy(center).addScaledVector(back, d);
  cam.lookAt(center);
  h3.controls.update();
}

// The hand's directions on the model: arrows from the wrist (distal, palmar, radial; proximal, dorsal and ulnar are
// the opposite ways) and, when the setup gives gravity, up. Drawn over the model, never picked.
const AXIS_COLORS = { distal: 0xf1f5f9, palmar: 0x22d3ee, radial: 0xf472b6, up: 0xfacc15 };
let axes = null;
function buildAxes() {
  if (axes) { h3.scene.remove(axes.group); axes.labels.forEach((l) => l.el.remove()); }
  const group = new THREE.Group(), labels = [], origin = new THREE.Vector3(0, 2, 0), L = 58;
  const items = ["distal", "palmar", "radial"].map((w) => ({ w, v: V3(C.displayVec(C.HAND_AXES[w], mirrored)), text: w }));
  if (worldUp) {
    const u = V3(C.displayVec(worldUp, mirrored)).normalize(), same = items.find((x) => x.v.dot(u) > 0.97);
    if (same) same.text += " = up";
    else items.push({ w: "up", v: u, text: "up" });
  }
  for (const it of items) {
    const a = new THREE.ArrowHelper(it.v.clone().normalize(), origin, L, AXIS_COLORS[it.w], 13, 7);
    a.traverse((m) => { if (m.material) { m.material.depthTest = false; m.material.transparent = true; m.material.opacity = 0.9; } m.renderOrder = 20; });
    group.add(a);
    const el = document.createElement("div");
    el.className = "axlabel";
    el.textContent = it.text;
    el.style.color = "#" + AXIS_COLORS[it.w].toString(16).padStart(6, "0");
    $("labels").appendChild(el);
    labels.push({ el, at: origin.clone().addScaledVector(it.v.clone().normalize(), L + 9) });
  }
  h3.scene.add(group);
  axes = { group, labels };
}
function placeAxisLabels() {
  if (!axes) return;
  const W = h3.renderer.domElement.clientWidth, H = h3.renderer.domElement.clientHeight;
  for (const { el, at } of axes.labels) {          // inside the picture, below the view buttons
    const p = toScreen(at), w = el.offsetWidth, h = el.offsetHeight;
    el.style.left = Math.min(Math.max(p.x, w / 2 + 4), W - w / 2 - 4) + "px";
    el.style.top = Math.min(Math.max(p.y, 40 + h / 2), H - h / 2 - 4) + "px";
  }
}

// a left hand: the right model mirrored side to side (hand3d.js HandRig's mirror), and the views with it
function setSide(hand) {
  const m = hand === "left";
  if (m === mirrored) return;
  mirrored = m;
  for (const rig of [h3.hand, h3.ghost]) rig.root.children[0].scale.x = m ? -1 : 1;   // the URDF group
  h3.mirror = m;
  pts = null;
  buildAxes();
  fit();
}

// --------------------------------------------------------------- pointer --
function pick(e) {
  const el = h3.renderer.domElement, r = el.getBoundingClientRect();
  const m = new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  const ray = new THREE.Raycaster();
  ray.setFromCamera(m, h3.camera);
  const hits = ray.intersectObjects([h3.ghost.root, h3.hand.root], true).filter((x) => x.object.userData.seg !== undefined);
  if (!hits.length) return null;
  const id = hits[0].object.userData.seg;
  return { id, f: SEG[id][0], field: SEG[id][1] };
}

function showHint(e, text) {
  const tip = $("hint"), r = h3.renderer.domElement.getBoundingClientRect();
  tip.textContent = text;
  tip.style.left = Math.max(4, Math.min(e.clientX - r.left + 14, r.width - tip.offsetWidth - 8)) + "px";
  tip.style.top = (e.clientY - r.top + 16) + "px";
  tip.classList.remove("hidden");
}
const LOCKED_TEXT = (f) => `${f} is set to ${want[f].force}: it closes from where it is until it touches (no bend needed)`;
function hintFor(hit) {
  const { f, field } = hit;
  if (field === "opp") return "thumb base: drag = opp (5 slots) · wheel = next slot";
  if (field === "tip") return `${f} fingertip: drag = tip (last joint only) · double-click = follow the bend · wheel = ±0.05`;
  const bend = locked(f) ? `bend locked (${want[f].force}: closes until it touches)` : "drag the way it curls = bend";
  if (SIDEWAYS[f]) return `${f}: ${bend} · drag sideways = ${SIDEWAYS[f]} (${choices(SIDEWAYS[f]).length} positions)`;
  return `${f}: ${bend} · wheel = ±0.05`;
}

function onDown(e) {
  if (e.button !== 0) return;
  const hit = pick(e);
  if (!hit) return;                                // empty space: the view turns (OrbitControls)
  e.stopPropagation();                             // (capture phase: OrbitControls never sees this press)
  e.preventDefault();
  // the middle part of thumb / index: along or sideways is decided by the first pixels of the drag
  const mode = hit.field === "bend" && SIDEWAYS[hit.f] ? "decide" : hit.field;
  if (mode === "bend" && locked(hit.f)) { showHint(e, LOCKED_TEXT(hit.f)); return; }
  pushUndo();
  drag = { id: hit.id, f: hit.f, mode, x: e.clientX, y: e.clientY, tx: 0, ty: 0, before: C.copy(want),
           tip0: tipAt(hit.f, {}) };
  if (mode === "bend" || mode === "tip") drag.raw = value(hit.f, mode);
  $("hint").classList.add("hidden");
  render();
}
function onMove(e) {
  if (!drag) { hoverAt(e); return; }
  let dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  drag.x = e.clientX; drag.y = e.clientY; drag.tx += dx; drag.ty += dy;
  const f = drag.f;
  if (drag.mode === "decide") {
    if (Math.hypot(drag.tx, drag.ty) < DECIDE_PX) return;
    const g = gradient(f, "bend", want[f].bend), s = sideways(f);
    const along = Math.abs(drag.tx * g.x + drag.ty * g.y) / (Math.hypot(g.x, g.y) || 1e-9);
    const side = Math.abs(drag.tx * s.x + drag.ty * s.y) / (Math.hypot(s.x, s.y) || 1e-9);
    drag.mode = side > along ? SIDEWAYS[f] : "bend";
    if (drag.mode === "bend") {
      if (locked(f)) { showHint(e, LOCKED_TEXT(f)); drag.mode = "none"; return; }
      drag.raw = value(f, "bend");
      dx = drag.tx; dy = drag.ty;                  // the pixels that decided count too
    }
  }
  if (drag.mode === "bend" || drag.mode === "tip") {
    const g = gradient(f, drag.mode, drag.raw), n2 = g.x * g.x + g.y * g.y;
    let dv = n2 < 400 ? -dy / 250 : (dx * g.x + dy * g.y) / n2;    // seen end-on: up / down
    dv = Math.max(-0.25, Math.min(0.25, dv));
    drag.raw = C.clamp01(drag.raw + dv);
    want[f][drag.mode] = C.r2(C.snap(drag.raw));
  } else if (drag.mode === "opp" || drag.mode === "sway") {
    // the slot whose fingertip is nearest to where the drag has taken the fingertip
    const goal = { x: drag.tip0.x + drag.tx, y: drag.tip0.y + drag.ty };
    let best = null, bd = Infinity;
    for (const c of choices(drag.mode)) {
      const p = tipAt(f, { [drag.mode]: c }), d = Math.hypot(p.x - goal.x, p.y - goal.y);
      if (d < bd) { bd = d; best = c; }
    }
    want[f][drag.mode] = best;
  }
  render();
}
function onUp() {
  if (!drag) return;
  if (JSON.stringify(drag.before) === JSON.stringify(want)) undo.pop();
  drag = null;
  render();
}
function hoverAt(e) {
  const el = h3.renderer.domElement, r = el.getBoundingClientRect();
  const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  const hit = inside ? pick(e) : null, key = hit ? hit.f + hit.field : null;
  if (key !== (hover ? hover.f + hover.field : null)) { hover = hit; render(); }
  if (!hit) { $("hint").classList.add("hidden"); return; }
  showHint(e, hintFor(hit));
}
function onWheel(e) {
  const hit = pick(e);
  if (!hit) return;                                // empty space: zoom
  e.stopPropagation();
  e.preventDefault();
  const f = hit.f, up = e.deltaY > 0;
  if (hit.field === "opp") {
    const cs = M.bySwing(), o = want.thumb.opp;
    let next;
    if (typeof o === "number") {                   // an angle between slots: the next slot that way
      const a = M.swingOf(o);
      next = up ? cs.find((s) => M.swingOf(s) > a + 1e-9) : cs.slice().reverse().find((s) => M.swingOf(s) < a - 1e-9);
    } else next = cs[Math.min(cs.length - 1, Math.max(0, cs.indexOf(o) + (up ? 1 : -1)))];
    if (next !== undefined && next !== o) { pushUndo(); want.thumb.opp = next; render(); }
    return;
  }
  if (hit.field === "bend" && locked(f)) { showHint(e, LOCKED_TEXT(f)); return; }
  pushUndo();
  want[f][hit.field] = C.r2(C.snap(value(f, hit.field) + (up ? C.STEP : -C.STEP)));
  render();
}
function onDouble(e) {
  const hit = pick(e);
  if (!hit || hit.field !== "tip" || want[hit.f].tip === null) return;
  e.stopPropagation();
  pushUndo();
  want[hit.f].tip = null;                          // the last joint follows the bend again
  render();
}

// -------------------------------------------------------------- controls --
function seg(el, items, onPick) {                  // a row of buttons; items [[value, text]]
  for (const [v, t] of items) {
    const b = document.createElement("button");
    b.textContent = t; b.dataset.v = v;
    b.onclick = () => onPick(v);
    el.appendChild(b);
  }
}
function mark(el, value, changed, disabled) {      // which button of a row is on / changed / disabled
  for (const b of el.children) {
    const on = String(b.dataset.v) === String(value);
    b.classList.toggle("on", on);
    b.classList.toggle("changed", on && changed);
    b.disabled = !!(disabled && disabled(b.dataset.v));
  }
}
const edit = (fn) => { pushUndo(); fn(); render(); };

function buildControls() {
  for (const f of FINGERS) {
    const tr = document.createElement("tr");
    tr.id = "row-" + f;
    tr.innerHTML = `<td class="fname">${f}</td><td><span class="seg" id="force-${f}"></span></td>
      <td><span class="seg" id="part-${f}"></span></td>`;
    $("fingerRows").appendChild(tr);
    seg($("force-" + f), C.FORCES.map((x) => [x, x]), (v) => edit(() => setForce(f, v)));
    seg($("part-" + f), C.PARTS.map((x) => [x, x]), (v) => edit(() => (want[f].part = v)));
    if (C.STROKE_FINGERS.includes(f)) buildStroke(f);
    const l = document.createElement("div");
    l.className = "flabel"; l.id = "lbl-" + f;
    $("labels").appendChild(l);
  }
  $("btnUndo").onclick = () => { if (undo.length) { want = undo.pop(); render(); } };
  $("btnClear").onclick = () => edit(() => (want = C.copy(now)));
  $("btnExec").onclick = execute;
  $("views").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    fit(b.dataset.view);
  });
  $("cam").onclick = () => $("cam").classList.toggle("big");
  $("promptCard").onclick = () => {                 // large: the biggest text (15 px down to 11 px) that fits the screen
    const card = $("promptCard"), box = $("promptText"), big = card.classList.toggle("big");
    box.style.fontSize = "";
    box.scrollTop = 0;
    if (!big) return;
    for (let px = 15; px >= 11; px -= 0.5) {
      box.style.fontSize = px + "px";
      if (box.scrollHeight <= box.clientHeight + 1) break;
    }
  };
  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if ($("promptCard").classList.contains("big")) $("promptCard").onclick();
    $("cam").classList.remove("big");
  });
}

function setForce(f, v) {
  want[f].force = v;
  delete want[f].autoForce;
  if (v === "press" && want[f].part === "back") want[f].part = "pad";
  if (locked(f)) want[f].bend = now[f].bend;       // it will close from where it is: a dragged bend would not be used
}
function setWay(f, v) {                           // off: no stroke; otherwise a stroke of that way
  const k = want[f].stroke;
  if (v === "off") {
    want[f].mode = "pose";
    const a = want[f].autoForce;                   // the contact the stroke set by itself goes back to what it was
    if (a && want[f].force === a.set) { want[f].force = a.force; want[f].part = a.part; }
    delete want[f].autoForce;
    if (locked(f)) want[f].bend = now[f].bend;
    return;
  }
  want[f].mode = "stroke";
  if (v !== k.how) {
    k.how = v;
    if (v === "apart" || v === "together") k.end = "stay";
    if (v === "about") k.words = k.words.slice(0, C.MAX_WORDS.about);
  }
  if (!["touch", "press"].includes(want[f].force)) {
    const before = { force: want[f].force, part: want[f].part };
    want[f].force = v === "apart" || v === "together" ? "touch" : "press";
    if (want[f].part === "back") want[f].part = "pad";
    want[f].autoForce = { ...before, set: want[f].force };
  }
}

function renderControls() {
  for (const f of FINGERS) {
    const w = want[f], n = now[f], stroke = w.mode === "stroke";
    mark($("force-" + f), w.force, w.force !== n.force,
      (v) => (stroke && !["touch", "press"].includes(v)) || (v === "press" && w.part === "back"));
    mark($("part-" + f), w.force === "none" ? "" : w.part, w.part !== n.part,
      (v) => w.force === "none" || (v === "back" && w.force === "press"));
    $("row-" + f).classList.toggle("edited", edited(f));
  }
  renderStroke();
}

function renderStroke() {
  for (const f of C.STROKE_FINGERS) {
    const w = want[f], k = w.stroke, on = w.mode === "stroke", box = $("stroke-" + f);
    const dirs = on && (k.how === "dir" || k.how === "about"), presses = on && C.takesNormal(k);
    box.classList.toggle("on", on);
    mark($(`way-${f}`), on ? k.how : "off", false);
    // a word row: chosen words on; a word that would be one too many, or opposite a chosen one, faded; a slide
    // direction and "press toward" of one word each cannot be the same line (nothing left along the surface)
    const words = (ids, active, list, max, other) => {
      for (const id of ids) {
        const el = $(id);
        mark(el, null, false, (v) => !active || (!list.includes(v) && (list.length >= max || list.includes(C.OPPOSITE[v])
          || (other.length === 1 && (other[0] === v || other[0] === C.OPPOSITE[v])))));
        for (const b of el.children) b.classList.toggle("on", active && list.includes(b.dataset.v));
      }
    };
    words([`words1-${f}`, `words2-${f}`], dirs, k.words, C.MAX_WORDS[k.how] || 2, k.how === "dir" ? k.normal : []);
    words([`nwords1-${f}`, `nwords2-${f}`], presses, k.normal, C.MAX_WORDS.normal, k.how === "dir" ? k.words : []);
    $(`dirlab-${f}`).textContent = on && k.how === "about" ? "axis" : "direction";
    mark($(`sense-${f}`), on && k.how === "about" ? k.sense : null, false, () => !(on && k.how === "about"));
    mark($(`mm-${f}`), on ? k.mm : null, false, () => !on);
    mark($(`rep-${f}`), on ? k.repeat : null, false, () => !on);
    mark($(`sforce-${f}`), on ? k.force : null, false, () => !on);
    mark($(`end-${f}`), on ? k.end : null, false, () => !on);
  }
}
function buildStroke(f) {
  const box = $("stroke-" + f), k = () => want[f].stroke;
  const row = (html) => { const d = document.createElement("div"); d.className = "crow"; d.innerHTML = html; box.appendChild(d); };
  row(`<span class="shead">${f} stroke</span><span class="seg" id="way-${f}"></span>`);
  row(`<span class="slab" id="dirlab-${f}">direction</span><span class="seg" id="words1-${f}"></span>`);
  row(`<span class="slab"></span><span class="seg" id="words2-${f}"></span>`);
  row(`<span class="slab">press toward</span><span class="seg" id="nwords1-${f}"></span>`);
  row(`<span class="slab"></span><span class="seg" id="nwords2-${f}"></span>`);
  row(`<span class="slab">turn</span><span class="seg" id="sense-${f}"></span>`);
  row(`<span class="slab">mm</span><span class="seg" id="mm-${f}"></span><span class="lab gap">force</span><span class="seg" id="sforce-${f}"></span>`);
  row(`<span class="slab">repeat</span><span class="seg" id="rep-${f}"></span>`);
  row(`<span class="slab">end</span><span class="seg" id="end-${f}"></span>`);
  seg($(`way-${f}`), WAYS, (v) => edit(() => setWay(f, v)));
  const word = (v) => edit(() => { const ws = k().words; k().words = ws.includes(v) ? ws.filter((x) => x !== v) : ws.concat([v]); });
  seg($(`words1-${f}`), C.DIR_WORDS.slice(0, 4).map((w) => [w, w]), word);
  seg($(`words2-${f}`), C.DIR_WORDS.slice(4).map((w) => [w, w]), word);
  const nword = (v) => edit(() => { const ws = k().normal; k().normal = ws.includes(v) ? ws.filter((x) => x !== v) : ws.concat([v]); });
  seg($(`nwords1-${f}`), C.DIR_WORDS.slice(0, 4).map((w) => [w, w]), nword);
  seg($(`nwords2-${f}`), C.DIR_WORDS.slice(4).map((w) => [w, w]), nword);
  seg($(`sense-${f}`), C.SENSES.map((s) => [s, s]), (v) => edit(() => (k().sense = v)));
  seg($(`mm-${f}`), MMS.map((x) => [x, x]), (v) => edit(() => (k().mm = +v)));
  seg($(`rep-${f}`), REPEATS.map((x) => [x, x]), (v) => edit(() => (k().repeat = +v)));
  seg($(`sforce-${f}`), [["normal", "normal"], ["firm", "firm"]], (v) => edit(() => (k().force = v)));
  seg($(`end-${f}`), [["return", "return to start"], ["stay", "stay at the end"]], (v) => edit(() => (k().end = v)));
}

// the step: speed normal and no hold (v1 offers neither)
function stage() { return C.stageOf(now, want, { name: `step ${history.length + 1}` }); }
function renderStep() {
  const st = stage(), bad = C.problems(want), fs = Object.keys(st.fingers);
  const t = $("stepText");
  t.classList.toggle("bad", bad.length > 0 || !!(note && note.bad));
  t.textContent = note ? note.text : bad.length ? "Not ready: " + bad.join("; ")
    : fs.length ? "This step changes: " + fs.join(", ") : "Nothing changed yet";
  t.title = t.textContent;
  $("btnExec").disabled = bad.length > 0 || !fs.length || !turn;
  if (LINKED) return;                              // link.js writes the controller's result
  $("resultText").textContent = history.length
    ? `Step ${history.length} sent. (Prototype: no hand, so no result. The controller's result is shown here.)`
    : "(no step executed yet)";
}

function execute() {
  const st = stage();
  if (C.problems(want).length || !Object.keys(st.fingers).length || !turn) return;
  if (link) { link.execute(st); return; }          // to the controller; the grey model follows the hand
  history.push(st);
  now = C.copy(want);
  for (const f of FINGERS) for (const s of [now, want]) { s[f].mode = "pose"; delete s[f].autoForce; }
  undo = [];
  render();
}

// ----------------------------------------------------------------- start --
async function start() {
  cfg = await (await fetch("config.json" + V)).json();
  M = C.makeMap(cfg.channels, cfg.joints);
  now = C.openState();
  want = C.copy(now);
  h3 = new Hand3D($("three"), cfg.geometry, new TactileLayout(cfg.layout), cfg.joints.map((j) => j.en), {});
  prepareRigs();
  buildControls();
  const el = $("three");
  el.addEventListener("pointerdown", onDown, true);
  el.addEventListener("wheel", onWheel, { capture: true, passive: false });
  el.addEventListener("dblclick", onDouble, true);
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  el.addEventListener("pointerleave", () => { if (!drag && hover) { hover = null; $("hint").classList.add("hidden"); render(); } });
  new ResizeObserver(() => requestAnimationFrame(() => fit())).observe(el);
  render();
  buildAxes();
  fit("oblique");
  placeLabels();
  fetch("prompt.txt" + V).then((r) => r.text()).then((t) => { PROMPT = t; showPrompt(); });
  // for tests/look.py: the state, where a finger part is drawn, where a fingertip would be with a change
  window.__proto = {
    state: () => ({ now, want, history, stage: stage() }),
    partAt: (f, field) => {
      const ids = SEG.map(([g, w], i) => (g === f && w === field ? i : -1)).filter((i) => i >= 0);
      const j = ids[ids.length - 1], r = h3.renderer.domElement.getBoundingClientRect();
      h3.ghost.root.updateMatrixWorld(true);
      const p = toScreen(linkPoint(h3.ghost, j, field === "opp" ? 0.7 : 0.5));
      return { x: r.left + p.x, y: r.top + p.y };
    },
    tipAt: (f, patch) => tipAt(f, patch || {}),
    grad: (f, field) => gradient(f, field, value(f, field)),     // screen pixels per unit of the value
    pick: (x, y) => pick({ clientX: x, clientY: y }),               // what a press at page point (x, y) would take
    view: () => ({ view, mirrored, camInfo, worldUp, up: h3.camera.up.toArray(),
      back: h3.camera.position.clone().sub(h3.controls.target).normalize().toArray(),
      axes: axes ? axes.labels.map((l) => l.el.textContent) : [] }),
  };
  if (LINKED) {
    // what link.js may do to the page: put in the hand the controller holds (blue starts from it), the measured hand
    // (grey), whether Execute is open and the line under the controls, and this run's setup in the prompt
    const app = {
      C, M,
      setNow(s) { now = C.copy(s); want = C.copy(s); undo = []; drag = null; render(); },
      setLive(x) { live = x; if (!drag) render(); },
      setTurn(on, text, bad) { turn = on; note = text ? { text, bad: !!bad } : null; render(); },
      setSetup(text, hand) {
        const fresh = (text || "") !== setup;
        setup = text || ""; side = hand || null; showPrompt();
        if (!fresh) return;
        camInfo = C.parseCamera(setup);
        worldUp = C.parseWorldUp(setup);
        $("viewCam").classList.toggle("hidden", !camInfo);
        setSide(side);
        buildAxes();
        fit(camInfo ? "camera" : view === "camera" ? "oblique" : view);   // a new setup starts in the camera's view
      },
    };
    window.__proto.app = app;
    link = (await import("./link.js" + V)).connect(app);
  }
}

// the system prompt under the page; on the website, with this run's setup (which hand, the mount, the camera, REACH)
// and the run's hand (the prompt is written for the right hand; the model on the page is always the right hand)
function showPrompt() {
  let t = setup ? PROMPT.replace(/^\[Setup:.*\]$/m, () => "SETUP OF THIS TASK\n" + setup) : PROMPT;
  if (side) t = t.replace("a robotic right hand", `a robotic ${side} hand`);
  $("promptText").textContent = t;
}
start();
