// skydive_v1 prototype: lrd's channels (bend / tip / opp / sway per finger) -> the 12 XHAND1 joint angles, the same
// forward mapping as the controller's channels.py (lrd_v5_12_16b, the same as lrd_v5's: ChannelMap.finger_targets,
// tip_angle, interp), so the blue target hand on the page is what the controller would command; and the step (a stage
// of its protocol) the page would send, only what changed.
// UMD: the page loads it as a script, node (tests/test_prototype.py) requires it.
(function (root) {
  "use strict";
  const C = {};
  C.FINGERS = ["thumb", "index", "middle", "ring", "little"];
  C.LONG = ["index", "middle", "ring", "little"];
  C.STEP = 0.05;                                   // drags and wheel snap to this

  C.clamp01 = (x) => Math.min(1, Math.max(0, x));
  C.snap = (x) => Math.round(C.clamp01(x) / C.STEP) * C.STEP;
  C.r2 = (x) => Math.round(x * 100) / 100;

  // channels.py interp: joint angles at bend b along keys [[b, ja, jb], ...]; past 1 the last segment is extended
  C.interp = (keys, b) => {
    b = Math.max(Number(b), 0);
    if (b > 1) {
      const k0 = keys[keys.length - 2], k1 = keys[keys.length - 1];
      return k1.slice(1).map((c, i) => c + (c - k0[i + 1]) / (k1[0] - k0[0]) * (b - 1));
    }
    for (let i = 0; i + 1 < keys.length; i++) {
      const k0 = keys[i], k1 = keys[i + 1];
      if (b <= k1[0]) {
        const s = k1[0] === k0[0] ? 0 : (b - k0[0]) / (k1[0] - k0[0]);
        return k0.slice(1).map((a, j) => a + (k1[j + 1] - a) * s);
      }
    }
    return keys[keys.length - 1].slice(1);
  };

  // cfg: lrd_v5_12_16b/channels.json; joints: [{id, min, max}] (the joint table the runner uses)
  C.makeMap = (cfg, joints) => {
    const M = {cfg, joints};
    const lo = (j) => joints[j].min, hi = (j) => joints[j].max;
    M.clamp = (j, a) => Math.min(Math.max(a, lo(j)), hi(j));
    M.flexJoints = (f) => (f === "thumb" ? cfg.thumb.joints : cfg.fingers[f].joints).slice();
    M.tipJoint = (f) => M.flexJoints(f)[1];
    M.slots = Object.keys(cfg.thumb.slots);                         // side index middle ring little
    M.sways = Object.keys(cfg.index_sway.values);                   // center spread
    // opp is a slot name or a swing angle in rad (channels.py swing_of: the angle clamped to the joint's range); on
    // the real hand the controller often holds an angle ("0.45 rad, between side and index")
    M.swingOf = (opp) => (typeof opp === "number" ? M.clamp(cfg.thumb.swing_joint, opp) : cfg.thumb.slots[opp].swing);
    M.bySwing = () => M.slots.slice().sort((a, b) => cfg.thumb.slots[a].swing - cfg.thumb.slots[b].swing);
    // channels.py _keys: a slot's curve; at an angle between two slots, the two curves blended by swing (outside the
    // slots: the nearest slot's curve)
    M.baseKeys = (f, slot) => {
      if (f !== "thumb") return cfg.fingers[f].keys;
      if (typeof slot !== "number") return cfg.thumb.slots[slot].keys;
      const sw = Math.round(M.swingOf(slot) * 1e4) / 1e4, order = M.bySwing().map((s) => cfg.thumb.slots[s]);
      if (sw <= order[0].swing) return order[0].keys;
      if (sw >= order[order.length - 1].swing) return order[order.length - 1].keys;
      let i = 0;
      while (sw > order[i + 1].swing) i++;
      const a = order[i], b = order[i + 1], w = (sw - a.swing) / (b.swing - a.swing);
      const bends = [...new Set(a.keys.map((k) => k[0]).concat(b.keys.map((k) => k[0])))].sort((x, y) => x - y);
      return bends.map((x) => {
        const pa = C.interp(a.keys, x), pb = C.interp(b.keys, x);
        return [x].concat(pa.map((p, j) => p + (pb[j] - p) * w));
      });
    };
    M.oppText = (opp) => (typeof opp === "number" ? `${opp.toFixed(2)} rad` : opp);
    M.tipAngle = (f, tip, slot) => {                                 // channels.py tip_angle
      const j = M.tipJoint(f), base = C.interp(M.baseKeys(f, slot), 0);
      const l = base[base.length - 1];
      return M.clamp(j, l + (hi(j) - l) * C.clamp01(tip));
    };
    M.keys = (f, slot, tip) => {                                    // channels.py keys
      const base = M.baseKeys(f, slot);
      if (tip === null || tip === undefined) return base;
      const a = M.tipAngle(f, tip, slot);
      return base.map((k) => k.slice(0, -1).concat([a]));
    };
    // channels.py finger_targets: {joint: rad} of one finger at channel values c = {bend, tip, opp, sway}
    M.fingerTargets = (f, c) => {
      const out = {};
      const js = M.flexJoints(f), a = C.interp(M.keys(f, f === "thumb" ? c.opp : null, c.tip), c.bend);
      js.forEach((j, i) => (out[j] = a[i]));
      if (f === "thumb") out[cfg.thumb.swing_joint] = M.swingOf(c.opp);
      if (f === "index") out[cfg.index_sway.joint] = cfg.index_sway.values[c.sway];
      return out;
    };
    // the whole hand: 12 joint angles (clamped to the joint table for drawing)
    M.pose = (state) => {
      const q = new Array(12).fill(0);
      for (const f of C.FINGERS) for (const [j, a] of Object.entries(M.fingerTargets(f, state[f]))) q[+j] = M.clamp(+j, a);
      return q;
    };
    return M;
  };

  // ----------------------------------------------------------------- the step --
  C.FORCES = ["none", "touch", "press", "through"];          // protocol CONTACTS (lrd_v5_12_16b, as lrd_v5)
  C.PARTS = ["pad", "tip", "side", "back"];                   // PARTS; press@back is not allowed
  C.DIR_WORDS = ["distal", "proximal", "palmar", "dorsal", "radial", "ulnar", "up", "down"];
  C.OPPOSITE = {distal: "proximal", proximal: "distal", palmar: "dorsal", dorsal: "palmar", radial: "ulnar",
    ulnar: "radial", up: "down", down: "up"};
  C.SENSES = ["clockwise", "counterclockwise"];
  C.STROKE_FINGERS = ["thumb", "index"];                      // v1 offers stroke to these two only
  C.SPEEDS = ["slow", "normal", "fast"];
  C.HOLDS = [0, 1, 2, 5];
  // normal: the hand directions the pad presses into the surface ("press toward" on the page; protocol "normal", which
  // goes with "dir": slide, apart, together). Empty: the controller estimates it from the contact.
  C.defaultStroke = () => ({how: "dir", words: [], sense: "clockwise", mm: 10, repeat: 1, force: "normal", end: "return",
    normal: []});
  C.MAX_WORDS = {dir: 2, about: 2, normal: 2};                // words per direction on the page (the protocol: any, + joined)
  C.takesNormal = (k) => k.how !== "about";                   // dir, apart, together (not turn)

  // ------------------------------------------------------------- hand directions --
  // The controller's hand frame (controller.py HAND_AXES): x distal, y palmar, z radial (a right-handed frame on the
  // right hand; on the left hand the same words, mirrored).
  C.HAND_AXES = {distal: [1, 0, 0], proximal: [-1, 0, 0], palmar: [0, 1, 0], dorsal: [0, -1, 0], radial: [0, 0, 1],
    ulnar: [0, 0, -1]};
  const unit = (v) => { const n = Math.hypot(...v); return n > 1e-9 ? v.map((x) => x / n) : null; };
  C.wordsVec = (words) => {                                   // ["proximal", "palmar"] -> unit vector, null with up / down
    if (!words.length || words.some((w) => !C.HAND_AXES[w])) return null;
    return unit(words.reduce((a, w) => a.map((x, i) => x + C.HAND_AXES[w][i]), [0, 0, 0]));
  };
  // One phrase of the setup text (lrd_v2/fit_camera.py _say_direction, lrd_v2/real_tasks.json mount sentences):
  // "the hand's radial direction" | "the hand's roughly radial side" | "between the hand's distal and dorsal sides" |
  // "between the hand's distal and dorsal sides (distal more)" -> a unit vector in the hand frame, or null.
  C.handPhrase = (text) => {
    if (typeof text !== "string") return null;
    const W = "(distal|proximal|palmar|dorsal|radial|ulnar)";
    let m = text.match(new RegExp(`between the hand's ${W} and ${W} (?:sides|directions)(?: \\((\\w+) more\\))?`));
    if (m) {
      const a = C.HAND_AXES[m[1]], b = C.HAND_AXES[m[2]];
      const [wa, wb] = m[3] === m[1] ? [0.83, 0.56] : m[3] === m[2] ? [0.56, 0.83] : [1, 1];   // "(a more)": a 0.15 ahead
      return unit(a.map((x, i) => wa * x + wb * b[i]));
    }
    m = text.match(new RegExp(`the hand's (?:roughly )?${W} (?:side|direction)`));
    return m ? C.HAND_AXES[m[1]].slice() : null;
  };
  // The run's camera, from the two camera sentences of its setup (both written from the camera fit):
  //   lrd_v2/fit_camera.py camera_sentence: "The camera looks from …; up in its picture is …, right is …." (the camera's
  //     axes in hand directions, each named by its largest one or two parts), and
  //   lrd_v2/real_camera.py picture_axes_text: "In the camera picture the hand's directions: distal points down-left and
  //     toward the camera, …" (each hand direction in the picture: one of 8 ways, toward / away when more than 30°
  //     out of the picture).
  // Each says part of one rotation; their average, made a rotation again (the nearest one), is within about 25° of
  // the fit (tests/test_views.py, every fit in the repository). -> {from, up, right}: unit vectors in the hand frame
  // (from: where the camera is, seen from the hand), or null when the setup has no camera sentence.
  const PICTURE_WAYS = ["right", "up-right", "up", "up-left", "left", "down-left", "down", "down-right"];
  C.parsePictureAxes = (text) => {                            // -> {0|1|2: [x right, y up, z toward the viewer]}
    const out = {};
    if (typeof text !== "string" || !/In the camera picture the hand's directions:/.test(text)) return out;
    for (const [name, i] of [["distal", 0], ["palmar", 1], ["radial", 2]]) {
      const m = text.match(new RegExp(`\\b${name} points (?:almost straight (toward|away from) the camera|` +
        `(${PICTURE_WAYS.join("|")})(?: and (toward|away from) the camera)?)`));
      if (!m) continue;
      if (m[1]) { out[i] = [0, 0, m[1] === "toward" ? 1 : -1]; continue; }
      const th = PICTURE_WAYS.indexOf(m[2]) * Math.PI / 4, z = !m[3] ? 0 : m[3] === "toward" ? 0.71 : -0.71;
      const r = Math.sqrt(1 - z * z);
      out[i] = [r * Math.cos(th), r * Math.sin(th), z];
    }
    return out;
  };
  const det3 = (A) => A[0][0] * (A[1][1] * A[2][2] - A[1][2] * A[2][1]) - A[0][1] * (A[1][0] * A[2][2] - A[1][2] * A[2][0])
    + A[0][2] * (A[1][0] * A[2][1] - A[1][1] * A[2][0]);
  const nearestRotation = (X) => {                            // polar decomposition: X <- (X + X^-T) / 2, repeated
    for (let k = 0; k < 40; k++) {
      const A = X, d = det3(A);
      if (Math.abs(d) < 1e-9) return null;
      const cof = [
        [A[1][1] * A[2][2] - A[1][2] * A[2][1], -(A[1][0] * A[2][2] - A[1][2] * A[2][0]), A[1][0] * A[2][1] - A[1][1] * A[2][0]],
        [-(A[0][1] * A[2][2] - A[0][2] * A[2][1]), A[0][0] * A[2][2] - A[0][2] * A[2][0], -(A[0][0] * A[2][1] - A[0][1] * A[2][0])],
        [A[0][1] * A[1][2] - A[0][2] * A[1][1], -(A[0][0] * A[1][2] - A[0][2] * A[1][0]), A[0][0] * A[1][1] - A[0][1] * A[1][0]]];
      X = A.map((row, i) => row.map((x, j) => (x + cof[i][j] / d) / 2));
    }
    return X;
  };
  C.parseCamera = (text) => {
    const m = typeof text === "string" &&
      text.match(/The camera looks from (.+?); up in its picture is (.+?), right is (.+?)\.(?:\s|$)/);
    if (!m) return null;
    const from = C.handPhrase(m[1]), up = C.handPhrase(m[2]), right = C.handPhrase(m[3]);
    if (!from || !up || !right) return null;
    // rows: the camera's right, up and toward-the-viewer axes in the hand frame; columns: the hand's axes in the camera
    const X = [right.slice(), up.slice(), from.slice()];
    const cols = C.parsePictureAxes(text);
    for (const [i, v] of Object.entries(cols)) for (let r = 0; r < 3; r++) X[r][i] = (X[r][i] + v[r]) / 2;
    const R = nearestRotation(X);
    return R ? {right: R[0], up: R[1], from: R[2]} : null;
  };
  // The 3D model's display frame (showhand/console/hand3d.js): +x toward the thumb, +y to the fingertips, +z out of the
  // palm; a left hand is the right model mirrored in x. A hand-frame vector in display coordinates:
  C.displayVec = (v, left) => [left ? -v[2] : v[2], v[0], v[1]];
  // The page's "Camera" view: where the model is seen from (back: from the target toward the eye), the picture's up
  // (made square to back) and right (up x back, as a three.js camera's x), all in display coordinates.
  C.cameraBasis = (cam, left) => {
    const back = unit(C.displayVec(cam.from, left)), u = C.displayVec(cam.up, left);
    const d = u[0] * back[0] + u[1] * back[1] + u[2] * back[2];
    const up = unit(u.map((x, i) => x - d * back[i]));
    if (!up) return null;
    const right = [up[1] * back[2] - up[2] * back[1], up[2] * back[0] - up[0] * back[2], up[0] * back[1] - up[1] * back[0]];
    return {back, up, right};
  };
  // gravity: "World up is the hand's palmar direction." (the mount sentence)
  C.parseWorldUp = (text) => {
    const m = typeof text === "string" && text.match(/World up is (.+?)\./);
    return m ? C.handPhrase(m[1]) : null;
  };

  // an open hand: every finger straight and free, thumb at the side slot, index centred
  C.openState = () => {
    const s = {};
    for (const f of C.FINGERS) s[f] = {bend: 0, tip: null, force: "none", part: "pad", mode: "pose", stroke: C.defaultStroke()};
    s.thumb.opp = "side";
    s.index.sway = "center";
    return s;
  };
  C.copy = (s) => JSON.parse(JSON.stringify(s));

  C.contactWord = (x) => (x.force === "none" ? "none" : x.part === "pad" ? x.force : `${x.force}@${x.part}`);
  const holds = (x) => x.force === "touch" || x.force === "press";
  // A touch / press finger that is not holding a contact yet takes no bend: it closes from where it is until it touches
  // (lrd_v5_12_16b: 'A finger given only "contact" closes from its current pose'; @back meets things as the finger
  // opens and needs one). `now` = what the last step asked of it; on
  // the hand, now.touching is the contact the controller measured, and it decides.
  const touching = (now) => (typeof now.touching === "boolean" ? now.touching : holds(now));
  C.bendLocked = (now, want) => want.mode === "pose" && holds(want) && want.part !== "back" && !touching(now);

  // ------------------------------------------------- the hand, as the controller reports it --
  // The controller's THE HAND NOW (takeover) and RESULT (after a step) give, per finger: bend (measured), asked (the bend it
  // holds, or "until contact"), opp / sway in words, tip {asked, measured} when a tip is set, expect (the contact it
  // was asked for) and contact (measured: free, touch, press, held ...). The page's state of a finger is what the
  // controller holds; fingers a RESULT sums up in one line (not listed, free, nothing happened) keep what they had.
  // The bend is the controller's own number (not rounded): an untouched finger is then never listed by accident.
  C.parseOpp = (text, slots) => {           // "index" | "side, turned 9° toward index (swing 0.25 rad)" | "0.45 rad, ..."
    if (typeof text === "number") return text;
    if (typeof text !== "string") return null;
    const m = text.match(/^\s*(-?[0-9.]+) rad\b/);
    if (m) return +m[1];
    const name = text.split(",")[0].trim();
    return slots.includes(name) ? name : null;
  };
  C.parseContact = (word) => {               // "press@tip" -> {force: "press", part: "tip"}
    const [force, part] = String(word || "none").split("@");
    return {force: C.FORCES.includes(force) ? force : "none", part: C.PARTS.includes(part) ? part : "pad"};
  };
  C.fingerFromReport = (prev, x, slots, sways) => {
    const s = C.copy(prev);
    if (typeof x.asked === "number") s.bend = x.asked;
    else if (typeof x.bend === "number") s.bend = x.bend;        // closed until contact: it holds where it stopped
    s.bend = C.clamp01(s.bend);
    if (x.tip && typeof x.tip === "object" && typeof x.tip.asked === "number") s.tip = x.tip.asked;
    else if (typeof x.tip === "number") s.tip = x.tip;
    else s.tip = null;                                             // no tip reported: it follows the bend
    if ("opp" in x) { const o = C.parseOpp(x.opp, slots); if (o !== null) s.opp = o; }
    if (typeof x.sway === "string") { const w = x.sway.split(",")[0].trim(); if (sways.includes(w)) s.sway = w; }
    if ("expect" in x) Object.assign(s, C.parseContact(x.expect));
    if (typeof x.contact === "string") s.touching = x.contact !== "free";
    // asked to touch / press but touching nothing (it met nothing, or lost it): on the page its contact is none, so
    // picking touch / press again sends it ("close until it touches"); left alone, it is not listed and keeps what it does
    if (holds(s) && s.touching === false) { s.force = "none"; s.part = "pad"; }
    s.mode = "pose";
    delete s.autoForce;
    return s;
  };
  // state: the page's last state (or null); report: {fingers: {...}, "not listed, free, nothing happened (bend)": "..."}
  C.fromReport = (state, report, slots, sways) => {
    const s = C.copy(state || C.openState());
    for (const f of C.FINGERS) if (!("touching" in s[f])) s[f].touching = false;
    const fingers = (report && report.fingers) || {};
    for (const f of C.FINGERS) if (fingers[f] && typeof fingers[f] === "object") s[f] = C.fingerFromReport(s[f], fingers[f], slots, sways);
    const idle = report && report["not listed, free, nothing happened (bend)"];
    if (typeof idle === "string") {
      for (const m of idle.matchAll(/\b(thumb|index|middle|ring|little) (-?[0-9.]+)(?: \((opp|sway) ([^)]*)\))?/g)) {
        const f = m[1];
        if (!state) s[f].bend = C.clamp01(+m[2]);      // no earlier state: where it is
        if (m[3] === "opp") { const o = C.parseOpp(m[4], slots); if (o !== null) s[f].opp = o; }
        if (m[3] === "sway") { const w = m[4].split(",")[0].trim(); if (sways.includes(w)) s[f].sway = w; }
        s[f].touching = false;
        if (holds(s[f])) { s[f].force = "none"; s[f].part = "pad"; }
      }
    }
    for (const f of C.FINGERS) {
      s[f].mode = "pose";
      s[f].stroke = Object.assign(C.defaultStroke(), s[f].stroke || {});   // (a state kept by an older page: no normal)
    }
    return s;
  };

  C.strokeSpec = (k) => {
    const o = {};
    if (k.how === "dir") o.dir = k.words.join(" + ");
    else if (k.how === "about") { o.about = k.words.join(" + "); o.sense = k.sense; }
    else o.dir = k.how;                                       // apart | together
    if (C.takesNormal(k) && k.normal && k.normal.length) o.normal = k.normal.join(" + ");
    Object.assign(o, {mm: k.mm, repeat: k.repeat, force: k.force, end: k.end});
    return o;
  };
  C.strokeProblem = (f, k) => {
    if ((k.how === "dir" || k.how === "about") && !k.words.length)
      return `${f} stroke: pick a ${k.how === "dir" ? "direction" : "turning axis"}`;
    if (k.how === "dir" && k.normal && k.normal.length) {     // nothing would be left along the surface
      const d = C.wordsVec(k.words), n = C.wordsVec(k.normal);
      if (d && n && Math.abs(d[0] * n[0] + d[1] * n[1] + d[2] * n[2]) > 0.97)
        return `${f} stroke: the direction lies along "press toward"; slide along the surface`;
    }
    return null;
  };

  // What one finger's entry in the step says, going from `now` (what the controller holds) to `want`. The
  // protocol: a channel value stays until a step changes it; a bend without tip restores the coupling (so a set tip
  // goes with every new bend); a listed finger without "contact" expects none; an unlisted finger keeps what it does.
  C.fingerChange = (f, now, want) => {
    const o = {};
    const stroke = want.mode === "stroke";
    const tipChanged = want.tip !== now.tip;
    const bendChanged = Math.abs(want.bend - now.bend) > 1e-9;
    if (!C.bendLocked(now, want) && (bendChanged || (tipChanged && want.tip === null))) o.bend = C.r2(want.bend);
    if (want.part === "back" && want.force !== "none" && !("bend" in o)) o.bend = C.r2(want.bend);
    if (want.tip !== null && (tipChanged || "bend" in o)) o.tip = C.r2(want.tip);
    if (f === "thumb" && want.opp !== now.opp) o.opp = want.opp;
    if (f === "index" && want.sway !== now.sway) o.sway = want.sway;
    const word = C.contactWord(want), contactChanged = word !== C.contactWord(now);
    if (stroke) o.stroke = C.strokeSpec(want.stroke);
    if ((Object.keys(o).length || contactChanged) && (word !== "none" || contactChanged)) o.contact = word;
    return o;
  };

  // the step: only fingers that change are listed
  C.stageOf = (now, want, opt) => {
    opt = opt || {};
    const fingers = {};
    for (const f of C.FINGERS) {
      const o = C.fingerChange(f, now[f], want[f]);
      if (Object.keys(o).length) fingers[f] = o;
    }
    return {name: opt.name || "step", fingers, speed: opt.speed || "normal", hold_s: opt.hold_s || 0};
  };
  // The reply to the controller's call on the website (link.js): one step per call. The first call ("plan") gets a plan
  // of that one stage and a done_when the page writes itself (the protocol needs one; on the real hand the board runs the
  // runner with gate.max_rejections=1, as for skydive_v0's page); every later call ("verdict") gets "adjust" + the step.
  C.DONE_WHEN = [{finger: "thumb", event: "contact"}];
  C.REASON = "the next step (Skydive v1 page: one step per call)";
  C.replyOf = (kind, stage, call) => {
    const st = Object.assign({}, stage, {name: `step ${call}`});
    return kind === "plan" ? {stages: [st], done_when: C.DONE_WHEN.map((c) => Object.assign({}, c))}
                           : {verdict: "adjust", reason: C.REASON, stage: st};
  };
  C.problems = (want) => C.STROKE_FINGERS.filter((f) => want[f].mode === "stroke")
    .map((f) => C.strokeProblem(f, want[f].stroke)).filter(Boolean);

  if (typeof module !== "undefined" && module.exports) module.exports = C;
  else root.Channels = C;
})(this);
