// Page B's form logic, without the DOM (tested with node: lrd/skydive_v0/tests/test_gui_model.js).
// The protocol stays absolute (bend 0..1, opp slot or rad, ...); the form shows the current target and adds deltas to
// it (runda's choice 2). A delta for a stage starts from the value an earlier stage of the same reply set for that
// finger, else from the hand's current target.
// One stage per reply, no goal and no reason (the user, 2026-12-18): both are optional in lrd_v5's protocol; the page
// sends a stage as "adjust" itself (no adjust or review to choose), "done" and "fail" are buttons of their own.
(function (root) {
  "use strict";
  const M = {};
  M.FINGERS = ["thumb", "index", "middle", "ring", "little"];

  M.clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  M.r2 = x => Math.round(x * 100) / 100;
  M.r4 = x => Math.round(x * 1e4) / 1e4;     // output: strips float noise (0.30000000000000004), keeps typed values

  M.newStroke = () => ({mode: "dir", dirs: [], normal: [], about: [], sense: null, mm: 10, repeat: 1,
                        force: "normal", ending: "default", back: 10});
  M.newFinger = () => ({on: false, bend: null, tip: null, opp: null, sway: null, contact: null, sweep: null,
                        stroke: null});
  // num: the stage's number in the episode (the controller's count), so the default name matches it
  M.newCard = (i, num) => {
    const fingers = {};
    for (const f of M.FINGERS) fingers[f] = M.newFinger();
    return {name: `stage ${num || i + 1}`, speed: "normal", after: "review", hold_s: 0, fingers};
  };
  M.newCondition = () => ({finger: "thumb", type: "event", value: "contact"});

  // A field is in the stage once it has a value. "sweep" goes only with opp / sway (the protocol: "Omit other
  // fields"): setting it clears the others, and the page locks them while it is set (nothing is dropped unseen).
  M.FIELDS = ["bend", "tip", "opp", "sway", "contact", "stroke", "sweep"];
  M.SWEEP_WITH = ["sweep", "opp", "sway"];
  M.setField = (fs, k, v) => {
    fs[k] = v;
    if (k === "sweep" && v !== null)
      for (const x of M.FIELDS) if (!M.SWEEP_WITH.includes(x)) fs[x] = null;
    fs.on = M.FIELDS.some(x => fs[x] !== null && fs[x] !== undefined);
  };
  M.locked = (fs, k) => fs.sweep !== null && fs.sweep !== undefined && !M.SWEEP_WITH.includes(k);

  // Where a delta starts: the last earlier card of this reply that sets the field for this finger, else the hand.
  M.base = (cards, idx, finger, field, hand) => {
    for (let i = idx - 1; i >= 0; i--) {
      const fs = cards[i].fingers[finger];
      if (fs.on && fs[field] !== null && fs[field] !== undefined) return fs[field];
    }
    const h = (hand || {})[finger] || {};
    if (field === "bend") return typeof h.target === "number" ? h.target : (typeof h.bend === "number" ? h.bend : null);
    if (field === "tip") return typeof h.tip === "number" ? h.tip : null;
    if (field === "opp") return typeof h.swing === "number" ? h.swing : null;
    if (field === "sway") return h.sway || null;
    return null;
  };

  // opp may be a slot name or a swing angle (rad): its numeric value for a delta
  M.oppRad = (v, schema) => typeof v === "number" ? v : (v in schema.slots ? schema.slots[v] : null);

  M.step = (v, delta, lo, hi) => M.r2(M.clamp((typeof v === "number" ? v : 0) + delta, lo, hi));

  // stroke directions: at most two words, never two opposite ones; clicking an on word turns it off
  M.toggleDir = (list, word, schema) => {
    if (list.includes(word)) return list.filter(w => w !== word);
    let out = list.filter(w => w !== schema.opposite[word]);
    out = out.concat([word]);
    if (out.length > 2) out = out.slice(out.length - 2);
    return out;
  };

  M.strokeSpec = (s) => {
    const o = {};
    if (s.mode === "dir") {
      if (s.dirs.length) o.dir = s.dirs.join(" + ");
      if (s.normal.length) o.normal = s.normal.join(" + ");
    } else if (s.mode === "about") {
      if (s.about.length) o.about = s.about.join(" + ");
      if (s.sense) o.sense = s.sense;
    } else {
      o.dir = s.mode;                        // "apart" | "together" (a dir word: normal may go with it)
      if (s.normal.length) o.normal = s.normal.join(" + ");
    }
    o.mm = M.r4(s.mm);
    if (s.repeat !== 1) o.repeat = s.repeat;
    if (s.force !== "normal") o.force = s.force;
    if (s.ending === "stay" || s.ending === "return") o.end = s.ending;
    if (s.ending === "back") o.back = M.r4(s.back);
    return o;
  };

  M.fingerSpec = (fs) => {
    if (!fs.on) return null;
    const o = {};
    if (fs.sweep) {                          // sweep takes only opp / sway besides
      o.sweep = fs.sweep;
      if (fs.opp !== null) o.opp = fs.opp;
      if (fs.sway !== null) o.sway = fs.sway;
      return o;
    }
    if (fs.bend !== null) o.bend = M.r4(fs.bend);
    if (fs.tip !== null) o.tip = M.r4(fs.tip);
    if (fs.opp !== null) o.opp = typeof fs.opp === "number" ? M.r4(fs.opp) : fs.opp;
    if (fs.sway !== null) o.sway = fs.sway;
    if (fs.contact) o.contact = fs.contact.part && fs.contact.part !== "pad" && fs.contact.force !== "none"
      ? `${fs.contact.force}@${fs.contact.part}` : fs.contact.force;
    if (fs.stroke) o.stroke = M.strokeSpec(fs.stroke);
    return o;
  };

  M.stageOf = (card) => {
    const fingers = {};
    for (const f of M.FINGERS) {
      const s = M.fingerSpec(card.fingers[f]);
      if (s && Object.keys(s).length) fingers[f] = s;
    }
    const o = {name: card.name || "stage"};
    o.fingers = fingers;
    if (card.speed !== "normal") o.speed = card.speed;
    if (card.after !== "review") o.after = card.after;
    if (card.hold_s) o.hold_s = card.hold_s;
    return o;
  };

  M.conditionOf = c => ({finger: c.finger, [c.type]: c.value});

  // the reply object: the first call -> {stages: [stage], done_when}; later calls -> {verdict: "adjust", stage} (the
  // next stage), or {verdict: "done"} / {verdict: "fail"} (end: the page's own buttons). No reason (optional).
  M.replyOf = (kind, st, end) => {
    if (kind === "plan") return {stages: st.cards.map(M.stageOf), done_when: st.done_when.map(M.conditionOf)};
    if (end) return {verdict: end};
    return {verdict: "adjust", stage: M.stageOf(st.cards[0])};
  };

  // what a stage sends, in words (the line above Check / Send)
  const SAID = {normal: "press toward"};            // the stroke's "normal", as its control is labelled
  const words = v => typeof v === "object" && v !== null
    ? Object.entries(v).map(([k, x]) => `${SAID[k] || k} ${x}`).join(", ") : String(v);
  M.summary = (card) => {
    const st = M.stageOf(card);
    const fingers = Object.entries(st.fingers).map(([f, spec]) =>
      `${f} ` + Object.entries(spec).map(([k, v]) => k === "stroke" ? `stroke (${words(v)})`
        : k === "opp" && typeof v === "number" ? `opp ${v} rad` : `${k} ${v}`).join(", "));
    if (!fingers.length) return "no finger yet: click or type a value in a finger's field.";
    const opts = [st.speed ? `speed ${st.speed}` : null, st.hold_s ? `hold ${st.hold_s} s` : null].filter(Boolean);
    return fingers.join(" · ") + (opts.length ? ` (${opts.join(", ")})` : "") + ". Other fingers keep their targets.";
  };

  if (typeof module !== "undefined" && module.exports) module.exports = M;
  else root.GuiModel = M;
})(this);
