/* Keep the outline in sync with the section being read. Links work without JS. */
(() => {
  const sections = Array.from(document.querySelectorAll('.home-section[id]'));
  const links = Array.from(document.querySelectorAll('.home-outline a'));
  let pending = false;
  function update() {
    let current = sections[0];
    for (const section of sections) {
      if (section.getBoundingClientRect().top <= 140) current = section;
    }
    for (const link of links) {
      if (current && link.hash === '#' + current.id) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
    pending = false;
  }
  window.addEventListener('scroll', () => {
    if (!pending) { pending = true; requestAnimationFrame(update); }
  }, { passive: true });
  window.addEventListener('resize', update);
  update();
})();

/* ------------------------------------------------------------------
   Profile picture: a visual mimic of latent diffusion + rectified flow.
   On page load the picture is generated from pure noise. A click switches from
   it to one of the other pictures at random (weighted by each one's chance), and
   from those back to it, noising
   the old picture part-way and denoising it into the new one (img2img).

   Renderer by AaronCaoZJ, posted in issue #1 of this repository, calibrated
   against Z-Image (base) decodes. Adapted here to several pictures (each
   drawn square first, the way CSS shows it) and to the page's own load handling;
   the stylised exposure/bloom extras, off in the original, are left out.

   Noise-level axis: t IS sigma, and it runs linearly 1 -> 0 (step k shows
   sigma = 1 - k/STEPS). At every sigma the frame is tuned to look like a real
   latent x_sigma pushed straight through the VAE decoder:
       x_sigma = (1 - sigma) * x_0 + sigma * eps
   - sigma ~ 1: fine, saturated colour speckle, channels correlated ~0.7.
   - Colour layout surfaces first (sigma ~0.95-0.9), shapes from ~0.8, the
     subject reads clearly from ~0.6; below ~0.3 only fine grain is left.
   - Mid-range decodes are slightly greyer than the final image; here the
     prediction instead gets a mild saturation boost (SAT) and a hue-safe
     exposure lift (BRIGHT) under the wash.
   Rendering is plain canvas compositing, with noise blended into the current
   prediction x_hat_0(sigma), not the final image: a grey wash whose weight
   sigma^MIX drops early, and overlay grain fading linearly with sigma.
------------------------------------------------------------------ */
(() => {
  const button = document.querySelector('.portrait-switch');
  if (!button) return;
  const portrait = button.querySelector('img');
  const canvas = button.querySelector('.portrait-fx');
  // The <img> is the first picture; the others come from data-pictures
  const pictures = [{ name: portrait.dataset.fxName, src: portrait.src, face: portrait.dataset.fxFace, fit: 'cover' }];
  try { pictures.push(...JSON.parse(button.dataset.pictures || '[]')); } catch { /* keep just the first */ }
  function imageOf(p) {
    if (!p.image) { p.image = new Image(); p.image.src = p.src; }
    return p.image;
  }
  // The others load once the page has, so they don't hold up the first one or the fonts
  imageOf(pictures[0]);
  const loadRest = () => pictures.forEach(imageOf);
  if (document.readyState === 'complete') loadRest();
  else window.addEventListener('load', loadRest, { once: true });

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const mctx = canvas && canvas.getContext('2d');
  const animated = () => mctx && !reducedMotion.matches;

  // Chrome may prerender the page while the address is still being typed, and a
  // background tab is not painted either; in both cases the animation would
  // finish unseen. Start only once the page is actually on screen.
  const isShown = () => !document.prerendering && document.visibilityState === 'visible';
  const pageShown = isShown() ? Promise.resolve() : new Promise((resolve) => {
    const check = () => {
      if (!isShown()) return;
      document.removeEventListener('prerenderingchange', check);
      document.removeEventListener('visibilitychange', check);
      resolve();
    };
    document.addEventListener('prerenderingchange', check);
    document.addEventListener('visibilitychange', check);
  });

  let ctx = mctx;                 // context drawPred / drawLevel draw on
  const W = 512, H = 512;         // canvas size; calibration was done on a 512px canvas
  const PX = W / 512;

  const STEPS = 36;               // steps per switch (36 x DT = 1.2 s)
  const INTRO_STEPS = 45;         // steps for the generation on page load (45 x DT = 1.5 s)
  const DT = 100 / 3;             // ms per step: a whole number of frames (2 at 60 Hz, 4 at 120 Hz)
  const COARSE = 16;              // block side (px) at sigma=1; a power of two dividing W
  const CHROMA = 0.62;            // share of noise common to all channels
  const GAMMA = 2;                // prediction sharpness curve q = sigma^GAMMA
  const MIX = 4;                  // grey-wash weight sigma^MIX (0.66 at 0.9, 0.41 at 0.8, 0.13 at 0.6)
  const GRAIN = 1.0;              // overlay grain strength, times sigma
  const NOISE_STD = 48;           // per-channel std of the noise textures (0-255)
  const NOISE_COARSE = 8 * PX, NOISE_FINE = 2 * PX;   // latent noise cell size at sigma=1 / sigma=0
  const GRAIN_SCALE = 2 * PX;     // grain size (px)
  /* Colour under the wash, both times the grey-wash weight. SAT: extra saturation
     (past ~1.2x blue skies clip toward cyan). BRIGHT: a greyscale copy screened on
     top, so each pixel moves toward white by its own luminance and hue is kept. */
  const SAT = 0.8;
  const BRIGHT = 1.2;
  /* The prediction is upscaled smooth, not as blocks: upscale, then blur by
     PRED_BLUR x block size; without canvas filter (Safari) smoothUp stands in. */
  const PRED_BLUR = 0.55;
  /* The block grid overhangs the canvas by up to one block, plus EDGE more blocks
     per side so the blur never pulls transparency in; the picture is edge-extended
     by PAD px to cover all of it. */
  const EDGE = 2, PAD = (1 + EDGE) * COARSE;

  if (mctx) {
    mctx.imageSmoothingEnabled = true;
    mctx.imageSmoothingQuality = 'high';
  }

  /* Each picture drawn square at W x W the way CSS shows it (cover, or contain on
     white), then edge-extended by PAD px for the overhanging block grid. */
  function prepare(p) {
    if (p.square) return;
    const iw = p.image.naturalWidth, ih = p.image.naturalHeight;
    const k = p.fit === 'cover' ? Math.max(W / iw, H / ih) : Math.min(W / iw, H / ih);
    const sq = document.createElement('canvas');
    sq.width = W; sq.height = H;
    const sx = sq.getContext('2d');
    sx.imageSmoothingEnabled = true;
    sx.imageSmoothingQuality = 'high';
    sx.fillStyle = 'white';
    sx.fillRect(0, 0, W, H);
    sx.drawImage(p.image, (W - iw * k) / 2, (H - ih * k) / 2, iw * k, ih * k);

    const T = W + 2 * PAD;
    const padded = document.createElement('canvas');
    padded.width = T; padded.height = T;
    const x = padded.getContext('2d');
    x.drawImage(sq, PAD, PAD);
    x.drawImage(sq, 0, 0, 1, H, 0, PAD, PAD, H);                  // left
    x.drawImage(sq, W - 1, 0, 1, H, PAD + W, PAD, PAD, H);        // right
    x.drawImage(padded, 0, PAD, T, 1, 0, 0, T, PAD);              // top; the row is already side-extended
    x.drawImage(padded, 0, PAD + H - 1, T, 1, 0, PAD + H, T, PAD); // bottom
    p.square = sq;
    p.padded = padded;
    /* Every level's grid is anchored on the face (between the eyes, as fractions of
       the square picture), so the levels line up there. Rounded so every rect drawn
       is whole pixels; fractional anchors made levels slide against each other. */
    const face = (p.face || '0.5 0.5').split(' ');
    p.ax = Math.round(parseFloat(face[0]) * W);
    p.ay = Math.round(parseFloat(face[1]) * H);
  }
  let pic = -1;                   // index of the picture the canvas shows, or is heading to

  /* Two noise textures: latent noise and fine overlay grain, built once, 1.6x larger
     than a frame needs; each frame crops a random window. */
  const nz = document.createElement('canvas'), nctx = nz.getContext('2d');
  const gz = document.createElement('canvas'), gctx = gz.getContext('2d');
  const pr = document.createElement('canvas'), pctx = pr.getContext('2d');   // one level, downsampled

  /* Safari has canvas filter only behind a flag, so blur, saturate and grayscale are
     silently ignored there. Without filter: blur becomes smoothUp (2x bilinear
     passes, approaching a quadratic B-spline), BRIGHT uses greyOf, SAT is skipped. */
  const canFilter = !!mctx && 'filter' in mctx;
  const sb = [], sbx = [];        // scratch canvases, fixed size so nothing reallocates per frame
  for (let i = 0; i < 3; i++) {
    sb[i] = document.createElement('canvas');
    sb[i].width = sb[i].height = canFilter ? 1 : W + 2 * PAD;
    sbx[i] = sb[i].getContext('2d');
    sbx[i].imageSmoothingEnabled = true;
    sbx[i].imageSmoothingQuality = 'low';   // plain bilinear: what each Chaikin pass needs
  }
  let upSize = 0;
  // Variance the B-spline lacks against bilinear + PRED_BLUR, added as a [w, 1-2w, w] pre-blur per axis
  const PRE_W = Math.max(0, (1 / 6 + PRED_BLUR * PRED_BLUR - 1 / 4) / 2);
  const PRE_A = (1 - Math.sqrt(1 - 4 * PRE_W)) / 2;
  const PRE_SHIFTS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  function smoothUp(m, target) {  // pr (m x m) doubled while it fits target; result is upSize square
    pctx.globalAlpha = PRE_A;
    for (const d of PRE_SHIFTS) {
      sbx[2].drawImage(pr, 0, 0);  // a copy, not pr onto itself, which iOS may not snapshot
      pctx.drawImage(sb[2], 0, 0, m, m, d[0], d[1], m, m);
    }
    pctx.globalAlpha = 1;
    let c = pr, s = m, k = 0;
    while (s * 2 <= target) {
      sbx[k].drawImage(c, 0, 0, s, s, 0, 0, s * 2, s * 2);
      c = sb[k]; s *= 2; k ^= 1;
    }
    upSize = s;
    return c;
  }
  function greyOf(c, s) {         // greyscale copy of c's top-left s x s, in sb[2]
    const x = sbx[2];
    x.drawImage(c, 0, 0, s, s, 0, 0, s, s);
    x.globalCompositeOperation = 'saturation';
    x.fillStyle = '#808080';
    x.fillRect(0, 0, s, s);
    x.globalCompositeOperation = 'source-over';
    return sb[2];
  }

  // Box-Muller
  let spare = null;
  function gauss() {
    if (spare !== null) { const v = spare; spare = null; return v; }
    const u1 = Math.random() || 1e-9, u2 = Math.random();
    const r = Math.sqrt(-2 * Math.log(u1)), th = 2 * Math.PI * u2;
    spare = r * Math.sin(th);
    return r * Math.cos(th);
  }
  // Fill c with n x n Gaussian noise around neutral grey; channels share part of each sample
  function fillNoise(c, cx, n) {
    c.width = n; c.height = n;
    const d = cx.createImageData(n, n), a = d.data;
    for (let i = 0; i < a.length; i += 4) {
      const base = gauss() * NOISE_STD * CHROMA, ind = NOISE_STD * (1 - CHROMA);
      a[i] = 128 + base + gauss() * ind;       // ImageData clamps to 0-255, like the decoder's output clamp
      a[i + 1] = 128 + base + gauss() * ind;
      a[i + 2] = 128 + base + gauss() * ind;
      a[i + 3] = 255;
    }
    cx.putImageData(d, 0, 0);
  }
  // Below this grey-wash weight no pixel changes by half a level, so it is skipped (sigma < 0.21)
  const NOISE_MIN = 0.5 / 255;
  const latentSize = (t) => Math.max(2, Math.round(W / (NOISE_FINE + (NOISE_COARSE - NOISE_FINE) * t)));
  const GN = Math.round(W / GRAIN_SCALE);                  // side of the per-frame grain crop
  const LN = latentSize(Math.pow(NOISE_MIN, 1 / MIX));     // size of the finest latent crop still drawn
  let noiseReady = false;
  function buildNoise() {
    if (noiseReady) return;
    fillNoise(nz, nctx, Math.ceil(LN * 1.6));
    fillNoise(gz, gctx, Math.ceil(GN * 1.6));
    noiseReady = true;
  }
  // Integer top-left of an n x n crop (integers keep interpolation from softening the noise)
  const pickNoise = (size, n, u) => Math.floor(u * (size - n + 1));
  let rnd = [0, 0, 0, 0];

  /* Current prediction x_hat_0(sigma): resolution-limited, colour first, detail later.
     The block size 1 + (COARSE - 1) q is drawn as a mix of the two power-of-two levels
     around it, each on a fixed grid, so only the mix changes between steps; resampling
     at a new block size every step visibly shook the picture. */
  const lv = [], lvx = [];
  for (let j = 0; j < 2; j++) {
    lv[j] = document.createElement('canvas');
    lv[j].width = W; lv[j].height = H;
    lvx[j] = lv[j].getContext('2d');
    lvx[j].imageSmoothingEnabled = true;
    lvx[j].imageSmoothingQuality = 'high';
  }
  function drawPred(t, a, p) {    // a: grey-wash weight this prediction will sit under; p: picture
    const q = Math.pow(t, GAMMA);
    const L = Math.min(Math.log2(COARSE), Math.log2(1 + (COARSE - 1) * q));
    const L0 = Math.floor(L), f = L - L0;
    const out = ctx;
    if (f > 0) { ctx = lvx[0]; drawLevel(1 << (L0 + 1), a, p); }
    ctx = lvx[1]; drawLevel(1 << L0, a, p);
    ctx = out;
    if (f > 0) ctx.drawImage(lv[0], 0, 0);
    ctx.globalAlpha = 1 - f;
    ctx.drawImage(lv[1], 0, 0);
    ctx.globalAlpha = 1;
  }
  function drawLevel(b, a, p) {   // b: block side, a power of two dividing W
    if (b === 1) { ctx.drawImage(p.square, 0, 0); return; }
    const n = W / b;
    const x0 = (p.ax + b / 2) % b - (1 + EDGE) * b, y0 = (p.ay + b / 2) % b - (1 + EDGE) * b;
    const m = n + 1 + 2 * EDGE;
    pr.width = m; pr.height = m;  // resizing resets the context, so smoothing is set after it
    pctx.imageSmoothingEnabled = true;
    pctx.imageSmoothingQuality = 'high';
    pctx.drawImage(p.padded, x0 + PAD, y0 + PAD, m * b, m * b, 0, 0, m, m);   // downsample
    let src = pr, s = m;
    if (!canFilter) { src = smoothUp(m, m * b); s = upSize; }
    const blur = canFilter ? ' blur(' + (PRED_BLUR * b).toFixed(2) + 'px)' : '';
    if (canFilter) ctx.filter = 'saturate(' + (1 + SAT * a).toFixed(3) + ')' + blur;
    ctx.drawImage(src, 0, 0, s, s, x0, y0, m * b, m * b);   // upsample back with the same offset
    if (BRIGHT > 0 && a > 0) {    // hue-safe exposure: screen a greyscale copy
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = Math.min(1, BRIGHT * a);
      if (canFilter) {
        ctx.filter = 'grayscale(1)' + blur;
        ctx.drawImage(pr, x0, y0, m * b, m * b);
      } else {
        ctx.drawImage(greyOf(src, s), 0, 0, s, s, x0, y0, m * b, m * b);
      }
    }
    if (canFilter) ctx.filter = 'none';
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  /* Prediction during a switch: a weighted mix of the pictures' predictions (two, or
     more when a click interrupts a switch). The crossfade runs while they are still
     coarse blurs. */
  const mx = document.createElement('canvas');
  mx.width = W; mx.height = H;
  const mxx = mx.getContext('2d');
  mxx.imageSmoothingEnabled = true;
  mxx.imageSmoothingQuality = 'high';

  function render(t, weights) {   // t = sigma; weights: each picture's share of the prediction
    rnd = [Math.random(), Math.random(), Math.random(), Math.random()];
    const a = Math.pow(t, MIX);   // grey-wash weight
    ctx.globalAlpha = 1;
    if (a < 1) {                  // skipped at sigma=1, where noise covers it
      let sum = 0;                // each one drawn at its share of the total so far
      weights.forEach((wi, i) => {
        if (wi < 1e-4) return;
        sum += wi;
        if (sum === wi) { drawPred(t, a, pictures[i]); return; }
        const out = ctx;
        ctx = mxx; drawPred(t, a, pictures[i]); ctx = out;
        ctx.globalAlpha = wi / sum;
        ctx.drawImage(mx, 0, 0);
        ctx.globalAlpha = 1;
      });
    }
    if (a >= NOISE_MIN) {
      const n = latentSize(t), sx = pickNoise(nz.width, n, rnd[0]), sy = pickNoise(nz.width, n, rnd[1]);
      ctx.globalAlpha = a;
      ctx.drawImage(nz, sx, sy, n, n, 0, 0, W, H);   // latent noise, smoothed by upsampling
    }
    const g = Math.min(1, GRAIN * t);
    if (g > 0) {
      const gx = pickNoise(gz.width, GN, rnd[2]), gy = pickNoise(gz.width, GN, rnd[3]);
      ctx.globalCompositeOperation = 'overlay';    // lightness only, so colour shows through
      ctx.globalAlpha = g;
      ctx.drawImage(gz, gx, gy, GN, GN, 0, 0, W, H);
      ctx.drawImage(gz, gx, gy, GN, GN, 0, 0, W, H);   // twice: one overlay pass is too weak
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.globalAlpha = 1;
  }

  /* Schedules: step k -> [sigma, w]. On page load, plain generation from pure noise.
     On a switch, img2img (SDEdit) style: the old picture is noised along a smooth arch,
     sigma = PEAK sin(pi s), and denoised into the new one; the two predictions crossfade
     around the top (s 0.4-0.6), where the picture is most covered. SWITCH_PATHS place
     the steps along s for each pair, so each step changes the picture by about as much,
     easing in and out (measured on the pictures; the other way runs mirrored). The top
     therefore falls off the middle step when one picture changes more than the other;
     centring it made the first half feel rushed. Each has STEPS + 1 entries; a pair
     without one gets an even ease. */
  const PEAK = 0.95;
  const SWITCH_PATHS = {
    'rei>photo': [0, 0.099, 0.149, 0.181, 0.205, 0.227, 0.248, 0.268, 0.288, 0.311, 0.336, 0.364, 0.398, 0.436, 0.49, 0.519, 0.548, 0.567, 0.585, 0.602, 0.619, 0.634, 0.648, 0.662, 0.676, 0.689, 0.704, 0.717, 0.731, 0.746, 0.762, 0.779, 0.798, 0.82, 0.848, 0.888, 1],
    'rei>tibo': [0, 0.09, 0.136, 0.164, 0.187, 0.207, 0.226, 0.242, 0.259, 0.277, 0.294, 0.313, 0.333, 0.357, 0.381, 0.411, 0.438, 0.485, 0.508, 0.543, 0.565, 0.587, 0.606, 0.625, 0.643, 0.662, 0.68, 0.698, 0.717, 0.735, 0.755, 0.777, 0.801, 0.826, 0.86, 0.905, 1],
    'photo>tibo': [0, 0.111, 0.151, 0.179, 0.201, 0.22, 0.237, 0.253, 0.268, 0.281, 0.295, 0.309, 0.323, 0.337, 0.35, 0.365, 0.379, 0.395, 0.412, 0.432, 0.454, 0.492, 0.532, 0.569, 0.597, 0.622, 0.643, 0.665, 0.686, 0.708, 0.731, 0.754, 0.78, 0.809, 0.843, 0.895, 1],
  };
  function switchPath(a, b) {     // s at each step, from picture a to picture b
    const there = SWITCH_PATHS[pictures[a].name + '>' + pictures[b].name];
    if (there) return there;
    const back = SWITCH_PATHS[pictures[b].name + '>' + pictures[a].name];
    if (back) return back.map((_, k) => 1 - back[STEPS - k]);
    return Array.from({ length: STEPS + 1 }, (_, k) => (1 - Math.cos(Math.PI * k / STEPS)) / 2);
  }
  // A play is a list of [sigma, w] frames, one per step
  function generation() {
    const frames = [];
    for (let k = 0; k <= INTRO_STEPS; k++) frames.push([1 - k / INTRO_STEPS, 1]);
    return frames;
  }
  function transfer(a, b) {
    const path = switchPath(a, b), frames = [];
    for (let k = 0; k <= STEPS; k++) {
      const u = Math.min(1, Math.max(0, (path[k] - 0.4) / 0.2));
      frames.push([k === STEPS ? 0 : PEAK * Math.sin(Math.PI * path[k]), u * u * (3 - 2 * u)]);
    }
    frames.switching = true;
    return frames;
  }

  /* A play runs frames from mixFrom (one clean picture, or the mix a click interrupted)
     to pictures[to]: w in a frame is the share of pictures[to], the rest is mixFrom.
     Fixed schedule: from step `from`, one step every DT ms. Each animation frame works
     out the current step and redraws only when it changes, so render time never
     stretches the animation. A newer play (run) stops this one; live keeps where it
     stopped. */
  let live = null;                // the play in progress: { frames, i: step shown, mixFrom, to }
  const unit = (i) => pictures.map((_, j) => (j === i ? 1 : 0));
  const mixAt = (mixFrom, to, w) => mixFrom.map((v, j) => v * (1 - w) + (j === to ? w : 0));
  function play(run, { frames, from, mixFrom, to }) {
    const last = frames.length - 1;
    const draw = (k) => render(frames[k][0], mixAt(mixFrom, to, frames[k][1]));
    let start = -1, shown = from;
    live = { frames, i: from, mixFrom, to };
    draw(from);
    requestAnimationFrame(function tick(now) {
      if (run !== sequence) return;
      if (start < 0) start = now;
      const k = Math.min(last, from + Math.floor((now - start + 4) / DT));   // 4 ms slack for timestamp jitter
      if (k !== shown) { shown = k; live.i = k; draw(k); }
      if (k < last) requestAnimationFrame(tick);
      else live = null;
    });
  }

  /* A switch to pictures[to], starting from whatever the canvas shows now, so a click
     never jumps to a clean picture:
     - back to the picture a switch started from: the whole path is turned around and
       continues from the same point;
     - anywhere else mid-play (a switch to a third picture, or the generation on load):
       the current mix becomes the start, joining the new path on its way up where it
       reaches the current noise level, before its crossfade begins;
     - otherwise the whole switch from the picture shown.
     Every path ends on a clean picture, however often it is interrupted. */
  function switchPlan(to) {
    if (!live) return { frames: transfer(pic, to), from: 0, mixFrom: unit(pic), to };
    const [t, w] = live.frames[live.i];
    if (live.frames.switching && live.mixFrom[to] === 1) {
      const back = live.frames.slice().reverse().map(([t2, w2]) => [t2, 1 - w2]);
      back.switching = true;
      return { frames: back, from: back.length - 1 - live.i, mixFrom: unit(live.to), to };
    }
    const now = mixAt(live.mixFrom, live.to, w);
    let main = -1;                // the path is the one from the largest share in the mix
    now.forEach((v, j) => { if (j !== to && (main < 0 || v > now[main])) main = j; });
    const frames = transfer(main, to);
    let from = frames.findIndex(([t2, w2]) => w2 === 0 && t2 >= t);
    if (from < 0) while (from + 1 < frames.length && frames[from + 1][1] === 0) from++;
    return { frames, from: Math.max(0, from), mixFrom: now, to };
  }

  let wanted = 0;                 // picture the last click asked for
  let sequence = 0;
  async function show(index) {
    const run = ++sequence;
    const p = pictures[index];
    const image = imageOf(p);
    try {
      if (image.decode) await image.decode();
      else if (!image.complete) await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = reject;
      });
      await pageShown;
    } catch {
      button.classList.remove('is-loading');
      return;
    }
    if (run !== sequence || !image.naturalWidth) return;

    portrait.classList.toggle('is-contain', p.fit === 'contain');
    portrait.src = p.src;
    if (!animated()) {
      button.classList.remove('fx-on', 'is-loading');
      pic = index;
      live = null;
      return;
    }
    prepare(p);
    buildNoise();
    let plan;
    if (!button.classList.contains('fx-on')) plan = { frames: generation(), from: 0, mixFrom: unit(index), to: index };
    // Clicks that come back to the picture a play is heading to let it finish
    else if (live && live.to === index) plan = { frames: live.frames, from: live.i, mixFrom: live.mixFrom, to: index };
    else if (!live && pic === index) return;
    else plan = switchPlan(index);
    pic = index;
    play(run, plan);              // draws the first frame before the cover comes off
    button.classList.add('fx-on');
    button.classList.remove('is-loading');
  }

  // From the first picture a click goes to one of the others at random, each as often
  // as its chance says (equal when none is given); from any other it goes back to the
  // first. Decided at once, so quick clicks each count before a play starts.
  const chance = (i) => {
    const c = Number(pictures[i].chance ?? 1);
    return Number.isFinite(c) && c > 0 ? c : 0;
  };
  const pickOther = () => {
    const total = pictures.slice(1).reduce((sum, _, i) => sum + chance(i + 1), 0);
    if (!(total > 0)) return 1 + Math.floor(Math.random() * (pictures.length - 1));
    let r = Math.random() * total;
    for (let i = 1; i < pictures.length; i++) {
      r -= chance(i);
      if (r < 0 && chance(i) > 0) return i;
    }
    for (let i = pictures.length - 1; i > 0; i--) if (chance(i) > 0) return i;
  };
  button.addEventListener('click', () => {
    if (pictures.length < 2) return;
    wanted = wanted === 0 ? pickOther() : 0;
    show(wanted);
  });
  show(0);
})();
