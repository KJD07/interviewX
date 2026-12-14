// Deterministic animation helpers shared by the marketing films.
// Every film defines seek(t): it sets every element for time t (seconds),
// so render.js can step through frames at any rate and get the same result.
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const P = (t, a, b) => clamp((t - a) / (b - a));
const L = (a, b, e) => a + (b - a) * e;
const eo = (e) => 1 - Math.pow(1 - e, 3);
const eio = (e) => (e < 0.5 ? 4 * e * e * e : 1 - Math.pow(-2 * e + 2, 3) / 2);
const back = (e) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(e - 1, 3) + c1 * Math.pow(e - 1, 2); };
// A damped spring that settles on 1, like the site's framer-motion springs.
const spr = (e) => (e <= 0 ? 0 : e >= 1 ? 1 : 1 - Math.exp(-6 * e) * Math.cos(10 * e));
const $ = (id) => document.getElementById(id);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function tf(el, { o = 1, x = 0, y = 0, s = 1, r = 0, rx = 0, ry = 0 } = {}) {
  el.style.opacity = o;
  el.style.transform = `perspective(1600px) translate(${x}px,${y}px) rotateX(${rx}deg) rotateY(${ry}deg) rotate(${r}deg) scale(${s})`;
}
// A scene is shown between tin and tout with a short fade at each end.
function scene(el, t, tin, tout, { fin = 0.35, fout = 0.35 } = {}) {
  const on = t >= tin && t < tout;
  el.style.display = on ? "block" : "none";
  if (on) el.style.opacity = Math.min(P(t, tin, tin + fin), 1 - P(t, tout - fout, tout));
  return on;
}
function rise(el, t, t0, d = 0.6, dy = 44, r = 0) { const e = eo(P(t, t0, t0 + d)); tf(el, { o: e, y: (1 - e) * dy, r }); }
function pop(el, t, t0, d = 0.5, r = 0) { const e = back(P(t, t0, t0 + d)); tf(el, { o: clamp(e * 1.6), s: L(0.55, 1, e), r }); }
// The site's card entrance: swings in on the Y axis from the right.
function flip(el, t, t0, d = 1, r = 0) { const e = spr(P(t, t0, t0 + d)); tf(el, { o: clamp(P(t, t0, t0 + 0.35)), x: (1 - e) * 120, ry: (1 - e) * -55, r }); }
function typeIn(el, t, t0, cps = 28) {
  const full = el.dataset.text ?? (el.dataset.text = el.textContent);
  const n = Math.floor(clamp((t - t0) * cps, 0, full.length));
  el.textContent = full.slice(0, n);
}
function count(el, t, t0, d, to, fmt = (v) => Math.round(v)) { el.textContent = fmt(to * eo(P(t, t0, t0 + d))); }
function fill(el, t, t0, d, v) { el.style.transform = `scaleX(${v * eio(P(t, t0, t0 + d))})`; }
function ring(svg, t, t0, d, v) {
  const c = svg.querySelector(".fill"), r = c.r.baseVal.value, len = 2 * Math.PI * r;
  c.style.strokeDasharray = len; c.style.strokeDashoffset = len * (1 - v * eio(P(t, t0, t0 + d)));
}
function wave(el, t, on = 1) {
  $$("i", el).forEach((b, i) => { const h = 14 + on * 70 * Math.abs(Math.sin(t * 7 + i * 0.9) * Math.sin(t * 3.1 + i * 0.37)); b.style.height = h + "px"; });
}
// Moves the cursor along [x, y, time] points.
function cursor(el, t, pts) {
  let [x, y] = pts[0];
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0, t0] = pts[i], [x1, y1, t1] = pts[i + 1];
    if (t >= t0) { const e = eio(P(t, t0, t1)); x = L(x0, x1, e); y = L(y0, y1, e); }
  }
  el.style.left = x + "px"; el.style.top = y + "px";
}
// A click: a quick press on the target.
function press(el, t, t0) { const e = P(t, t0, t0 + 0.25); const k = e > 0 && e < 1 ? 1 - Math.sin(e * Math.PI) * 0.06 : 1; el.style.scale = k; }
function tabs(root, active) { $$(".tab", root).forEach((b, i) => b.classList.toggle("on", i === active)); }
