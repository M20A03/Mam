// Gentle snowfall on a canvas. Skipped when the user prefers reduced motion.
(function () {
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const c = document.getElementById('snow');
  if (!c) return;
  const ctx = c.getContext('2d');
  let w, h, flakes;
  const density = Number(c.dataset.density || 70);
  function resize() {
    w = c.width = window.innerWidth; h = c.height = window.innerHeight;
    const n = Math.round(density * Math.min(1.6, (w * h) / (1280 * 720)));
    flakes = Array.from({ length: n }, () => ({
      x: Math.random() * w, y: Math.random() * h,
      r: Math.random() * 2.2 + .6, s: Math.random() * .6 + .25, d: Math.random() * 1.5,
    }));
  }
  function tick(t) {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255,255,255,.75)';
    ctx.beginPath();
    for (const f of flakes) {
      f.y += f.s; f.x += Math.sin(t / 1800 + f.d) * .3;
      if (f.y > h + 4) { f.y = -4; f.x = Math.random() * w; }
      ctx.moveTo(f.x, f.y); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
    }
    ctx.fill();
    requestAnimationFrame(tick);
  }
  window.addEventListener('resize', resize);
  resize(); requestAnimationFrame(tick);
})();
