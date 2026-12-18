// skydive_v2: the hand on view_hand's 3D model (showhand/console/hand3d.js), to look at only. The view turns (drag,
// wheel, the view buttons); the fingers are not moved by the page, only by the reports in the messages. The framing,
// the Camera view, the hand's direction arrows and the left hand's mirror are skydive_v1's (prototype/pose.js).
import * as THREE from "three";
import { Hand3D } from "./hand3d.js?v=746ed59aa0";
import { TactileLayout, N_POINTS } from "./tactile.js?v=746ed59aa0";

const C = window.Channels;
const $ = (id) => document.getElementById(id);
const FINGERS = C.FINGERS;
const V3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const PRESETS = { oblique: [190, 70, 330], palm: [0, 0, 420], back: [0, 0, -420], side: [420, 0, 30] };
const AXIS_COLORS = { distal: 0xf1f5f9, palmar: 0x22d3ee, radial: 0xf472b6, up: 0xfacc15 };

let cfg, M, h3, state = null, pts = null, center = null, view = "oblique";
let camInfo = null, worldUp = null, mirrored = false, axes = null, setupText = null;

function toScreen(v) {
  const r = h3.renderer.domElement, p = v.clone().project(h3.camera);
  return { x: (p.x + 1) / 2 * r.clientWidth, y: (1 - p.y) / 2 * r.clientHeight };
}

function draw() {
  const zero = { fz: new Array(N_POINTS).fill(0), calc: [0, 0, 0] };
  const q = M.pose(state || C.openState());
  h3.update({ q, target: q, tips: FINGERS.map(() => zero), torque: new Array(12).fill(0) }, {}, 20);
}

// the whole reach of the model (open and curled, each thumb slot, the index centred and spread): the framing does not
// move from call to call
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
  draw();
}
function viewDirs(name) {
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

// arrows from the wrist: distal, palmar, radial (proximal, dorsal, ulnar the opposite ways) and, with gravity, up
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
  if (axes) {
    const W = h3.renderer.domElement.clientWidth, H = h3.renderer.domElement.clientHeight;
    for (const { el, at } of axes.labels) {
      const p = toScreen(at), w = el.offsetWidth, h = el.offsetHeight;
      el.style.left = Math.min(Math.max(p.x, w / 2 + 4), W - w / 2 - 4) + "px";
      el.style.top = Math.min(Math.max(p.y, 40 + h / 2), H - h / 2 - 24) + "px";
    }
  }
  requestAnimationFrame(placeAxisLabels);
}
function setSide(left) {
  if (left === mirrored) return;
  mirrored = left;
  for (const rig of [h3.hand, h3.ghost]) rig.root.children[0].scale.x = left ? -1 : 1;   // the URDF group
  h3.mirror = left;
  pts = null;
}

// the measured hand of the reports, in order (the takeover's THE HAND NOW, then each RESULT): a finger's measured bend
// and tip; a finger a RESULT does not list keeps its last state, or takes the bend its one-line summary gives
function measured(reports) {
  let s = null;
  for (const { report } of reports) {
    const r = C.copy(report);
    for (const x of Object.values(r.fingers || {})) {
      if (!x || typeof x !== "object") continue;
      if (typeof x.bend === "number") x.asked = x.bend;
      if (x.tip && typeof x.tip === "object" && typeof x.tip.measured === "number") x.tip.asked = x.tip.measured;
    }
    s = C.fromReport(s, r, M.slots, M.sways);
    const idle = r["not listed, free, nothing happened (bend)"];
    if (typeof idle === "string")
      for (const m of idle.matchAll(/\b(thumb|index|middle|ring|little) (-?[0-9.]+)/g)) s[m[1]].bend = C.clamp01(+m[2]);
  }
  return s;
}

export async function start(url) {
  cfg = await (await fetch(url)).json();
  M = C.makeMap(cfg.channels, cfg.joints);
  h3 = new Hand3D($("three"), cfg.geometry, new TactileLayout(cfg.layout), cfg.joints.map((j) => j.en), {});
  h3.tip = document.createElement("div");          // no joint tooltips
  h3.opts.arrows = false;
  draw();
  buildAxes();
  fit("oblique");
  placeAxisLabels();
  $("views").addEventListener("click", (e) => { if (e.target.dataset.view) fit(e.target.dataset.view); });
  new ResizeObserver(() => requestAnimationFrame(() => fit())).observe($("three"));
  window.__view3d = { state: () => state, view: () => ({ view, mirrored, camInfo, worldUp }) };
}

// a call's system prompt (its setup: the camera, gravity, which hand) and the hand reports up to it
export function show(system, reports) {
  if (!h3) return;
  if (system !== setupText) {
    setupText = system;
    camInfo = C.parseCamera(system || "");
    worldUp = C.parseWorldUp(system || "");
    const side = /robotic left hand/.test(system || "");
    $("viewCam").classList.toggle("hidden", !camInfo);
    setSide(side);
    buildAxes();
    fit(camInfo ? "camera" : view === "camera" ? "oblique" : view);
  }
  state = reports && reports.length ? measured(reports) : null;
  draw();
}
