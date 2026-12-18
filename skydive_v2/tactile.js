// Fingertip tactile layout + 2D heatmaps.
// Point index -> (along, around) on the fingertip, same mapping as
// showhand/sensing/tactile.py: along 0 = base end .. nL-1 = tip end,
// around 0 = side facing the thumb (thumb itself: facing the index) .. nA-1.

export const N_POINTS = 120;
export const FINGERS = ["thumb", "index", "middle", "ring", "little"];

const VIRIDIS = [[68, 1, 84], [72, 40, 120], [62, 74, 137], [49, 104, 142], [38, 130, 142],
                 [31, 158, 137], [53, 183, 121], [109, 205, 89], [180, 222, 44], [253, 231, 37]];

export function rgbFor(t) {                       // t in 0..1 -> [r, g, b] 0..255
  t = Math.min(1, Math.max(0, t)) * (VIRIDIS.length - 1);
  const i = Math.min(VIRIDIS.length - 2, Math.floor(t)), f = t - i, a = VIRIDIS[i], b = VIRIDIS[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}
export const cssFor = (t) => { const c = rgbFor(t); return `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`; };
export const EMPTY_RGB = [34, 42, 54];          // a point without pressure

export function drawRamp(canvas) {
  const g = canvas.getContext("2d");
  for (let x = 0; x < canvas.width; x++) { g.fillStyle = cssFor(x / (canvas.width - 1)); g.fillRect(x, 0, 1, canvas.height); }
}

export class TactileLayout {
  constructor(data) {
    this.data = data;                             // contents of config/tactile_layout.json, or null
    this.cache = {};
  }
  get calibrated() { return !!this.data; }
  orientation(finger) {
    const d = this.data, own = d.fingers && d.fingers[finger];
    const src = own || d;
    return { length_axis: src.length_axis, tip_at_start: src.tip_at_start, thumb_at_start: src.thumb_at_start };
  }
  shape() {
    if (!this.data) return { nL: 12, nA: 10 };
    const d = this.data;
    return d.length_axis === "row" ? { nL: d.rows, nA: d.cols } : { nL: d.cols, nA: d.rows };
  }
  positions(finger) {
    if (this.cache[finger]) return this.cache[finger];
    const out = [];
    if (!this.data) {                             // uncalibrated fallback: 10 lines of 12
      for (let k = 0; k < N_POINTS; k++) out.push([k % 12, Math.floor(k / 12)]);
      return (this.cache[finger] = out);
    }
    const d = this.data, o = this.orientation(finger);
    const [nL, nA] = o.length_axis === "row" ? [d.rows, d.cols] : [d.cols, d.rows];
    for (let k = 0; k < N_POINTS; k++) {
      const r = Math.floor(k / d.cols);
      let c = k % d.cols;
      if (d.serpentine && r % 2) c = d.cols - 1 - c;
      let [along, around] = o.length_axis === "row" ? [r, c] : [c, r];
      if (o.tip_at_start) along = nL - 1 - along;
      if (!o.thumb_at_start) around = nA - 1 - around;
      out.push([along, around]);
    }
    return (this.cache[finger] = out);
  }
  centroid(finger, fz) {
    let tot = 0, a = 0, b = 0;
    const pos = this.positions(finger);
    for (let k = 0; k < N_POINTS; k++) { const v = fz[k]; if (v > 0) { tot += v; a += v * pos[k][0]; b += v * pos[k][1]; } }
    return tot > 0 ? { total: tot, along: a / tot, around: b / tot } : null;
  }
}

// ------------------------------------------------------------- 2D panel --
const CELL = 10;

export class TipPanels {
  constructor(root, fingersZh, layout, tooltip) {
    this.layout = layout;
    this.tooltip = tooltip;
    this.items = [];
    const { nL, nA } = layout.shape();
    this.nL = nL; this.nA = nA;
    FINGERS.forEach((f, i) => {
      const div = document.createElement("div");
      div.className = "tip";
      div.innerHTML = `<div class="name">${fingersZh[i]}</div><canvas width="${nA * CELL}" height="${nL * CELL}"></canvas>
        <div class="fbar"><i></i></div>
        <div class="nums">合力 Fz <b class="fz">–</b><br>峰值 <b class="pk">–</b> · <span class="tt">–</span>°C</div>`;
      root.appendChild(div);
      const canvas = div.querySelector("canvas");
      // display cell -> point index
      const at = new Map();
      layout.positions(f).forEach(([al, ar], k) => at.set((nL - 1 - al) * 1000 + ar, k));
      const item = { f, canvas, g: canvas.getContext("2d"), at, fz: div.querySelector(".fz"), pk: div.querySelector(".pk"),
                     tt: div.querySelector(".tt"), bar: div.querySelector(".fbar i"), last: null };
      canvas.addEventListener("mousemove", (e) => this.hover(e, i));
      canvas.addEventListener("mouseleave", () => tooltip.classList.add("hidden"));
      this.items.push(item);
    });
  }
  update(tips, scale, fzMax) {
    tips.forEach((tp, i) => {
      const it = this.items[i], g = it.g, pos = this.layout.positions(it.f);
      it.last = tp;
      g.fillStyle = "#0f141b";
      g.fillRect(0, 0, it.canvas.width, it.canvas.height);
      let peak = 0;
      for (let k = 0; k < N_POINTS; k++) {
        const v = tp.fz[k];
        if (v > peak) peak = v;
        const x = pos[k][1] * CELL, y = (this.nL - 1 - pos[k][0]) * CELL;
        g.fillStyle = v > 0 ? cssFor(v / scale) : "rgb(34,42,54)";
        g.fillRect(x + 1, y + 1, CELL - 2, CELL - 2);
      }
      it.fz.textContent = tp.calc[2];
      it.pk.textContent = peak;
      it.tt.textContent = tp.temp;
      it.bar.style.width = Math.min(100, tp.calc[2] / fzMax * 100) + "%";
    });
  }
  hover(e, i) {
    const it = this.items[i];
    if (!it.last) return;
    const r = it.canvas.getBoundingClientRect();
    const col = Math.floor((e.clientX - r.left) / r.width * this.nA);
    const row = Math.floor((e.clientY - r.top) / r.height * this.nL);
    const k = it.at.get(row * 1000 + col);
    if (k === undefined) return;
    const t = this.tooltip;
    t.textContent = `点 #${k}（沿手指 ${this.nL - 1 - row}，绕手指 ${col}）  Fz ${it.last.fz[k]}  Fx ${it.last.fx[k]}  Fy ${it.last.fy[k]}`;
    t.classList.remove("hidden");
    t.style.left = Math.min(e.clientX + 14, innerWidth - t.offsetWidth - 8) + "px";
    t.style.top = (e.clientY + 16) + "px";
  }
}
