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

/* Replay the grayscale denoising transition on load and on every switch. */
(() => {
  const button = document.querySelector('.portrait-switch');
  if (!button) return;

  const portrait = button.querySelector('img');
  const sources = [portrait.src, button.dataset.alternateSrc];
  const images = sources.map((src) => {
    const image = new Image();
    image.src = src;
    return image;
  });
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  // On a first visit the noise texture is not cached yet; without waiting for it
  // the opening animation plays as a plain gray fade. Give up after 2.5s.
  const noiseReady = button.dataset.noiseSrc ? Promise.race([
    new Promise((resolve) => {
      const noise = new Image();
      noise.onload = noise.onerror = resolve;
      noise.src = button.dataset.noiseSrc;
    }),
    new Promise((resolve) => setTimeout(resolve, 2500)),
  ]) : Promise.resolve();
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
  let current = 0;
  let sequence = 0;

  async function show(index) {
    const run = ++sequence;
    const image = images[index];
    try {
      if (image.decode) await image.decode();
      else if (!image.complete) await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = reject;
      });
      await noiseReady;
      await pageShown;
    } catch {
      button.classList.remove('is-loading');
      return;
    }
    if (run !== sequence || !image.naturalWidth) return;

    current = index;
    button.classList.remove('is-denoising');
    portrait.classList.toggle('is-portrait', index === 1);
    portrait.src = sources[index];
    button.setAttribute('aria-label', index === 0 ? 'Show portrait photo' : 'Show original profile picture');
    if (reducedMotion.matches) {
      button.classList.remove('is-loading');
      return;
    }

    // A layout read restarts both animations, including repeated rapid clicks.
    // The loading cover comes off in the same frame the animation starts.
    void button.offsetWidth;
    button.classList.remove('is-loading');
    button.classList.add('is-denoising');
  }

  button.addEventListener('click', () => show(1 - current));
  show(0);
})();
