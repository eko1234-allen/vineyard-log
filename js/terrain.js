// The real shape of the ground. Heights come from the owner's setup file (USGS 1 m survey) or, without it,
// from the free worldwide elevation tiles. Everything in the 3D view asks this file how high the ground is.
//
//   const doc = await loadTerrain({ store, center: [lat, lon], save });   // null when there is nothing to use
//   const T = makeTerrain(doc, { toLL, C, base });   T.at(x, z) -> feet;  T.drape(outline, lift) -> geometry lying on it
//
// Units are feet, x east and z south, 0 is the average height of the blocks.
import * as THREE from 'three';
import { clamp, lerp, V } from './kit3d.js?v=2026122701';

const FT_M = 3.28084;
const decode = g => { const s = atob(g.data), b = new Uint8Array(s.length); for (let i = 0; i < b.length; i++) b[i] = s.charCodeAt(i); return { n: g.n, k: g.scale, box: g.box, v: new Int16Array(b.buffer) }; };
const encode = v => { const b = new Uint8Array(new Int16Array(v).buffer); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
// Height in meters at a place, or null outside the grid. Rows run north to south, values sit in the middle of their squares.
function sample(g, la, lo) {
  const [s, w, n, e] = g.box, y = (n - la) / (n - s) * g.n - .5, x = (lo - w) / (e - w) * g.n - .5; if (x < 0 || y < 0 || x > g.n - 1 || y > g.n - 1) return null;
  const i = Math.min(g.n - 2, Math.floor(y)), j = Math.min(g.n - 2, Math.floor(x)), a = i * g.n + j; return lerp(lerp(g.v[a], g.v[a + 1], x - j), lerp(g.v[a + g.n], g.v[a + g.n + 1], x - j), y - i) / g.k;
}
const covers = (doc, [la, lo]) => { const b = doc?.near?.box; return !!b && la > b[0] && la < b[2] && lo > b[1] && lo < b[3]; };

export async function loadTerrain({ store, center, save = false }) {
  if (center?.[0] == null) return null;
  try { const d = await store.doc('terrain'); if (covers(d, center)) return d; } catch (e) { console.warn('No saved ground heights', e); }
  try { const d = await fromTiles(center); if (save) store.saveDoc('terrain', d).catch(() => {}); return d; } catch (e) { console.warn('Ground heights could not be loaded, drawing it flat', e); return null; }
}
// Nine picture tiles around the vineyard; each pixel's colour is a height
async function fromTiles([la, lo], z = 14) {
  const N = 2 ** z, rad = Math.PI / 180, fx = (lo + 180) / 360 * N, fy = (1 - Math.asinh(Math.tan(la * rad)) / Math.PI) / 2 * N, x0 = Math.floor(fx) - 1, y0 = Math.floor(fy) - 1, c = document.createElement('canvas'); c.width = c.height = 768; const g = c.getContext('2d', { willReadFrequently: true });
  await Promise.all(Array.from({ length: 9 }, (_, i) => new Promise((ok, no) => { const im = new Image(), t = setTimeout(() => no(new Error('slow')), 12000); im.crossOrigin = 'anonymous'; im.onload = () => { clearTimeout(t); g.drawImage(im, i % 3 * 256, Math.floor(i / 3) * 256); ok(); }; im.onerror = () => { clearTimeout(t); no(new Error('no tile')); }; im.src = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x0 + i % 3}/${y0 + Math.floor(i / 3)}.png`; })));
  const px = g.getImageData(0, 0, 768, 768).data, at = (x, y) => { const i = Math.floor(y), j = Math.floor(x), h = (a, b) => { const k = (clamp(a, 0, 767) * 768 + clamp(b, 0, 767)) * 4; return px[k] * 256 + px[k + 1] + px[k + 2] / 256 - 32768; }; return lerp(lerp(h(i, j), h(i, j + 1), x - j), lerp(h(i + 1, j), h(i + 1, j + 1), x - j), y - i); };
  const grid = (half, n, scale) => { const my = half / 110990, mx = half / (111320 * Math.cos(la * rad)), v = []; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const a = la + my * (1 - (i + .5) * 2 / n), o = lo + mx * ((j + .5) * 2 / n - 1); v.push(Math.round(at(((o + 180) / 360 * N - x0) * 256 - .5, ((1 - Math.asinh(Math.tan(a * rad)) / Math.PI) / 2 * N - y0) * 256 - .5) * scale)); } return { n, scale, box: [la - my, lo - mx, la + my, lo + mx], data: encode(v) }; };
  return { v: 1, source: 'AWS terrain tiles (USGS 10 m)', near: grid(420, 120, 20), far: grid(1850, 100, 5) };
}

// ---------- the ground as one sheet: small squares around the blocks, growing larger toward the hills
export function makeTerrain(doc, { toLL, C, blocks = [], shade, phone = false }) {
  const near = doc && decode(doc.near), far = doc && decode(doc.far), S = phone ? 12 : 9, K = Math.round(820 / S), G = 1.1, reach = doc ? 12800 : 4200, OUT = Math.ceil(Math.log(1 + reach * (G - 1) / S / G) / Math.log(G)), M = K + OUT, N = 2 * M + 1;
  const line = k => { const a = Math.abs(k); return Math.sign(k) * (a <= K ? a * S : K * S + S * G * (G ** (a - K) - 1) / (G - 1)); }, L = Float64Array.from({ length: N }, (_, i) => line(i - M)), end = L[N - 1];
  const cell = v => { const a = Math.abs(v), k = a <= K * S ? a / S : K + Math.log(1 + (a - K * S) * (G - 1) / S / G) / Math.log(G); let i = Math.floor(M + Math.sign(v) * k); i = clamp(i, 0, N - 2); if (L[i] > v && i) i--; else if (L[i + 1] < v && i < N - 2) i++; return i; };
  const meters = (x, z) => { const [la, lo] = toLL(x, z), a = sample(near, la, lo), b = sample(far, la, lo); if (a == null) return b; if (b == null) return a; const [s, w, n, e] = near.box, edge = Math.min((la - s) / (n - s), (n - la) / (n - s), (lo - w) / (e - w), (e - lo) / (e - w)); return lerp(b, a, clamp(edge / .08)); };
  const H = new Float32Array(N * N); let y0 = 0;
  if (doc) {
    let s = 0, n = 0; for (const P of blocks) for (const [x, z] of P) { const m = meters(x, z); if (m != null) { s += m; n++; } } y0 = n ? s / n : meters(C.x, C.z) || 0; let last = 0;
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) { const x = C.x + L[j], z = C.z + L[i]; let m = meters(x, z); if (m == null) { for (let f = .97; m == null && f > .1; f *= .94) m = meters(C.x + L[j] * f, C.z + L[i] * f); if (m == null) m = last; } last = m; H[i * N + j] = (m - y0) * FT_M; }
  }
  // Exactly the height of the drawn triangle, so things rest on the ground instead of near it
  const at = (x, z) => { x -= C.x; z -= C.z; const j = cell(x), i = cell(z), u = clamp((x - L[j]) / (L[j + 1] - L[j])), v = clamp((z - L[i]) / (L[i + 1] - L[i])), a = i * N + j, h = H[a], r = H[a + 1], d = H[a + N], q = H[a + N + 1]; return u + v <= 1 ? h + (r - h) * u + (d - h) * v : q + (d - q) * (1 - u) + (r - q) * (1 - v); };
  const normal = (x, z, out = V()) => { const e = 7; return out.set(at(x - e, z) - at(x + e, z), 2 * e, at(x, z - e) - at(x, z + e)).normalize(); };

  function sheet() {
    const p = new Float32Array(N * N * 3), n = new Float32Array(N * N * 3), uv = new Float32Array(N * N * 2), c = new Float32Array(N * N * 3), idx = new Uint32Array((N - 1) * (N - 1) * 6), q = V(), k = new THREE.Color(); let t = 0;
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const a = i * N + j, x = C.x + L[j], z = C.z + L[i], i0 = Math.max(0, i - 1), i1 = Math.min(N - 1, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(N - 1, j + 1);
      p.set([x, H[a], z], a * 3); uv.set([x / 100, -z / 100], a * 2); q.set(-(H[i * N + j1] - H[i * N + j0]) / (L[j1] - L[j0]), 1, -(H[i1 * N + j] - H[i0 * N + j]) / (L[i1] - L[i0])).normalize(); n.set([q.x, q.y, q.z], a * 3);
      k.setRGB(1, 1, 1); shade?.(k, x, z, H[a], q.y); c.set([k.r, k.g, k.b], a * 3);
      if (i < N - 1 && j < N - 1) { idx.set([a, a + N, a + 1, a + 1, a + N, a + N + 1], t); t += 6; }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.BufferAttribute(n, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1)); return g;
  }

  // ---------- anything painted on the ground: the outline is cut along the same triangles, so it never sinks in or floats
  const cut = (P, ax, az, bx, bz) => { const out = []; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length], a = (bx - ax) * (p[1] - az) - (bz - az) * (p[0] - ax), b = (bx - ax) * (q[1] - az) - (bz - az) * (q[0] - ax); if (a >= 0) out.push(p); if ((a >= 0) !== (b >= 0)) { const t = a / (a - b); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); } } return out; };
  function drapeAll(list, lift, { scale = 1 / 24, tint = null } = {}) {   // list: [{ P, tint(x, z) -> alpha }]
    const pos = [], nor = [], uv = [], col = [], nn = V();
    for (const { P, a: alpha = tint } of list) {
      const X = P.map(p => p[0] - C.x), Z = P.map(p => p[1] - C.z), R = P.map((p, i) => [X[i], Z[i]]), j0 = cell(Math.min(...X)), j1 = cell(Math.max(...X)), i0 = cell(Math.min(...Z)), i1 = cell(Math.max(...Z)), convex = P.length < 5;
      for (let i = i0; i <= i1; i++) {
        const z0 = L[i], z1 = L[i + 1], band = cut(cut(R, 0, z0, 1, z0), 1, z1, 0, z1); if (band.length < 3) continue;
        for (let j = j0; j <= j1; j++) {
          const x0 = L[j], x1 = L[j + 1], sq = cut(cut(band, x0, 1, x0, 0), x1, 0, x1, 1); if (sq.length < 3) continue;
          for (const low of [true, false]) {
            const T = low ? cut(sq, x1, z0, x0, z1) : cut(sq, x0, z1, x1, z0); if (T.length < 3) continue;
            const tri = T.length === 3 || convex ? Array.from({ length: T.length - 2 }, (_, k) => [0, k + 1, k + 2]) : THREE.ShapeUtils.triangulateShape(T.map(([x, z]) => new THREE.Vector2(x, z)), []);
            for (const f of tri) { let [a, b, c] = f.map(k => T[k]); const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); if (Math.abs(area) < 1e-4) continue; if (area > 0) [b, c] = [c, b];
              for (const [x, z] of [a, b, c]) { const wx = x + C.x, wz = z + C.z; pos.push(wx, at(wx, wz) + lift, wz); normal(wx, wz, nn); nor.push(nn.x, nn.y, nn.z); uv.push(wx * scale, -wz * scale); if (alpha) col.push(1, 1, 1, alpha(wx, wz)); } }
          }
        }
      }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); if (col.length) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4)); return g;
  }
  const drape = (P, lift, o) => drapeAll([{ P }], lift, o);
  // Where a line of sight meets the ground (`lift` feet above it), or null
  function hit(ray, lift = 0, max = 9000) {
    const p = V(), o = ray.origin, d = ray.direction; let t = 0, was = 0;
    for (let i = 0; i < 400 && t < max; i++) { p.copy(o).addScaledVector(d, t); const gap = p.y - at(p.x, p.z) - lift; if (gap <= .02) { let a = was, b = t; for (let k = 0; k < 14; k++) { const m = (a + b) / 2; p.copy(o).addScaledVector(d, m); if (p.y - at(p.x, p.z) - lift > 0) a = m; else b = m; } return p; } was = t; t += Math.max(.4, gap * .55); if (d.y >= 0 && gap > 1500) return null; }
    return null;
  }
  return { real: !!doc, source: doc?.source || '', at, normal, sheet, drape, drapeAll, hit, end, base: y0 };
}
