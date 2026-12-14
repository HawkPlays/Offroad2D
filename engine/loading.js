// engine/loading.js -- loading screen at app start (classic script: painted before any module has loaded). Canvas-painted: Samsung dark
// mode recolours CSS / SVG. window.o2dLoad: set(p 0..1) moves the bar (a tyre rides along it), done() fades it out. The tyre is its
// own canvas turned by a CSS transform animation: the compositor keeps it spinning while the warm-up blocks the main thread (no
// rAF here). The warm-up itself (art, level + rig programs, samples) is glue: index.html warmUp(). No words but the title (the
// player is a non-reader).
(() => {
  const root = document.getElementById('load'), cv = root && root.querySelector('canvas');
  if (!cv) { window.o2dLoad = { set() {}, done() {} }; return; }
  const move = document.createElement('div'), wheel = document.createElement('canvas');
  move.className = 'load-move'; wheel.className = 'load-wheel'; move.appendChild(wheel); root.appendChild(move);
  let p = 0.04, live = true, r = 0, bx = 0, by = 0, L = 0;
  function layout() {
    const d = Math.min(2, window.devicePixelRatio || 1), w = innerWidth, h = innerHeight;
    cv.width = Math.round(w * d); cv.height = Math.round(h * d);
    r = Math.max(11, h * 0.042); L = Math.min(w * 0.6, 460); bx = w / 2 - L / 2; by = h * 0.68;
    const R = Math.ceil(r * 1.2), g = wheel.getContext('2d');
    wheel.width = wheel.height = Math.round(2 * R * d); wheel.style.width = wheel.style.height = `${2 * R}px`;
    move.style.left = `${bx - R}px`; move.style.top = `${by - r - 3 - R}px`;
    g.setTransform(d, 0, 0, d, R * d, R * d);
    g.fillStyle = '#5a616e'; for (let i = 0; i < 12; i++) { g.rotate(Math.PI / 6); g.fillRect(-r * 0.15, -r * 1.12, r * 0.3, r * 0.3); }
    g.fillStyle = '#2a2e36'; g.strokeStyle = '#6b7382'; g.lineWidth = 1.5; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill(); g.stroke();
    g.fillStyle = '#c9ced6'; g.beginPath(); g.arc(0, 0, r * 0.52, 0, 7); g.fill();
    g.fillStyle = '#15171b'; for (let i = 0; i < 5; i++) { g.rotate(Math.PI * 0.4); g.beginPath(); g.arc(0, -r * 0.31, r * 0.1, 0, 7); g.fill(); }
    paint();
  }
  function paint() {
    const d = Math.min(2, window.devicePixelRatio || 1), w = innerWidth, h = innerHeight, g = cv.getContext('2d');
    g.setTransform(d, 0, 0, d, 0, 0);
    const bg = g.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, '#1b1f27'); bg.addColorStop(1, '#0c0e12'); g.fillStyle = bg; g.fillRect(0, 0, w, h);
    const fs = Math.min(h * 0.15, w * 0.085), cx = w / 2, cy = h * 0.42;
    g.textAlign = 'left'; g.textBaseline = 'middle'; g.font = `800 ${fs}px system-ui, sans-serif`;
    const a = 'LOCK THE ', b = 'DIFF', wa = g.measureText(a).width, x0 = cx - (wa + g.measureText(b).width) / 2;
    g.fillStyle = '#f2f4f7'; g.fillText(a, x0, cy); g.fillStyle = '#ffc428'; g.fillText(b, x0 + wa, cy);
    g.lineCap = 'round'; g.lineWidth = 5; g.strokeStyle = '#2c323d'; g.beginPath(); g.moveTo(bx, by); g.lineTo(bx + L, by); g.stroke();
    g.strokeStyle = '#ffc428'; g.beginPath(); g.moveTo(bx, by); g.lineTo(bx + L * p, by); g.stroke();
    move.style.transform = `translateX(${L * p}px)`;
  }
  layout(); addEventListener('resize', () => { if (live) layout(); });
  window.o2dLoad = {
    set(v) { const n = Math.max(p, Math.min(1, v)); if (live && n !== p) { p = n; paint(); } },
    done() { if (!live || root.classList.contains('out')) return; this.set(1); root.classList.add('out'); setTimeout(() => { live = false; root.remove(); }, 450); },
  };
})();
