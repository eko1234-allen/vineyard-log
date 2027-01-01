// Shared pieces for the two 3D views (field3d.js, vine3d.js): random numbers that repeat,
// colours, drawn textures and a render-on-demand stage. Nothing here downloads pictures.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a || 1)); return t * t * (3 - 2 * t); };
export const TAU = Math.PI * 2;
export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export function rng(seed = 1) {
  let s = seed | 0 || 1;
  const r = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  return (a = 1, b) => b === undefined ? r() * a : a + r() * (b - a);
}
// Colour from a list of [position, '#hex'] stops
const cA = new THREE.Color(), cB = new THREE.Color();
export function ramp(stops, x, out = new THREE.Color()) {
  if (x <= stops[0][0]) return out.set(stops[0][1]);
  for (let i = 1; i < stops.length; i++) if (x <= stops[i][0]) {
    const t = (x - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0] || 1);
    return out.copy(cA.set(stops[i - 1][1])).lerp(cB.set(stops[i][1]), t);
  }
  return out.set(stops.at(-1)[1]);
}
export const mix = (a, b, t) => new THREE.Color(a).lerp(new THREE.Color(b), clamp(t));
export const css = c => '#' + c.getHexString();
export const isDark = () => { const t = document.documentElement.dataset.theme; return t ? t === 'dark' : matchMedia('(prefers-color-scheme:dark)').matches; };
export const dayOfYear = iso => { const d = new Date(iso + 'T12:00:00Z'); return Math.round((d - Date.UTC(d.getUTCFullYear(), 0, 1, 12)) / 864e5) + 1; };

export function canvas(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); return c;
}
export function texture(c, { repeat = false, aniso = 4 } = {}) {
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
// Speckled ground in light greys: tint it with the material colour. `rows` draws straight sowing lines.
export function groundTexture(seed, { dots = 5000, lo = 150, hi = 255, base = 218, rows = 0, blade = 0, size = 512, patch = .05 } = {}) {
  const r = rng(seed);
  return texture(canvas(size, size, (g, w, h) => {
    g.fillStyle = `rgb(${base},${base},${base})`; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 60; i++) {   // soft patches, wrapped so the tile has no seam
      const x = r(w), y = r(h), q = r(30, 110), v = r() < .5 ? 0 : 255;
      for (const dx of [-w, 0, w]) for (const dy of [-h, 0, h]) {
        if (x + dx + q < 0 || x + dx - q > w || y + dy + q < 0 || y + dy - q > h) continue;
        const gr = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, q);
        gr.addColorStop(0, `rgba(${v},${v},${v},${patch})`); gr.addColorStop(1, `rgba(${v},${v},${v},0)`);
        g.fillStyle = gr; g.fillRect(x + dx - q, y + dy - q, q * 2, q * 2);
      }
    }
    for (let i = 0; i < dots; i++) {
      const v = Math.round(r(lo, hi)), x = r(w), y = r(h); g.globalAlpha = r(.25, .8);
      if (blade) { g.strokeStyle = `rgb(${v},${v},${v})`; g.lineWidth = r(.8, 1.8); g.beginPath(); g.moveTo(x, y); g.lineTo(x + r(-blade, blade), y + r(-blade, blade)); g.stroke(); }
      else { g.fillStyle = `rgb(${v},${v},${v})`; const q = r(.6, 2.6); g.fillRect(x, y, q, q); }
    }
    g.globalAlpha = 1;
    if (rows) for (let i = 0; i < rows; i++) { g.fillStyle = 'rgba(60,50,40,.13)'; g.fillRect((i + .5) * w / rows - w / rows * .16, 0, w / rows * .32, h); }
  }), { repeat: true, aniso: 8 });
}

// ---------- grape leaf outline: five lobes, two deep side sinuses, an open stem sinus and saw teeth.
// Tip points along +x, stem joins at the origin; about 1 unit long. Returned as [x, y] points.
export function leafOutline(teeth = 1) {
  const half = [[0, 0], [-.13, .1], [-.24, .25], [-.2, .37], [-.08, .47], [.06, .52], [.15, .47], [.21, .34], [.3, .43], [.42, .56], [.55, .56], [.62, .46], [.6, .32], [.56, .19], [.7, .27], [.83, .24], [.93, .12], [1.03, 0]];
  const pts = [];
  for (let i = 0; i < half.length - 1; i++) {
    const [x1, y1] = half[i], [x2, y2] = half[i + 1]; pts.push([x1, y1]);
    if (i < 1 || !teeth) continue;
    const dx = x2 - x1, dy = y2 - y1;
    pts.push([x1 + dx * .5 - dy * .2, y1 + dy * .5 + dx * .2], [x1 + dx * .6, y1 + dy * .6]);
  }
  const top = pts, bot = pts.slice(1).reverse().map(([x, y]) => [x, -y]);
  return [...top, [1.03, 0], ...bot];
}
export function drawLeaf(g, x, y, size, rot, fill, vein) {
  g.save(); g.translate(x, y); g.rotate(rot); g.scale(size, size);
  g.beginPath(); leafOutline(0).forEach(([a, b], i) => i ? g.lineTo(a, b) : g.moveTo(a, b)); g.closePath(); g.fillStyle = fill; g.fill();
  if (vein) { g.strokeStyle = vein; g.lineWidth = .025; g.beginPath(); for (const [a, b] of [[.95, 0], [.5, .48], [.5, -.48], [-.1, .38], [-.1, -.38]]) { g.moveTo(0, 0); g.lineTo(a, b); } g.stroke(); }
  g.restore();
}

// Bare winter canes on a card
export function caneTexture(seed = 9) {
  const r = rng(seed);
  return texture(canvas(256, 256, (g, w, h) => {
    g.lineCap = 'round';
    for (let i = 0; i < 9; i++) {
      let x = w * (i + .5) / 9, y = h; g.strokeStyle = `hsl(${r(20, 32)} ${r(28, 42)}% ${r(30, 46)}%)`; g.lineWidth = r(3, 5); g.beginPath(); g.moveTo(x, y);
      const top = r(0, h * .35), k = r(-.35, .35); while (y > top) { y -= 16; x += k * 14 + r(-4, 4); g.lineTo(x, y); } g.stroke();
    }
  }));
}
// Cover crop clumps on a card, in real colours, by mix
export function coverTexture(kind = 'mix', bloom = 0, seed = 5) {
  const r = rng(seed);
  return texture(canvas(256, 256, (g, w, h) => {
    const grass = kind === 'grass' ? 60 : kind === 'legume' ? 6 : kind === 'brassica' ? 5 : kind === 'resident' ? 34 : 30;
    const leg = kind === 'legume' ? 20 : kind === 'grass' ? 0 : kind === 'brassica' ? 0 : kind === 'resident' ? 6 : 11;
    const bras = kind === 'brassica' ? 11 : kind === 'mix' ? 2 : kind === 'resident' ? 2 : 0;
    g.lineCap = 'round';
    for (let i = 0; i < grass; i++) {
      const u = r(-1, 1), x = w * (.5 + u * .44), top = h * (.04 + .62 * u * u + r(.3)), lean = r(-40, 40), l = r(52, 82);
      g.strokeStyle = `hsl(${r(76, 98)} ${r(10, 22)}% ${l}%)`; g.lineWidth = r(3, 6); g.beginPath(); g.moveTo(x, h); g.quadraticCurveTo(x + lean * .2, (h + top) / 2, x + lean, top); g.stroke();
    }
    for (let i = 0; i < leg; i++) {
      const u = r(-1, 1); let x = w * (.5 + u * .4), y = h; const lean = r(-1.4, 1.4), top = h * (.06 + .55 * u * u + r(.3));
      while (y > top) {
        const nx = x + lean * 6 + r(-3, 3), ny = y - 13; g.strokeStyle = 'hsl(90 10% 60%)'; g.lineWidth = 3; g.beginPath(); g.moveTo(x, y); g.lineTo(nx, ny); g.stroke(); x = nx; y = ny;
        for (const s of [-1, 1]) { g.fillStyle = `hsl(${r(88, 112)} ${r(8, 18)}% ${r(54, 82)}%)`; g.beginPath(); g.ellipse(x + s * 11, y - 3, 12, 5.5, s * -.5, 0, TAU); g.fill(); }
      }
      if (bloom > .2 && r() < bloom) for (let k = 0; k < 4; k++) { g.fillStyle = r() < .5 ? '#e9c4ff' : '#ffffff'; g.beginPath(); g.arc(x + r(-8, 8), y + r(0, 16), 5, 0, TAU); g.fill(); }
    }
    for (let i = 0; i < bras; i++) {
      const x = r(w * .15, w * .85), top = r(14, h * .4), lean = r(-24, 24); g.strokeStyle = 'hsl(88 10% 66%)'; g.lineWidth = 4; g.beginPath(); g.moveTo(x, h); g.lineTo(x + lean, top); g.stroke();
      for (let k = 0; k < 5; k++) { const t = .1 + k * .15, s = k % 2 ? 1 : -1; g.fillStyle = `hsl(${r(84, 104)} ${r(8, 18)}% ${r(56, 80)}%)`; g.beginPath(); g.ellipse(x + lean * t + s * 15, h + (top - h) * t, 19 - k * 2, 8, s * -.6, 0, TAU); g.fill(); }
      if (bloom > .15) for (let k = 0; k < 16 * bloom; k++) { g.fillStyle = r() < .7 ? '#ffe23a' : '#f6c914'; g.beginPath(); g.arc(x + lean + r(-13, 13), top + r(-10, 22), 4.5, 0, TAU); g.fill(); }
    }
  }));
}

// ---------- stage: renderer, camera and orbit controls that draw only when something changes
export function stage(el, { fov = 42, near = .5, far = 4000, shadows = 2048, tone = 1, zoomPlane = 'facing', fine = 0 } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
  renderer.toneMapping = fine ? THREE.ACESFilmicToneMapping : THREE.LinearToneMapping; renderer.toneMappingExposure = tone;
  renderer.shadowMap.enabled = shadows > 0; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = true;
  const cv = renderer.domElement; cv.style.cssText = 'display:block;touch-action:none;cursor:grab;outline:none';
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  el.append(cv);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(fov, 1, near, far), controls = new OrbitControls(camera, cv);
  controls.enableDamping = false; controls.zoomToCursor = false;
  const overlay = document.createElement('div'); overlay.className = 'v3-over'; el.append(overlay);
  let raf = 0, dead = false, tween = null, zoom = null; const before = [], after = [];
  // While the view moves on a slow computer, draw fewer pixels; go back to sharp once it stops.
  const sharp = renderer.getPixelRatio(); let moving = sharp, lastDraw = 0, slow = 0, rest = 0, busy = false;
  const pace = now => {
    const gap = now - lastDraw; lastDraw = now; if (gap > 250 && !busy) { slow = 0; return; }
    slow = gap > 60 ? slow + 2 : gap > 24 ? slow + 1 : Math.max(0, slow - 1);
    if (slow >= 4 && moving > 1) { moving = Math.max(1, moving * .7); slow = 0; }
    if (renderer.getPixelRatio() !== moving) renderer.setPixelRatio(moving);
    clearTimeout(rest); if (moving !== sharp) rest = setTimeout(() => { if (dead) return; renderer.setPixelRatio(sharp); lastDraw = 0; ask(); }, 220);
  };
  // ---------- the still picture. While the view moves it is drawn once a frame; when it rests, many slightly different
  // drawings are averaged: the camera shifted by part of a pixel, the sun moved within its disc, light sent from every part
  // of the sky. That gives soft shadows, shade under plants and clean thin wires. `st.refine` = { sample(i, n), end() }.
  let still = null, stillT = 0, stillRaf = 0; const buf = fine ? { live: null, one: null, sum: null } : null, quad = fine ? new THREE.Mesh(new THREE.PlaneGeometry(2, 2)) : null, quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), size = new THREE.Vector2();
  const VS = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';
  const addM = fine && new THREE.ShaderMaterial({ uniforms: { t: { value: null }, a: { value: 1 } }, vertexShader: VS, fragmentShader: 'uniform sampler2D t; uniform float a; varying vec2 vUv; void main() { gl_FragColor = vec4(min(texture2D(t, vUv).rgb, vec3(8.)), a); }', transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.ZeroFactor });
  const showM = fine && new THREE.ShaderMaterial({ uniforms: { a: { value: null }, b: { value: null }, k: { value: 0 } }, vertexShader: VS, fragmentShader: 'uniform sampler2D a, b; uniform float k; varying vec2 vUv; void main() { gl_FragColor = vec4(mix(texture2D(a, vUv).rgb, texture2D(b, vUv).rgb, k), 1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n }', depthTest: false, depthWrite: false });
  if (quad) quad.frustumCulled = false;
  const fit = () => { renderer.getDrawingBufferSize(size); for (const k in buf) { const t = buf[k]; if (t && t.width === size.x && t.height === size.y) continue; t?.dispose(); buf[k] = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: k === 'live' ? 4 : 0, depthBuffer: k !== 'sum' }); } };
  const pass = (m, to) => { quad.material = m; renderer.setRenderTarget(to); renderer.autoClear = false; renderer.render(quad, quadCam); renderer.autoClear = true; renderer.setRenderTarget(null); };
  const present = k => { showM.uniforms.a.value = buf.live.texture; showM.uniforms.b.value = buf.sum.texture; showM.uniforms.k.value = k; pass(showM, null); };
  const paintLive = () => { if (!fine) return renderer.render(scene, camera); fit(); renderer.setRenderTarget(buf.live); renderer.render(scene, camera); renderer.setRenderTarget(null); present(0); };
  const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
  const endStill = () => { clearTimeout(stillT); cancelAnimationFrame(stillRaf); if (!still) return; still = null; st.refine?.end(); };
  const stepStill = () => {
    if (dead || !still || !st.visible || document.hidden) return endStill(); const i = still.i, n = still.n, t0 = performance.now();
    st.refine.sample(i, n); camera.setViewOffset(size.x, size.y, halton(i + 1, 2) - .5, halton(i + 1, 3) - .5, size.x, size.y);
    renderer.setRenderTarget(buf.one); renderer.render(scene, camera); camera.clearViewOffset(); addM.uniforms.t.value = buf.one.texture; addM.uniforms.a.value = 1 / (i + 1); pass(addM, buf.sum); still.i++;
    if (i % 2 && i > 6) present(smooth(6, Math.max(14, n * .55), i));   // cross over slowly, so nothing jumps
    still.ms += performance.now() - t0; if (still.i >= n) { present(1); st.stillDone = true; return endStill(); }
    if (still.i === 4 && performance.now() - still.t0 > 1800) return endStill();   // too slow a computer: keep the quick picture
    stillRaf = requestAnimationFrame(stepStill);
  };
  const startStill = () => { if (dead || !st.refine || still || busy || !st.visible || tween || zoom) return; fit(); still = { i: 0, n: fine, ms: 0, t0: performance.now() }; stepStill(); };
  const draw = now => {
    raf = 0; if (dead) return; endStill(); st.stillDone = false; pace(now);
    let again = false;
    if (zoom) {   // glide toward the wanted distance, holding the spot under the pointer still
      const d = camera.position.distanceTo(controls.target), step = 1 - Math.exp(-Math.min(150, now - (zoom.at || now - 16)) / 55), k = Math.abs(Math.log(zoom.want / d)) < .004 ? zoom.want / d : Math.pow(zoom.want / d, step);
      zoom.at = now; for (const v of [camera.position, controls.target]) v.sub(zoom.p).multiplyScalar(k).add(zoom.p);
      if (Math.abs(zoom.want / d / k - 1) < 1e-6) zoom = null; else again = true;
      controls.update();
    }
    if (tween) {
      const k = clamp((now - tween.t0) / tween.ms), e = k < .5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
      controls.target.lerpVectors(tween.fromT, tween.toT, e); camera.position.lerpVectors(tween.fromP, tween.toP, e); camera.lookAt(controls.target);
      if (k >= 1) { tween = null; controls.enabled = true; controls.update(); } else again = true;
    }
    for (const f of before) if (f(now)) again = true;
    paintLive();
    for (const f of after) f();
    busy = again; if (again) ask(); else if (fine && st.refine) stillT = setTimeout(startStill, renderer.getPixelRatio() === sharp ? 320 : 700);
  };
  const ask = () => { endStill(); if (!raf && !dead) raf = requestAnimationFrame(draw); };
  controls.addEventListener('change', ask);
  // Our own wheel and trackpad zoom. The built-in one halves its speed on sharp (Retina) screens and ignores Safari's trackpad pinch.
  const ray = new THREE.Raycaster(), look = V();
  const zoomBy = (f, e) => {
    if (tween) { tween = null; controls.enabled = true; }
    const d = camera.position.distanceTo(controls.target), want = clamp((zoom?.want || d) * f, controls.minDistance, controls.maxDistance), p = controls.target.clone();
    if (want < d) {   // zooming in heads for the pointer; zooming out backs straight away
      const b = cv.getBoundingClientRect(); camera.updateMatrixWorld();
      ray.setFromCamera(new THREE.Vector2((e.clientX - b.left) / b.width * 2 - 1, 1 - (e.clientY - b.top) / b.height * 2), camera);
      const up = zoomPlane === 'ground' ? V(0, 1, 0) : camera.getWorldDirection(look), hit = st.ground ? st.ground(ray.ray) : ray.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(up, zoomPlane === 'ground' ? V(0, 2.2, 0) : controls.target), V());
      if (hit) p.add(hit.sub(controls.target).clampLength(0, d * .8));
    }
    zoom = { want, p, at: zoom?.at }; ask();
  };
  const opt = { capture: true, passive: false };
  el.addEventListener('wheel', e => {
    if (e.target !== cv) return; e.preventDefault(); e.stopPropagation();
    const px = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
    zoomBy(Math.exp(clamp(px * (e.ctrlKey ? .012 : .0022), -.5, .5)), e);
  }, opt);
  let pinch = 1;
  for (const n of ['gesturestart', 'gesturechange', 'gestureend']) cv.addEventListener(n, e => {   // Safari on a Mac; phones pinch through the touch controls
    e.preventDefault(); if (navigator.maxTouchPoints > 0) return;
    if (n === 'gesturestart') pinch = 1; else if (e.scale > 0) { zoomBy(Math.pow(pinch / e.scale, 1.3), e); pinch = e.scale; }
  }, opt);
  cv.addEventListener('pointerdown', () => { zoom = null; });
  const resize = () => {
    const w = el.clientWidth, h = el.clientHeight; if (!w || !h) return;
    renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); ask();
  };
  const ro = new ResizeObserver(resize); ro.observe(el); resize();
  const seen = new IntersectionObserver(es => { st.visible = es.at(-1).isIntersecting; if (st.visible) ask(); }); seen.observe(el);
  // Tap (not drag) handler: gets normalized device coordinates
  let down = null;
  const tap = fn => {
    cv.addEventListener('pointerdown', e => { down = e.isPrimary ? [e.clientX, e.clientY, performance.now()] : null; });
    cv.addEventListener('pointerup', e => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 8 || performance.now() - down[2] > 600) return; down = null;
      const r = cv.getBoundingClientRect(); fn(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2));
    });
  };
  const project = p => { const v = p.clone().project(camera); return { x: (v.x + 1) / 2 * el.clientWidth, y: (1 - v.y) / 2 * el.clientHeight, on: v.z < 1 && Math.abs(v.x) < 1.02 && Math.abs(v.y) < 1.02 }; };
  const moveTo = (pos, target, ms = 900) => {
    zoom = null;
    if (!ms || matchMedia('(prefers-reduced-motion:reduce)').matches) { tween = null; controls.enabled = true; camera.position.copy(pos); controls.target.copy(target); controls.update(); return ask(); }
    controls.enabled = false; tween = { t0: performance.now(), ms, fromP: camera.position.clone(), toP: pos.clone(), fromT: controls.target.clone(), toT: target.clone() }; ask();
  };
  const themeWatch = [], mq = matchMedia('(prefers-color-scheme:dark)'), onTheme = () => { themeWatch.forEach(f => f(isDark())); ask(); };
  mq.addEventListener('change', onTheme);
  const mo = new MutationObserver(onTheme); mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  const st = {
    visible: true, el, renderer, scene, camera, controls, overlay, ask, resize, tap, project, moveTo, before, after, onTheme: f => { themeWatch.push(f); f(isDark()); },
    get slow() { return moving < sharp; },
    shadows() { renderer.shadowMap.needsUpdate = true; },
    dispose() {
      endStill(); dead = true; if (buf) { for (const k in buf) buf[k]?.dispose(); quad.geometry.dispose(); addM.dispose(); showM.dispose(); } cancelAnimationFrame(raf); clearTimeout(rest); ro.disconnect(); seen.disconnect(); mo.disconnect(); mq.removeEventListener('change', onTheme); controls.dispose();
      free(scene); renderer.dispose(); renderer.forceContextLoss?.(); cv.remove(); overlay.remove();
    },
  };
  return st;
}
export function free(root, keep = new Set()) {
  root.traverse(o => {
    if (o.geometry && !keep.has(o.geometry)) o.geometry.dispose();
    for (const m of [].concat(o.material || [])) { if (keep.has(m)) continue; for (const k in m) if (m[k]?.isTexture && !keep.has(m[k])) m[k].dispose(); m.dispose(); }
    if (o.isInstancedMesh) o.dispose();
    o.shadow?.map?.dispose();
  });
}
// Where the sun sits in mid-afternoon on a date: low and long-shadowed in winter, high in summer. x east, z south.
export function sunAt(iso, lat = 38.7, hourAngle = 32) {
  const R = Math.PI / 180, dec = -23.44 * Math.cos(TAU * (dayOfYear(iso) + 10) / 365) * R, H = hourAngle * R, p = lat * R;
  const el = Math.asin(Math.sin(p) * Math.sin(dec) + Math.cos(p) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(p) - Math.tan(dec) * Math.cos(p));  // from south, west positive
  return { dir: V(-Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)), el: el / R };
}
// Rounded shading for blobs built from separate triangles
export function roundNormals(g, x = 0, y = 0, z = 0) {
  const p = g.attributes.position, n = new Float32Array(p.count * 3), v = V();
  g.computeVertexNormals(); const f = g.attributes.normal;
  for (let i = 0; i < p.count; i++) { v.set(p.getX(i) - x, p.getY(i) - y, p.getZ(i) - z).normalize().multiplyScalar(4).add(cN.fromBufferAttribute(f, i)).normalize(); n.set([v.x, v.y, v.z], i * 3); }
  g.setAttribute('normal', new THREE.BufferAttribute(n, 3)); return g;
}
const cN = new THREE.Vector3();
// Plant cards are seen from both sides; keep their own light direction instead of flipping it on the back
export const bothSides = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0')); };
// Vertex-coloured copy of a geometry, so parts can be merged into one mesh
export function paint(geo, color, shade) {
  const g = geo.index ? geo.toNonIndexed() : geo, p = g.attributes.position, c = new Float32Array(p.count * 3), k = new THREE.Color(color), q = new THREE.Color();
  for (let i = 0; i < p.count; i++) { q.copy(k); if (shade) q.multiplyScalar(shade(p.getX(i), p.getY(i), p.getZ(i))); c.set([q.r, q.g, q.b], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.deleteAttribute('uv'); return g;
}
export function merge(list) {
  let n = 0; for (const g of list) n += g.attributes.position.count;
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'color']) {
    const a = new Float32Array(n * 3); let o = 0;
    for (const g of list) { const s = g.attributes[name]; if (s) a.set(s.array, o); else if (name === 'color') a.fill(1, o, o + g.attributes.position.count * 3); o += g.attributes.position.count * 3; }
    out.setAttribute(name, new THREE.BufferAttribute(a, 3));
  }
  list.forEach(g => g.dispose()); return out;
}

// ---------- a sky with soft clouds. Colours follow the season's sun and the light or dark theme.
export function skyDome(radius) {
  const u = { top: { value: new THREE.Color('#4f86c6') }, low: { value: new THREE.Color('#dfe8e2') }, sunDir: { value: V(0, 1, 0) }, sunCol: { value: new THREE.Color('#fff1d6') }, cloud: { value: .5 }, gain: { value: 1 } };
  const m = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 24), new THREE.ShaderMaterial({ uniforms: u, side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `uniform vec3 top, low, sunDir, sunCol; uniform float cloud, gain; varying vec3 vDir;
      float h2(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float ns(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
      float fbm(vec2 p) { float s = 0., a = .5; for (int i = 0; i < 6; i++) { s += a * ns(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= .5; } return s; }
      void main() {
        vec3 d = normalize(vDir); float y = max(d.y, 0.); vec3 c = mix(low, top, pow(smoothstep(0., .75, y), .6));
        float s = max(dot(d, sunDir), 0.); c += sunCol * (.22 * pow(s, 8.) + .5 * pow(s, 90.));
        if (d.y > .015) { vec2 p = d.xz / (d.y + .16) * 1.15; float q = fbm(p + fbm(p * .7) * .8), k = smoothstep(1. - cloud - .12, 1. - cloud + .3, q) * smoothstep(.015, .2, d.y);
          float lit = clamp(.62 + (fbm(p + sunDir.xz * .22) - q) * -1.7 + .2 * s, .45, 1.15); c = mix(c, mix(low, vec3(1.), .55) * lit, k * .86); }
        gl_FragColor = vec4(c * gain, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` }));
  m.renderOrder = -10; m.frustumCulled = false; m.userData.u = u; return m;
}
