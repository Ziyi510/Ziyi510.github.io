/* Auto-scrolling photo carousel. Without JS the track is still a swipeable, scroll-snapped strip. */
(() => {
  const INTERVAL = 4500;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  document.querySelectorAll('.carousel').forEach((carousel) => {
    const track = carousel.querySelector('.carousel__track');
    const slides = Array.from(track.children);
    const thumbs = Array.from(carousel.querySelectorAll('.carousel__thumb'));
    const toggle = carousel.querySelector('.carousel__toggle');
    const counter = carousel.querySelector('.carousel__current');
    let index = 0;
    let timer = null;
    let userPaused = reducedMotion.matches;
    let hovering = false;
    let focused = false;

    function go(next, smooth = true) {
      index = (next + slides.length) % slides.length;
      track.scrollTo({ left: index * track.clientWidth, behavior: smooth && !reducedMotion.matches ? 'smooth' : 'auto' });
      mark();
    }

    function mark() {
      thumbs.forEach((thumb, i) => {
        if (i === index) thumb.setAttribute('aria-current', 'true');
        else thumb.removeAttribute('aria-current');
      });
      if (counter) counter.textContent = String(index + 1);
    }

    // Keep the active thumbnail in view when the strip scrolls sideways (narrow screens).
    function revealThumb() {
      const strip = thumbs[0] && thumbs[0].parentElement;
      const thumb = thumbs[index];
      if (!strip || !thumb || strip.scrollWidth <= strip.clientWidth) return;
      const left = thumb.offsetLeft - (strip.clientWidth - thumb.offsetWidth) / 2;
      strip.scrollTo({ left: Math.max(0, left), behavior: reducedMotion.matches ? 'auto' : 'smooth' });
    }

    function schedule() {
      clearInterval(timer);
      timer = null;
      if (!userPaused && !hovering && !focused && !document.hidden) {
        timer = setInterval(() => go(index + 1), INTERVAL);
      }
    }

    function renderToggle() {
      toggle.setAttribute('aria-pressed', String(userPaused));
      toggle.setAttribute('aria-label', userPaused ? 'Play slideshow' : 'Pause slideshow');
    }

    // Keep the active index in sync with manual swipes and scrolls.
    // The thumbnail strip follows once the slide has settled: Chrome cancels
    // one of two smooth scrolls started at the same time.
    let scrollFrame = 0;
    let settleTimer = 0;
    track.addEventListener('scroll', () => {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(revealThumb, 150);
      cancelAnimationFrame(scrollFrame);
      scrollFrame = requestAnimationFrame(() => {
        const current = Math.round(track.scrollLeft / track.clientWidth);
        if (current !== index && current >= 0 && current < slides.length) {
          index = current;
          mark();
        }
      });
    }, { passive: true });

    carousel.querySelector('.carousel__arrow--prev').addEventListener('click', () => { go(index - 1); schedule(); });
    carousel.querySelector('.carousel__arrow--next').addEventListener('click', () => { go(index + 1); schedule(); });
    thumbs.forEach((thumb, i) => thumb.addEventListener('click', () => { go(i); schedule(); }));
    toggle.addEventListener('click', () => { userPaused = !userPaused; renderToggle(); schedule(); });

    track.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowLeft') { event.preventDefault(); go(index - 1); }
      if (event.key === 'ArrowRight') { event.preventDefault(); go(index + 1); }
    });

    // Pause while the visitor is looking at or interacting with the carousel.
    const viewport = carousel.querySelector('.carousel__viewport');
    viewport.addEventListener('mouseenter', () => { hovering = true; schedule(); });
    viewport.addEventListener('mouseleave', () => { hovering = false; schedule(); });
    carousel.addEventListener('focusin', () => { focused = true; schedule(); });
    carousel.addEventListener('focusout', (event) => {
      if (!carousel.contains(event.relatedTarget)) { focused = false; schedule(); }
    });
    track.addEventListener('touchstart', () => { clearInterval(timer); timer = null; }, { passive: true });
    track.addEventListener('touchend', () => schedule(), { passive: true });
    document.addEventListener('visibilitychange', schedule);
    window.addEventListener('resize', () => go(index, false));

    renderToggle();
    mark();
    schedule();
  });
})();
