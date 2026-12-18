// 3D model of the XHAND1 (right hand): joint frames from the official URDF
// (config/hand_geometry.json), links drawn as simple capsules for speed.
// Display frame (mm): origin at the wrist, +y to the fingertips, +z out of the
// palm, +x towards the thumb. Joint angles in rad, as reported by the hand.
import * as THREE from "three";
import { OrbitControls } from "./three/OrbitControls.js";
import { RoundedBoxGeometry } from "./three/RoundedBoxGeometry.js";
import { rgbFor, EMPTY_RGB, N_POINTS } from "./tactile.js";

const DEG = Math.PI / 180;
const STATUS_COLOR = { ok: 0x2dd4bf, off: 0x6b7280, stall: 0xef4444, out: 0xf59e0b };
const VIEWS = {
  oblique: [190, 170, 330], palm: [0, 100, 420], back: [0, 100, -420], side: [420, 100, 30],
};
const TARGET = new THREE.Vector3(0, 100, 0);

// ---------------------------------------------------------- tip sensor --
// Maps (along u, around a) of the 12 x 10 tactile grid onto the fingertip:
// rows near the base sit on the cylinder, the last rows curve over the dome.
// The 270-degree wrap is centred on the pad (+z); around = 0 lies towards +x.
function tipSurface(geo, r, Ld, nL, nA) {
  const ts = geo.tip_sensor || { cylinder_mm: 16, dome_deg: 75, wrap_deg: 270 };
  const domeRows = 4, cylRows = nL - domeRows;
  const yEq = Ld - r, rr = r * 1.035;
  return (u, a) => {
    const alpha = ((nA - 1) / 2 - a) * (ts.wrap_deg / nA) * DEG;
    const uc = u + 0.5;                                   // 0 .. nL
    let y, beta;
    if (uc <= cylRows) { y = yEq - ts.cylinder_mm * (cylRows - uc) / cylRows; beta = 0; }
    else { beta = (uc - cylRows) / domeRows * ts.dome_deg * DEG; y = yEq; }
    const n = new THREE.Vector3(Math.cos(beta) * Math.sin(alpha), Math.sin(beta), Math.cos(beta) * Math.cos(alpha));
    const p = new THREE.Vector3(rr * n.x, y + rr * Math.sin(beta), rr * n.z);
    return { p, n };
  };
}

function makePatch(surface, positions) {
  const pos = new Float32Array(N_POINTS * 6 * 3), col = new Float32Array(N_POINTS * 6 * 3);
  positions.forEach(([u, a], k) => {
    const c = [[u - 0.47, a - 0.47], [u + 0.47, a - 0.47], [u + 0.47, a + 0.47], [u - 0.47, a + 0.47]]
      .map(([uu, aa]) => surface(uu, aa).p);
    [c[0], c[1], c[2], c[0], c[2], c[3]].forEach((v, i) => pos.set([v.x, v.y, v.z], (k * 6 + i) * 3));
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  const m = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  return new THREE.Mesh(g, m);
}

// ---------------------------------------------------------------- hand --
const V = (a) => new THREE.Vector3(...a);

// capsule from a to b; with tip = true the rounded end stops exactly at b
function capsuleBetween(a, b, r, mat, tip) {
  const dir = b.clone().sub(a), len = dir.length();
  dir.normalize();
  const body = Math.max(0.1, len - (tip ? r : 0));
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, body, 4, 14), mat);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  m.position.copy(a).addScaledVector(dir, body / 2);
  return m;
}

class HandRig {
  // Kinematic chain from config/hand_geometry.json (joint frames from the XHAND1 URDF).
  // opts: {ghost: bool, layout}
  constructor(geo, mats, opts) {
    this.root = new THREE.Group();                 // display frame: fingers +y, palm side +z, thumb +x
    const urdf = new THREE.Group();
    urdf.rotation.x = Math.PI / 2;                 // URDF frame: fingers -z, pad side +y
    // a left hand (opts.mirror): the left URDF is the right one mirrored across the hand's side-to-side axis (same
    // joint limits): x in this URDF frame (thumb and index +x, little finger -x; it is y in the sim's URDF), so the
    // right model mirrored in x is the left hand (three.js flips the faces of a mirrored mesh itself)
    if (opts.mirror) urdf.scale.set(-1, 1, 1);
    this.root.add(urdf);
    this.joints = new Array(12);                   // joint id -> {group, axis, sign}
    this.markers = [];                             // {id, mesh}
    this.tips = {};                                // finger -> {group, patch, surface, arrow}

    const palm = new THREE.Mesh(new RoundedBoxGeometry(...geo.palm.size, 3, geo.palm.radius), mats.body);
    palm.position.set(...geo.palm.center);
    urdf.add(palm);
    if (!opts.ghost) {
      const mount = new THREE.Mesh(new THREE.CylinderGeometry(30, 32, 34, 32), mats.mount);
      mount.position.set(0, -17, 0);
      this.root.add(mount);
    }
    const frames = {};
    for (const j of geo.joints) {                  // parents are listed before children
      const origin = new THREE.Group();
      origin.position.set(...j.xyz);
      origin.rotation.set(j.rpy[0], j.rpy[1], j.rpy[2], "ZYX");     // URDF rpy = Rz(yaw) Ry(pitch) Rx(roll)
      (j.parent === null ? urdf : frames[j.parent]).add(origin);
      const moving = new THREE.Group();
      origin.add(moving);
      frames[j.id] = moving;
      this.joints[j.id] = { group: moving, axis: V(j.axis).normalize(), sign: j.sign ?? 1 };
      this.marker(j.id, moving, opts);
    }
    for (const l of geo.links) frames[l.joint].add(capsuleBetween(new THREE.Vector3(), V(l.to), l.radius, mats.body, l.tip));
    if (!opts.ghost) for (const [f, t] of Object.entries(geo.tips)) this.addTip(f, frames[t.joint], t, geo, opts);
  }

  marker(id, group, opts) {
    if (opts.ghost) return;
    const m = new THREE.Mesh(new THREE.SphereGeometry(3, 12, 8),
      new THREE.MeshBasicMaterial({ color: STATUS_COLOR.ok, depthTest: false, transparent: true, opacity: 0.5 }));
    m.renderOrder = 10;
    m.userData.jointId = id;
    group.add(m);
    this.markers.push({ id, mesh: m });
  }

  addTip(f, group, t, geo, opts) {
    // patch frame: +y along the finger to the tip, +z out of the pad, +x = around-index 0
    const { nL, nA } = opts.layout.shape();
    const y = V(t.along).normalize(), z = V(t.pad).normalize(), x = new THREE.Vector3().crossVectors(y, z);
    const holder = new THREE.Group();
    holder.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    group.add(holder);
    const surface = tipSurface(geo, t.radius, t.length, nL, nA);
    const patch = makePatch(surface, opts.layout.positions(f));
    holder.add(patch);
    const arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, -1), new THREE.Vector3(), 30, 0xfbbf24, 9, 6);
    arrow.visible = false;
    arrow.line.material.depthTest = false; arrow.cone.material.depthTest = false;
    arrow.renderOrder = 11;
    holder.add(arrow);
    this.tips[f] = { group: holder, patch, surface, arrow };
  }

  setPose(q) {
    this.joints.forEach((j, id) => { if (j) j.group.quaternion.setFromAxisAngle(j.axis, j.sign * q[id]); });
  }
}

// --------------------------------------------------------------- scene --
export class Hand3D {
  constructor(container, geo, layout, jointNames, opts = {}) {
    this.container = container;
    this.geo = geo;
    this.layout = layout;
    this.jointNames = jointNames;
    this.mirror = !!opts.mirror;                   // a left hand: the right hand's model and views, mirrored
    this.opts = { ghost: true, arrows: true, labels: false };

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    container.prepend(renderer.domElement);
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, 1, 1, 5000);
    this.controls = new OrbitControls(this.camera, renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.target.copy(TARGET);
    this.setView("oblique");

    this.scene.add(new THREE.HemisphereLight(0xe6eeff, 0x1a1f28, 1.1));
    const key = new THREE.DirectionalLight(0xffffff, 1.7); key.position.set(250, 380, 420); this.scene.add(key);
    const fill = new THREE.DirectionalLight(0x7aa2ff, 0.55); fill.position.set(-350, -60, -260); this.scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffffff, 0.5); rim.position.set(-200, 300, 200); this.scene.add(rim);

    const mats = {
      body: new THREE.MeshStandardMaterial({ color: 0xc5cad3, metalness: 0.35, roughness: 0.42 }),
      mount: new THREE.MeshStandardMaterial({ color: 0x3a414c, metalness: 0.5, roughness: 0.5 }),
    };
    const ghostMats = {
      body: new THREE.MeshBasicMaterial({ color: 0x60a5fa, transparent: true, opacity: 0.16, depthWrite: false }),
    };
    this.hand = new HandRig(geo, mats, { ghost: false, layout, mirror: this.mirror });
    this.ghost = new HandRig(geo, ghostMats, { ghost: true, layout, mirror: this.mirror });
    this.scene.add(this.hand.root, this.ghost.root);

    const grid = new THREE.GridHelper(400, 16, 0x2a3442, 0x1c242f);
    grid.position.y = -34;
    this.scene.add(grid);

    this.labels = this.hand.markers.map(({ id }) => {
      const d = document.createElement("div");
      d.className = "tooltip jlabel hidden";
      d.style.padding = "1px 5px";
      d.textContent = id;
      container.appendChild(d);
      return d;
    });
    this.tip = container.querySelector("#tip3d");
    this.ray = new THREE.Raycaster();
    renderer.domElement.addEventListener("mousemove", (e) => this.hover(e));
    renderer.domElement.addEventListener("mouseleave", () => this.tip.classList.add("hidden"));

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    const loop = () => { this.controls.update(); this.renderer.render(this.scene, this.camera); this.updateLabels(); requestAnimationFrame(loop); };
    loop();
  }

  resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setView(name) {
    const v = VIEWS[name] || VIEWS.oblique;
    this.camera.position.set(this.mirror ? -v[0] : v[0], v[1], v[2]);   // (the views are the right hand's)
    this.camera.up.set(0, 1, 0);
    this.controls.target.copy(TARGET);
    this.controls.update();
  }

  update(frame, status, scale) {
    this.last = frame;
    this.status = status;
    this.hand.setPose(frame.q);
    this.ghost.root.visible = this.opts.ghost;
    if (this.opts.ghost) this.ghost.setPose(frame.target);
    for (const { id, mesh } of this.hand.markers) {       // normal joints stay quiet, problems stand out
      const st = status[id] || "ok", loud = st === "stall" || st === "out";
      mesh.material.color.setHex(STATUS_COLOR[st] || STATUS_COLOR.ok);
      mesh.material.opacity = loud ? 1 : st === "off" ? 0.8 : 0.45;
      mesh.scale.setScalar(loud ? 1.7 : st === "off" ? 1.2 : 0.8);
    }
    const fingers = ["thumb", "index", "middle", "ring", "little"];
    frame.tips.forEach((tp, i) => {
      const t = this.hand.tips[fingers[i]];
      if (!t) return;
      const col = t.patch.geometry.attributes.color;
      for (let k = 0; k < N_POINTS; k++) {
        const v = tp.fz[k];
        const c = v > 0 ? rgbFor(v / scale) : EMPTY_RGB;
        for (let j = 0; j < 6; j++) col.setXYZ(k * 6 + j, c[0] / 255, c[1] / 255, c[2] / 255);
      }
      col.needsUpdate = true;
      const cen = this.opts.arrows ? this.layout.centroid(fingers[i], tp.fz) : null;
      if (cen && tp.calc[2] > 15) {
        const { p, n } = t.surface(cen.along, cen.around);
        const len = Math.min(70, 12 + tp.calc[2] / 15);
        t.arrow.position.copy(p.clone().addScaledVector(n, len + 2));
        t.arrow.setDirection(n.clone().negate());
        t.arrow.setLength(len, 9, 6);
        t.arrow.visible = true;
      } else t.arrow.visible = false;
    });
  }

  updateLabels() {
    const show = this.opts.labels;
    const w = this.container.clientWidth, h = this.container.clientHeight, v = new THREE.Vector3();
    this.hand.markers.forEach(({ id, mesh }, i) => {
      const d = this.labels[i];
      if (!show) { d.classList.add("hidden"); return; }
      mesh.getWorldPosition(v).project(this.camera);
      d.classList.remove("hidden");
      d.style.left = ((v.x + 1) / 2 * w + 8) + "px";
      d.style.top = ((1 - v.y) / 2 * h - 10) + "px";
    });
  }

  hover(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const m = new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(m, this.camera);
    const hit = this.ray.intersectObjects(this.hand.markers.map((x) => x.mesh))[0];
    if (!hit || !this.last) { this.tip.classList.add("hidden"); return; }
    const id = hit.object.userData.jointId, q = this.last.q[id], tg = this.last.target[id];
    const st = { ok: "正常", off: "已停用", stall: "被卡住", out: "超出手册范围" }[this.status[id]] || "";
    this.tip.textContent = `关节 ${id} ${this.jointNames[id]} · ${(q / DEG).toFixed(1)}°（目标 ${(tg / DEG).toFixed(1)}°） · 力矩 ${this.last.torque[id]} · ${st}`;
    this.tip.classList.remove("hidden");
    this.tip.style.left = Math.min(e.clientX - r.left + 14, r.width - this.tip.offsetWidth - 8) + "px";
    this.tip.style.top = (e.clientY - r.top + 14) + "px";
  }
}
