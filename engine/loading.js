// engine/loading.js -- loading screen at app start (classic script: painted before any module has loaded). Canvas-painted: Samsung dark
// mode recolours CSS / SVG. window.o2dLoad: set(p 0..1) moves the bar (a tyre rolls along it), done() fades it out. The warm-up itself
// (art, level + rig programs, samples) is glue: index.html warmUp(). No words but the title (the player is a non-reader).
(() => {
  const root = document.getElementById('load'), cv = root && root.querySelector('canvas');
  if (!cv) { window.o2dLoad = { set() {}, done() {} }; return; }
  let goal = 0.04, p = 0, last = performance.now(), live = true;
  function paint(now) {
    if (!live) return;
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    p += (goal - p) * (1 - Math.exp(-dt * 7));
    const d = Math.min(2, window.devicePixelRatio || 1), w = innerWidth, h = innerHeight, g = cv.getContext('2d');
    if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); }
    g.setTransform(d, 0, 0, d, 0, 0);
    const bg = g.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, '#1b1f27'); bg.addColorStop(1, '#0c0e12'); g.fillStyle = bg; g.fillRect(0, 0, w, h);
    const fs = Math.min(h * 0.15, w * 0.085), cx = w / 2, cy = h * 0.42;
    g.textAlign = 'left'; g.textBaseline = 'middle'; g.font = `800 ${fs}px system-ui, sans-serif`;
    const a = 'LOCK THE ', b = 'DIFF', wa = g.measureText(a).width, x0 = cx - (wa + g.measureText(b).width) / 2;
    g.fillStyle = '#f2f4f7'; g.fillText(a, x0, cy); g.fillStyle = '#ffc428'; g.fillText(b, x0 + wa, cy);
    const L = Math.min(w * 0.6, 460), bx = cx - L / 2, by = h * 0.68, r = Math.max(11, h * 0.042), x = bx + L * p;
    g.lineCap = 'round'; g.lineWidth = 5; g.strokeStyle = '#2c323d'; g.beginPath(); g.moveTo(bx, by); g.lineTo(bx + L, by); g.stroke();
    g.strokeStyle = '#ffc428'; g.beginPath(); g.moveTo(bx, by); g.lineTo(x, by); g.stroke();
    g.save(); g.translate(x, by - r - 3); g.rotate(L * p / r);                          // the tyre rolls the bar out
    g.fillStyle = '#5a616e'; for (let i = 0; i < 12; i++) { g.rotate(Math.PI / 6); g.fillRect(-r * 0.15, -r * 1.12, r * 0.3, r * 0.3); }
    g.fillStyle = '#2a2e36'; g.strokeStyle = '#6b7382'; g.lineWidth = 1.5; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill(); g.stroke();
    g.fillStyle = '#c9ced6'; g.beginPath(); g.arc(0, 0, r * 0.52, 0, 7); g.fill();
    g.fillStyle = '#15171b'; for (let i = 0; i < 5; i++) { g.rotate(Math.PI * 0.4); g.beginPath(); g.arc(0, -r * 0.31, r * 0.1, 0, 7); g.fill(); }
    g.restore();
    requestAnimationFrame(paint);
  }
  paint(last); requestAnimationFrame(paint);
  window.o2dLoad = {
    set(v) { goal = Math.max(goal, Math.min(1, v)); },
    done() { if (!live || root.classList.contains('out')) return; goal = p = 1; root.classList.add('out'); setTimeout(() => { live = false; root.remove(); }, 450); },
  };
})();
