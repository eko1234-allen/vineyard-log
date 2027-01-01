// The whole vineyard in 3D, built from the block outlines: rows, vines, posts, wires, grow tubes,
// cover crop, sheep, trees, buildings and roads. The season simulation drives how it looks on a date.
//
//   const f = mountField(el, { blocks, features, terrain, center: [lat, lon], onPick(kind, id) });   // terrain from terrain.js, or null for flat ground
//   f.update({ date, states: { [blockId]: DayState }, layer: null | { risk, grids: { [blockId]: { cells, cellFt } } } });
//   f.setGround({ image, meta });   the real ground from an overhead photo; meta = lat/lon under three corners
//   f.setVines({ [blockId]: { numbers: [[n, ...] per row], info: { n: { off, size } } } });  f.pickVine(blockId, n, { fly });   onPick('vine', blockId, n)
//   f.view('all' | 'top' | 'row' | 'sheep' | blockId); f.select(blockId); f.resize(); f.dispose();
//
// Units are feet: x east, z south, y up. It draws only when something changes, except while sheep are grazing.
import * as THREE from 'three';
import { grow, gritTexture, gritty, sprigTexture, postGeometry, treeGeometry, SPECIES, speciesOf, mountNear, keepFull, hash } from './near.js?v=2027010101';
import { makeTerrain } from './terrain.js?v=2027010101';
import { clamp, lerp, smooth, V, TAU, rng, ramp, mix, isDark, dayOfYear, canvas, texture, groundTexture, caneTexture, coverTexture, stage, free, sunAt, skyDome, paint, merge, roundNormals, bothSides } from './kit3d.js?v=2027010101';

const FT = 364567;   // feet in one degree of latitude
const POST = 20, ROW_INSET = 6;
const RISK = [[0, '#3f8a45'], [35, '#8fae3a'], [50, '#e0b12f'], [65, '#d9731e'], [100, '#a3182f']];
export const RISK_RAMP = RISK;
const grape = v => /sangio|noir|cab|merlot|syrah|zin|red|grenache|barbera|nebbiolo|petite/i.test(v || '');

// ---------- shapes
function inside(x, z, P) {
  let on = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, zi] = P[i], [xj, zj] = P[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) on = !on; }
  return on;
}
const areaOf = P => Math.abs(P.reduce((s, [x, z], i) => { const [a, b] = P[(i + 1) % P.length]; return s + x * b - a * z; }, 0) / 2);
const mid = P => { const xs = P.map(p => p[0]), zs = P.map(p => p[1]); return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2]; };
const centroid = P => { let a = 0, x = 0, z = 0; P.forEach(([x1, z1], i) => { const [x2, z2] = P[(i + 1) % P.length], c = x1 * z2 - x2 * z1; a += c; x += (x1 + x2) * c; z += (z1 + z2) * c; }); return a ? [x / (3 * a), z / (3 * a)] : mid(P); };
// Rows across a block: straight lines along the heading, cut where they meet the outline
function rowsIn(P, headingDeg, spacing, count) {
  const h = (headingDeg || 0) * Math.PI / 180, d = [Math.sin(h), -Math.cos(h)], n = [-d[1], d[0]];
  const off = P.map(([x, z]) => x * n[0] + z * n[1]), lo = Math.min(...off), hi = Math.max(...off);
  if (count > 1) spacing = (hi - lo - 4) / count;
  const N = Math.max(1, Math.floor((hi - lo - 2) / spacing)), start = (lo + hi) / 2 - (N - 1) * spacing / 2, rows = [];
  for (let i = 0; i < N; i++) {
    const s = start + i * spacing, hits = [];
    P.forEach((a, k) => { const b = P[(k + 1) % P.length], sa = off[k] - s, sb = off[(k + 1) % P.length] - s; if ((sa > 0) !== (sb > 0)) { const t = sa / (sa - sb), x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t; hits.push(x * d[0] + z * d[1]); } });
    hits.sort((a, b) => a - b);
    for (let k = 0; k + 1 < hits.length; k += 2) if (hits[k + 1] - hits[k] > 18) rows.push({ i, s, a: hits[k] + ROW_INSET, b: hits[k + 1] - ROW_INSET });
  }
  return { rows, d, n, spacing, at: (r, t) => [r.s * n[0] + t * d[0], r.s * n[1] + t * d[1]] };
}
// Rows measured from a drone photo: { rows: [{ a, b, first, pitch, n, up, tilted, hung, ground, cover }] }, ends as lat/lon, the rest in feet from end `a`
function rowsFrom(layout, XZ) {
  const E = layout.rows.map(q => [XZ(q.a), XZ(q.b)]), v = E.reduce((t, [a, b]) => [t[0] + b[0] - a[0], t[1] + b[1] - a[1]], [0, 0]), L = Math.hypot(...v) || 1, d = [v[0] / L, v[1] / L], n = [-d[1], d[0]], on = (p, u) => p[0] * u[0] + p[1] * u[1];
  const rows = E.map(([a, b], k) => ({ s: (on(a, n) + on(b, n)) / 2, a: on(a, d), b: on(b, d), m: layout.rows[k] })).sort((p, q) => p.s - q.s).map((q, i) => ({ i, ...q }));
  return { rows, d, n, spacing: rows.length > 1 ? (rows[rows.length - 1].s - rows[0].s) / (rows.length - 1) : 6, at: (r, t) => [r.s * n[0] + t * d[0], r.s * n[1] + t * d[1]], measured: true };
}
// A road as short pieces that overlap a little, each fading out over its last foot or so on both sides
function strips(line, width, fade = 1.6) {
  const pts = new THREE.CatmullRomCurve3(line.map(([x, z]) => V(x, 0, z)), false, 'centripetal').getSpacedPoints(Math.max(2, Math.round(line.reduce((s, p, i) => i ? s + Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) : 0, 0) / 12))), side = pts.map((p, i) => { const q = pts[Math.min(i + 1, pts.length - 1)].clone().sub(pts[Math.max(i - 1, 0)]).normalize(); return [-q.z, q.x]; }), out = [], w = width / 2;
  for (let i = 1; i < pts.length; i++) { const p = pts[i - 1], q = pts[i], [a, b] = side[i - 1], [c, d] = side[i], dx = q.x - p.x, dz = q.z - p.z, L = Math.hypot(dx, dz) || 1, off = (x, z) => ((x - p.x) * -dz + (z - p.z) * dx) / L, at = s => [[p.x + a * s, p.z + b * s], [q.x + c * s, q.z + d * s]];
    for (const [s0, s1] of fade ? [[-w - fade, -w + fade], [-w + fade, w - fade], [w - fade, w + fade]] : [[-w, w]]) { const [k, l] = at(s0), [m, n] = at(s1); out.push({ P: [k, l, n, m], a: fade ? (x, z) => 1 - smooth(w - fade, w + fade, Math.abs(off(x, z))) : null }); } }
  return { pts, list: out };
}
// A low broad-leaved weed (mallow-like), one unit in radius: round leaves on short stalks, taller in the middle
function weedGeometry() {
  const r = rng(63), list = [], c = new THREE.Color();
  for (let i = 0; i < 46; i++) { const a = r(TAU), d = Math.sqrt(r()) * .86, y = lerp(.62, .16, d) * r(.75, 1.2), g = new THREE.CircleGeometry(r(.13, .23), 7), p = g.attributes.position; for (let k = 1; k < p.count; k++) p.setZ(k, .05); g.rotateX(-Math.PI / 2 + r(-.5, .5)).rotateZ(r(-.5, .5)).translate(Math.cos(a) * d, y, Math.sin(a) * d); list.push(paint(g, '#' + c.setHSL(r(.25, .31), .55, r(.13, .23)).getHexString())); }
  return merge(list);
}
// A mound of loose soil with a dark burrow mouth, one unit in radius
function moundGeometry() {
  const g = new THREE.SphereGeometry(1, 14, 7, 0, TAU, 0, Math.PI / 2), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 1 + .14 * Math.sin(x * 9 + z * 5) + .08 * Math.sin(z * 17 + y * 6); p.setXYZ(i, x * k, y * .32 * k, z * k); } g.computeVertexNormals();
  return merge([paint(g, '#a58a68'), paint(new THREE.CircleGeometry(.3, 12).rotateX(-Math.PI / 2 + .5).translate(.2, .345, .42), '#1d1712')]);
}
// Crossed see-through cards, standing on y = 0, one unit tall and wide. Normals point up so they light evenly.
function cards(list) {
  const pos = [], uv = [], nor = [], idx = [];
  for (const { ang = 0, w = 1, h = 1, x = 0, z = 0, y = 0, n } of list) {
    const c = Math.cos(ang) * w / 2, s = Math.sin(ang) * w / 2, k = pos.length / 3, N = n || [0, 1, 0];
    pos.push(x - c, y, z - s, x + c, y, z + s, x + c, y + h, z + s, x - c, y + h, z - s); uv.push(0, 0, 1, 0, 1, 1, 0, 1); for (let i = 0; i < 4; i++) nor.push(...N); idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); return g;
}
// A vine's canopy from a distance: sprigs of leaves turned every way through the hedge, so it has depth from any side
function sprigs(vs) {
  const r = rng(77), pos = [], uv = [], nor = [], idx = [], e = new THREE.Euler(), a = V(), n = V();
  for (let i = 0; i < 46; i++) {
    const t = i / 46, y = 2.75 + 3.6 * t, side = i % 2 ? 1 : -1, c = V(r(-.56, .56) * vs, y + r(-.2, .2), side * r(.05, .62) * (1.1 - .45 * t)), s = r(.62, .85), k = pos.length / 3; e.set(r(-.9, .9), (side > 0 ? 0 : Math.PI) + r(-1, 1), r(TAU), 'YXZ'); n.set(r(-.3, .3), .5 + t * .5, side * .8).normalize();
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { a.set((u - .5) * 2 * s, (v - .5) * 2 * s, 0).applyEuler(e).add(c); pos.push(a.x, a.y, a.z); uv.push(u, v); nor.push(n.x, n.y, n.z); } idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); return g;
}
// Lets one number per block set how tall and wide every plant in it is, without touching each plant
function growable(mat, base = 0, eye, range) {
  mat.userData.grow = { value: new THREE.Vector3(1, 1, 1) };
  const tuft = !base && mat.alphaTest > 0, hook = sh => { if (sh.fragmentShader.includes('<normal_fragment_begin>')) bothSides(sh); if (mat.map) keepFull(sh); sh.uniforms.uGrow = mat.userData.grow; sh.uniforms.uEye = eye; sh.uniforms.uRange = range; sh.vertexShader = 'uniform vec3 uGrow, uEye; uniform vec2 uRange;\n' + sh.vertexShader.replace('#include <begin_vertex>', `vec3 transformed = vec3(position.x * uGrow.x, ${base.toFixed(3)} + (position.y - ${base.toFixed(3)}) * uGrow.y, position.z * uGrow.z);
    if (distance((modelMatrix * instanceMatrix * vec4(0., ${tuft ? '0.' : '3.'}, 0., 1.)).xyz, uEye) < uRange.x) transformed = vec3(0.);`); };
  mat.onBeforeCompile = hook; mat.customProgramCacheKey = () => 'grow' + base + tuft;
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: mat.map, alphaTest: mat.alphaTest, side: THREE.DoubleSide }); depth.onBeforeCompile = hook; depth.customProgramCacheKey = () => 'growd' + base + tuft;
  mat.userData.depth = depth; return mat;
}
function sheepGeometry() {
  const r = rng(12), wool = (x, y, z, sx, sy, sz, det = 6, c = '#efe8d8') => { const g = new THREE.IcosahedronGeometry(1, det), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const a = p.getX(i), b = p.getY(i), q = p.getZ(i), k = 1 + .07 * Math.sin(a * 11 + b * 7) * Math.sin(q * 12 + a * 5) + .045 * Math.sin(b * 17 + q * 9) + (det > 5 ? .05 * Math.abs(Math.sin(a * 15 + 2 * Math.sin(q * 13 + b * 5)) * Math.sin(b * 16 + 2 * Math.sin(a * 11 + q * 7))) : 0); p.setXYZ(i, a * k * sx + x, b * k * sy + y, q * k * sz + z); } roundNormals(g, x, y, z); return paint(g, c, (a, b) => .78 + .24 * clamp((b - .4) / 1.7)); };
  const leg = (x, z) => { const g = new THREE.CylinderGeometry(.13, .11, .75, 7); g.translate(x, .37, z); return paint(g, '#cdbfa8'); }, hoof = (x, z) => { const g = new THREE.CylinderGeometry(.12, .14, .12, 7); g.translate(x, .06, z); return paint(g, '#3b332b'); };
  const body = merge([wool(0, 1.32, 0, 1.28, .8, .78, 15), wool(.75, 1.48, 0, .62, .66, .62), wool(-.85, 1.35, 0, .6, .68, .66), wool(-1.36, 1.2, 0, .16, .26, .16, 1), ...[[.75, .36], [.75, -.36], [-.8, .36], [-.8, -.36]].flatMap(([x, z]) => [leg(x, z), hoof(x, z), wool(x, .72, z, .25, .24, .25, 1)])]);
  const oval = (x, y, z, sx, sy, sz, c, rz = 0) => { const g = new THREE.SphereGeometry(1, 12, 9); g.scale(sx, sy, sz); g.rotateZ(rz); g.translate(x, y, z); return paint(g, c); };
  // Head pivots at the neck: origin there, nose toward +x
  const head = merge([wool(.2, .08, 0, .42, .4, .4), wool(.42, .3, 0, .34, .24, .34, 1), oval(.62, .02, 0, .32, .25, .24, '#d9cab2', -.25), oval(.86, -.06, 0, .13, .13, .15, '#c4ac92', -.25), oval(.98, -.05, .06, .025, .02, .025, '#4a3a30'), oval(.98, -.05, -.06, .025, .02, .025, '#4a3a30'), oval(.7, .13, .19, .045, .05, .04, '#1c1714'), oval(.7, .13, -.19, .045, .05, .04, '#1c1714'), oval(.4, .16, .4, .1, .07, .2, '#d6c4aa'), oval(.4, .16, -.4, .1, .07, .2, '#d6c4aa')]);
  return { body, head };
}
export function sheepMesh(geo, mat) {
  const g = new THREE.Group(), body = new THREE.Mesh(geo.body, mat), head = new THREE.Mesh(geo.head, mat); head.position.set(1.12, 1.62, 0); body.castShadow = head.castShadow = true; g.add(body, head); g.userData.head = head; return g;
}
export { sheepGeometry };

export function mountField(el, { blocks = [], features = [], terrain = null, center, onPick } = {}) {
  const own = blocks.filter(b => b.polygon?.length > 2 && b.status !== 'removed');
  const all = own.flatMap(b => b.polygon), O = center?.[0] != null ? center : all.length ? [all.reduce((s, p) => s + p[0], 0) / all.length, all.reduce((s, p) => s + p[1], 0) / all.length] : [0, 0];
  const kx = FT * Math.cos(O[0] * Math.PI / 180), XZ = ([la, lo]) => [(lo - O[1]) * kx, -(la - O[0]) * FT], toLL = (x, z) => [O[0] - z / FT, O[1] + x / kx];
  const st = stage(el, { fov: 40, near: 1, far: terrain ? 17000 : 6000, tone: 1.05, zoomPlane: 'ground', fine: Math.min(innerWidth, innerHeight) < 600 ? 24 : 44 }), { scene, camera, controls, renderer } = st;
  controls.maxPolarAngle = 1.53; controls.minDistance = 2.5; controls.maxDistance = 1800; controls.screenSpacePanning = false;

  // ---------- light, sky and the land around
  const sun = new THREE.DirectionalLight('#fff3dc', 3), hemi = new THREE.HemisphereLight('#dcebff', '#8d8258', 1.5);
  sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); if (Math.min(innerWidth, innerHeight) < 600) sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -.0006; sun.shadow.normalBias = .5; sun.shadow.intensity = .85; scene.add(sun, sun.target, hemi);
  const sky = skyDome(terrain ? 15500 : 5600); scene.add(sky); st.before.push(() => { sky.position.copy(camera.position); return false; });
  const xs = [], zs = []; own.forEach(b => b.polygon.map(XZ).forEach(([x, z]) => { xs.push(x); zs.push(z); }));
  if (!xs.length) { xs.push(-150, 150); zs.push(-150, 150); }
  const box = { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) }, C = V((box.x0 + box.x1) / 2, 0, (box.z0 + box.z1) / 2), span = Math.max(box.x1 - box.x0, box.z1 - box.z0, 120);
  scene.fog = new THREE.Fog('#dfe8e2', span * 2.2, span * 6); const phone = Math.min(innerWidth, innerHeight) < 600;
  // Thin and thick patches of grass, darker ground under the trees, woods on the hills
  const shadeUnder = features.filter(f => f.kind === 'trees' && f.polygon?.length > 2).map(f => { const P = f.polygon.map(XZ), X = P.map(p => p[0]), Z = P.map(p => p[1]); return { P, x0: Math.min(...X), x1: Math.max(...X), z0: Math.min(...Z), z1: Math.max(...Z) }; });
  const wave = (x, z, f) => { x *= f; z *= f; const i = Math.floor(x), j = Math.floor(z), u = smooth(0, 1, x - i), v = smooth(0, 1, z - j); return lerp(lerp(hash(i, j, 3), hash(i + 1, j, 3), u), lerp(hash(i, j + 1, 3), hash(i + 1, j + 1, 3), u), v); };
  const wooded = (x, z, y) => smooth(25, 110, y) * smooth(.24, .46, wave(x, z, 1 / 420) * .7 + wave(x, z, 1 / 130) * .3);
  const T = makeTerrain(terrain, { toLL, C, phone, blocks: own.map(b => b.polygon.map(XZ)), shade: (c, x, z, y, up) => {
    c.multiplyScalar(.88 + .14 * wave(x, z, 1 / 55) + .12 * wave(x, z, 1 / 210)); if (shadeUnder.some(q => x > q.x0 && x < q.x1 && z > q.z0 && z < q.z1 && inside(x, z, q.P))) { c.r *= .74; c.g *= .66; c.b *= .7; }
    const w = terrain ? wooded(x, z, y) * .85 : 0; if (w) { c.r *= lerp(1, .42, w); c.g *= lerp(1, .52, w); c.b *= lerp(1, .5, w); } if (up < .9) c.multiplyScalar(lerp(.8, 1, clamp((up - .6) / .3)));
  } }), ht = T.at;
  const land = new THREE.Mesh(T.sheet(), new THREE.MeshStandardMaterial({ map: groundTexture(1, { size: 1024, dots: 40000, blade: 7, lo: 170, hi: 255, base: 218, patch: .025 }), vertexColors: true, roughness: 1, polygonOffset: true, polygonOffsetFactor: 3, polygonOffsetUnits: 12 }));
  land.position.y = -.12; land.receiveShadow = true; land.frustumCulled = false; scene.add(land); const gritG = gritTexture('grass', 12), gritS = gritTexture('soil', 11), gritR = gritTexture('gravel', 13); gritty(land.material, gritG, 14, { bump: 1.5 });
  st.ground = r => T.hit(r, 2.2);
  const eye = { value: V(0, 1e6, 0) }, card = { value: new THREE.Vector2(66, 1e9) }, tuftR = { value: new THREE.Vector2(64, 1e9) }, roads = [], solid = [];
  // Rolling hills on the skyline
  const ridge = (R, seed, lift, color) => { const pos = [], idx = [], N = 360; for (let i = 0; i <= N; i++) { const a = i / N * TAU; let h = 190; for (const [f, k] of [[3, 110], [7, 65], [13, 38], [29, 17], [61, 9], [127, 5]]) h += k * Math.sin(a * f + seed * f); pos.push(Math.cos(a) * R, -8, Math.sin(a) * R, Math.cos(a) * (R + 500), Math.max(40, h) + lift, Math.sin(a) * (R + 500)); if (i) { const k = i * 2; idx.push(k - 2, k - 1, k, k - 1, k + 1, k); } } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, fog: false })); m.position.set(C.x, 0, C.z); scene.add(m); return m; };
  const hills = T.real ? null : ridge(3500, 1, 0, '#9db39c'), hills2 = T.real ? null : ridge(4300, 2.3, 170, '#b7c8c6'); let hillTrees = null;
  if (T.real) {   // round oaks and firs dotted over the real hills, far enough away to be simple shapes
    const r = rng(91), all = []; for (let i = 0; i < 40000 && all.length < (phone ? 1500 : 4200); i++) { const a = r(TAU), d = 1100 + 10300 * r() ** 1.3, x = C.x + Math.cos(a) * d, z = C.z + Math.sin(a) * d, y = ht(x, z); if (r() < wooded(x, z, y)) all.push([x, y, z, r(13, 27) * lerp(1, 1.7, d / 11400), d]); }
    const mat = new THREE.MeshStandardMaterial({ color: '#5f7442', roughness: 1 }), m = new THREE.Matrix4(), c = new THREE.Color(), q = new THREE.Quaternion(), blob = det => { const g = new THREE.IcosahedronGeometry(1, det), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 1 + .13 * Math.sin(x * 6 + z * 3) * Math.sin(y * 7 + x * 2) + .06 * Math.sin(z * 13 + y * 9); p.setXYZ(i, x * k, y * k * .8 + .55, z * k); } return roundNormals(g, 0, .55, 0); };
    hillTrees = mat; for (const [L, det] of [[all.filter(t => t[4] < 3200), 2], [all.filter(t => t[4] >= 3200), 0]]) { if (!L.length) continue; const o = new THREE.InstancedMesh(blob(phone ? 0 : det), mat, L.length); L.forEach(([x, y, z, s], i) => { o.setMatrixAt(i, m.compose(V(x, y - 3, z), q.setFromAxisAngle(V(0, 1, 0), i), V(s, s * r(.8, 1.35), s))); o.setColorAt(i, c.setHSL(r(.2, .29), r(.12, .3), r(.42, .72))); }); o.frustumCulled = false; scene.add(o); }
  }

  // ---------- roads, buildings, trees
  const gravel = groundTexture(2, { dots: 16000, lo: 120, hi: 255, base: 205 }), roadM = new THREE.MeshStandardMaterial({ map: gravel, color: '#b3aca2', roughness: 1 }), laneM = new THREE.MeshStandardMaterial({ map: gravel, color: '#c3b28e', roughness: 1 }); gritty(roadM, gritR, 4.5, { bump: 4 }); gritty(laneM, gritR, 4.5, { bump: 3 });
  roadM.vertexColors = laneM.vertexColors = true; roadM.transparent = laneM.transparent = true; for (const m of [roadM, laneM]) Object.assign(m, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  const spots = [], paved = [], tapped = [], floorOf = (geo, mat, order = 0) => { const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; m.renderOrder = order; scene.add(m); return m; };
  const waters = features.filter(f => f.kind === 'water' && f.line?.length > 1).map(f => ({ half: (f.width_ft || 20) / 2, pts: f.line.map(XZ) })), offWater = (x, z) => Math.min(1e9, ...waters.map(w => Math.min(...w.pts.slice(1).map((b, i) => { const a = w.pts[i], dx = b[0] - a[0], dz = b[1] - a[1], t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)); return Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z); })) - w.half));
  // One tree or bush: where it stands, its kind, and how wide its crown is in the aerial photo when known
  const plant = (x, z, kind, r, f, wide) => spots.push({ x, z, y: ht(x, z), kind: speciesOf(kind), a: r(TAU), v: r(), wide: wide || SPECIES[speciesOf(kind)].r * r(.75, 1.2), f });
  const waterM = new THREE.MeshStandardMaterial({ color: '#4d6660', roughness: .12, metalness: .35, transparent: true, opacity: .9 }), stoneM = new THREE.MeshStandardMaterial({ map: gravel, color: '#d8d2c4', roughness: .9 });
  features.forEach((f, k) => {
    if (f.kind === 'road' && f.line?.length > 1) {
      const w = f.width_ft || 12, { pts, list } = strips(f.line.map(XZ), w); floorOf(T.drapeAll(list, .15 + k * .002, { scale: 1 / 20 }), /gravel|drive/i.test(f.name || '') ? roadM : laneM, 1); roads.push({ half: w / 2, pts });
    } else if (f.kind === 'water' && f.line?.length > 1) {   // level from bank to bank, its edges hidden in the banks
      const { pts } = strips(f.line.map(XZ), f.width_ft || 20, 0), pos = [], idx = [], w = (f.width_ft || 20) / 2, ys = pts.map(p => ht(p.x, p.z)); for (let i = ys.length - 2; i >= 0; i--) if (Math.abs(ys[i] - ys[i + 1]) > 1.5) ys[i] = ys[i + 1]; pts.forEach((p, i) => { const q = pts[Math.min(i + 1, pts.length - 1)].clone().sub(pts[Math.max(i - 1, 0)]).normalize(), y = (ys[Math.max(0, i - 2)] + ys[i] + ys[Math.min(ys.length - 1, i + 2)]) / 3 + .45; pos.push(p.x + q.z * w, y, p.z - q.x * w, p.x - q.z * w, y, p.z + q.x * w); if (i) { const j = i * 2; idx.push(j - 2, j - 1, j, j, j - 1, j + 1); } });
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); if (g.attributes.normal.getY(0) < 0) { for (let i = 0; i < idx.length; i += 3) [idx[i], idx[i + 1]] = [idx[i + 1], idx[i]]; g.setIndex(idx); g.computeVertexNormals(); } floorOf(g, waterM);
    } else if (f.kind === 'paving' && f.polygon?.length > 2) {
      const P = f.polygon.map(XZ), soil = f.surface === 'soil', m = f.surface === 'stone' ? stoneM : soil ? gritty(new THREE.MeshStandardMaterial({ map: gravel, color: '#8a6a4c', roughness: 1, polygonOffset: true, polygonOffsetFactor: -.5, polygonOffsetUnits: -1 }), gritS, 5, { bump: 5 }) : gritty(new THREE.MeshStandardMaterial({ map: gravel, color: '#b3aca2', roughness: 1, polygonOffset: true, polygonOffsetFactor: -.5, polygonOffsetUnits: -1 }), gritR, 4.5, { bump: 4 }); floorOf(T.drape(P, .1 + k * .001, { scale: 1 / 20 }), m); paved.push({ P, soil });
    } else if (f.kind === 'pool' && f.polygon?.length > 2) { scene.add(pool(f.polygon.map(XZ))); solid.push(f.polygon.map(XZ)); }
    else if (f.kind === 'tank' && f.polygon?.length > 2) { const P = f.polygon.map(XZ), [x, z] = centroid(P), R = Math.sqrt(areaOf(P) / Math.PI), H = f.height_ft || 9, g = new THREE.Group(), m = new THREE.MeshStandardMaterial({ color: '#7f8f96', roughness: .7 }); for (const q of [new THREE.CylinderGeometry(R, R, H + 1, 32).translate(0, H / 2 - .5, 0), new THREE.ConeGeometry(R * 1.02, R * .3, 32).translate(0, H + R * .15, 0), ...[.25, .5, .75].map(t => new THREE.TorusGeometry(R, .08, 5, 32).rotateX(Math.PI / 2).translate(0, H * t, 0))]) { const o = new THREE.Mesh(q, m); o.castShadow = o.receiveShadow = true; g.add(o); } g.position.set(x, ht(x, z), z); scene.add(g); solid.push(P); }
    else if (f.kind === 'building' && f.polygon?.length > 2) { solid.push(f.polygon.map(XZ)); const g = building(f, f.polygon.map(XZ), k); scene.add(g); tapped.push({ P: f.polygon.map(XZ), f, y: g.position.y + (f.height_ft || 18) }); }
    else if (f.stems?.length) { const r = rng(61 + k * 7); for (const [la, lo, w] of f.stems) plant(...XZ([la, lo]), f.species, r, f, w); }
    else if (f.kind === 'trees' && f.polygon?.length > 2) {
      // A wood: trunks scattered through the outline, water lovers along the creek and oaks up on the bank
      const P = f.polygon.map(XZ), r = rng(31 + k), A = areaOf(P), mix = Object.entries(f.mix || (f.riparian ? { 'white alder': 3, 'valley oak': 4, 'coast live oak': 2, willow: 2, 'bay laurel': 2 } : { [f.species || 'valley oak']: 1 })), n = Math.min(phone ? 70 : 130, Math.max(1, Math.round(A / (f.riparian ? 900 : 1900)))), X = P.map(p => p[0]), Z = P.map(p => p[1]), mine = [];
      for (let t = 0; t < n * 60 && mine.length < n; t++) {
        const x = r(Math.min(...X), Math.max(...X)), z = r(Math.min(...Z), Math.max(...Z)); if (!inside(x, z, P)) continue; const wet = offWater(x, z); if (wet < 3 || mine.some(s => Math.hypot(s[0] - x, s[1] - z) < Math.sqrt(A / n) * .62)) continue; mine.push([x, z]);
        const W = mix.map(([k, w]) => w * (/alder|willow/.test(k) ? (wet < 45 ? 3 : .35) : wet < 30 ? .3 : 1)); let q = r(W.reduce((a, b) => a + b, 0)), i = 0; while (i < W.length - 1 && (q -= W[i]) > 0) i++; plant(x, z, mix[i][0], r, f);
      }
    }
  });
  const gravelBark = groundTexture(14, { size: 256, dots: 2500, blade: 9, lo: 120, base: 200 }), treeMats = [], woods = [], treeFar = { value: new THREE.Vector2(100, 1e9) }, sprig = sprigTexture('tree', 5);
  for (const kind of new Set(spots.map(s => s.kind))) {
    const sp = SPECIES[kind], L = spots.filter(s => s.kind === kind), small = sp.tall < 10, geos = [], per = small ? 40 : 9; L.sort((p, q) => p.z - q.z);
    const m = grow(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, map: sprig, alphaTest: .4, side: THREE.DoubleSide }), eye, treeFar.value, { center: 0 }), barkM = gritty(new THREE.MeshStandardMaterial({ color: sp.bark, roughness: 1, map: gravelBark, side: sp.bare ? THREE.DoubleSide : THREE.FrontSide }), gritS, .35, { bump: 6 }); treeMats.push([m, sp]);
    // Neighbours share one draw, so whole stands that are out of view cost nothing
    for (let from = 0, v = 0; from < L.length; from += per, v = 1 - v) {
      const list = L.slice(from, from + per);
      const geo = geos[v] ||= treeGeometry(kind, 21 + v * 4 + kind.length), a = new THREE.InstancedMesh(geo.far, m, list.length), b = new THREE.InstancedMesh(geo.wood, barkM, list.length), M = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
      list.forEach((s, i) => { s.s = s.wide / geo.r; s.t = lerp(s.s, sp.tall / geo.tall, small ? .35 : .25) * lerp(.9, 1.1, s.v); s.top = geo.tall * s.t; M.compose(V(s.x, s.y - .2, s.z), q.setFromAxisAngle(V(0, 1, 0), s.a), V(s.s, s.t, s.s)); a.setMatrixAt(i, M); b.setMatrixAt(i, M); a.setColorAt(i, c.setHSL(.27 - s.v * .06, .14, .66 + s.v * .16)); });
      a.customDepthMaterial = m.userData.depth; a.castShadow = b.castShadow = a.receiveShadow = b.receiveShadow = true; a.computeBoundingSphere(); b.computeBoundingSphere(); scene.add(a, b); woods.push({ geo, list, far: a, small });
    }
  }
  const onHard = (x, z, pad = 0) => paved.some(q => inside(x, z, q.P)) || roads.some(r => r.pts.some((p, i) => { if (!i) return false; const a = r.pts[i - 1], dx = p.x - a.x, dz = p.z - a.z, t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)); return Math.hypot(a.x + dx * t - x, a.z + dz * t - z) < r.half + pad; }));
  // Swimming pool: water a little below a stone rim
  function pool(P) {
    const g = new THREE.Group(), y = Math.max(...P.map((p, i) => Math.max(ht(...p), ht((p[0] + P[(i + 1) % P.length][0]) / 2, (p[1] + P[(i + 1) % P.length][1]) / 2))), ht(...centroid(P))), shape = new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z))), w = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#3f93a8', roughness: .08, metalness: .2 })); w.position.y = y + .32; w.receiveShadow = true; g.add(w);
    P.forEach((a, i) => { const b = P[(i + 1) % P.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), m = new THREE.Mesh(new THREE.BoxGeometry(L + 1.2, 1.2, 1.2), stoneM); m.position.set((a[0] + b[0]) / 2, y, (a[1] + b[1]) / 2); m.rotation.y = -Math.atan2(b[1] - a[1], b[0] - a[0]); m.castShadow = m.receiveShadow = true; g.add(m); }); return g;
  }
  function building(f, P, k) {
    // Turn the outline into its best-fitting rectangle, then walls and a gable roof along the long side
    let best = null; P.forEach((a, i) => { const b = P[(i + 1) % P.length], ang = Math.atan2(b[1] - a[1], b[0] - a[0]), c = Math.cos(ang), s = Math.sin(ang), U = P.map(([x, z]) => x * c + z * s), W = P.map(([x, z]) => -x * s + z * c), u0 = Math.min(...U), u1 = Math.max(...U), w0 = Math.min(...W), w1 = Math.max(...W), A = (u1 - u0) * (w1 - w0); if (!best || A < best.A) best = { A, ang, L: u1 - u0, D: w1 - w0, u: (u0 + u1) / 2, w: (w0 + w1) / 2 }; });
    let { ang, L, D, u, w } = best; const cx = u * Math.cos(ang) - w * Math.sin(ang), cz = u * Math.sin(ang) + w * Math.cos(ang); if (D > L) { [L, D] = [D, L]; ang += Math.PI / 2; }
    const barn = /barn|shed|shop/i.test(f.name || ''), H = f.height_ft || 18, eave = H * (barn ? .62 : .6), g = new THREE.Group();
    const wallM = new THREE.MeshStandardMaterial({ color: f.color || (barn ? '#6f6a62' : '#d9d0c0'), roughness: .95 }), roofM = new THREE.MeshStandardMaterial({ color: f.roof || (barn ? '#59606b' : '#5a5650'), roughness: .55, metalness: barn ? .25 : 0, map: texture(canvas(64, 64, (q, a, b) => { q.fillStyle = '#eee'; q.fillRect(0, 0, a, b); q.fillStyle = '#c8c8c8'; q.fillRect(0, 0, 5, b); }), { repeat: true }) }); roofM.map.repeat.set(L / 3, 1);
    const shape = new THREE.Shape([[-D / 2, -3], [D / 2, -3], [D / 2, eave], [0, H], [-D / 2, eave]].map(p => new THREE.Vector2(...p))), walls = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: L, bevelEnabled: false }).translate(0, 0, -L / 2).rotateY(Math.PI / 2), wallM);
    const slope = Math.hypot(D / 2 + 2, (H - eave) * (D / 2 + 2) / (D / 2)); for (const s of [-1, 1]) { const r = new THREE.Mesh(new THREE.BoxGeometry(L + 3, .4, slope), roofM), t = Math.atan2(H - eave, D / 2); r.rotation.x = s * t; r.position.set(0, H + .3 - Math.sin(t) * slope / 2, s * Math.cos(t) * slope / 2); r.castShadow = r.receiveShadow = true; g.add(r); }
    // Siding boards, roof seams, framed windows and doors, all with real depth
    const glass = new THREE.MeshStandardMaterial({ color: barn ? '#3a332c' : '#33424c', roughness: .12, metalness: .3 }), trim = new THREE.MeshStandardMaterial({ color: barn ? '#57524b' : '#f1ece0', roughness: .8 }), boxes = new Map(), box = (mat, w, h, d, x, y, z, rx = 0) => { const L = boxes.get(mat) || []; boxes.set(mat, L); L.push(new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), rx), V(w, h, d))); };
    for (const s of [-1, 1]) {
      for (let x = -L / 2; x <= L / 2 + .01; x += L / Math.max(4, Math.round(L / 1.5))) box(wallM, .16, eave, .12, x, eave / 2, s * (D / 2 + .05));
      for (let z = -D / 2; z <= D / 2 + .01; z += D / Math.max(4, Math.round(D / 1.5))) { const h = lerp(H, eave, Math.abs(z) / (D / 2)); box(wallM, .12, h, .16, s * (L / 2 + .05), h / 2, z); }
      const t = Math.atan2(H - eave, D / 2); for (let x = -L / 2 - 1.4; x < L / 2 + 1.5; x += barn ? 1.5 : 2) box(roofM, .12, .16, slope, x, H + .3 - Math.sin(t) * slope / 2 + .27 * Math.cos(t), s * (Math.cos(t) * slope / 2 + .27 * Math.sin(t)), s * t);
      box(trim, L + 3, .5, .35, 0, eave - (H - eave) / (D / 2) * 2 + .35, s * (D / 2 + 2)); box(trim, L + .3, .8, .3, 0, .4, s * (D / 2 + .1));
      for (let x = -L / 2 + 8, i = 0; x < L / 2 - 5; x += barn ? 22 : 13, i++) {
        const door = !barn && i === 1 && s > 0, w = barn ? 10 : door ? 3.4 : 5, h = barn ? 9 : door ? 7 : 4.4, y = barn || door ? h / 2 + .1 : eave * .52, z = s * (D / 2 + .14); box(glass, w, h, .1, x, y, z);
        for (const q of [-1, 1]) { box(trim, .35, h + .7, .3, x + q * (w / 2 + .1), y, z + s * .05); box(trim, w + .8, .35, .34, x, y + q * (h / 2 + .1), z + s * .06); } if (!door) { box(trim, .14, h, .2, x, y, z + s * .04); box(trim, w, .14, .2, x, y, z + s * .04); }
      }
    }
    if (!barn) for (const s of [-1, 1]) for (const z of [-D / 4, D / 4]) { const x = s * (L / 2 + .14), y = eave * .52; box(glass, .1, 4.4, 5, x, y, z); for (const q of [-1, 1]) { box(trim, .3, 5.1, .35, x, y, z + q * 2.6); box(trim, .34, .35, 5.8, x, y + q * 2.3, z); } box(trim, .2, 4.4, .14, x + s * .04, y, z); }
    box(roofM, L + 3, .3, 1.1, 0, H + .52, 0); const unit = new THREE.BoxGeometry(1, 1, 1); for (const [mat, L] of boxes) { const m = new THREE.InstancedMesh(unit, mat, L.length); L.forEach((q, i) => m.setMatrixAt(i, q)); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; g.add(m); }
    walls.castShadow = walls.receiveShadow = true; g.add(walls); g.position.set(cx, Math.max(...P.map(p => ht(...p)), ht(cx, cz)) - .1, cz); g.rotation.y = -ang; return g;
  }

  // ---------- blocks
  const soilTex = groundTexture(4, { dots: 14000, lo: 130, hi: 255, base: 205 }), sodTex = groundTexture(5, { dots: 15000, blade: 6, lo: 120, hi: 255, base: 190 });
  const leafTex = sprigTexture('grape', 3), caneTex = caneTexture(), covers = new Map(), coverTex = (kind, bloom) => { const b = bloom > .6 ? 1 : bloom > .2 ? .5 : 0, k = kind + b; if (!covers.has(k)) covers.set(k, coverTexture(kind, b)); return covers.get(k); };
  const clusterTex = texture(canvas(64, 128, g => { const r = rng(4); for (let i = 0; i < 90; i++) { const t = r(), w = 27 * (1 - t * .75), v = r(150, 255); g.fillStyle = `rgb(${v},${v},${v})`; g.beginPath(); g.arc(32 + r(-w, w), 8 + t * 108, 6, 0, TAU); g.fill(); } }));
  const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), UP = V(0, 1, 0), col = new THREE.Color();
  const metal = new THREE.MeshStandardMaterial({ color: '#6a4030', roughness: .85, metalness: .15, vertexColors: true }), wireM = new THREE.LineBasicMaterial({ color: '#2a2a28', transparent: true, opacity: .4 }), dripM = new THREE.LineBasicMaterial({ color: '#111' }), tubeM = new THREE.MeshStandardMaterial({ color: '#dcb487', vertexColors: true, roughness: .95, side: THREE.DoubleSide });
  const inst = (geo, mat, n, shadow = true) => { const m = new THREE.InstancedMesh(geo, mat, Math.max(1, n)); m.count = n; m.castShadow = shadow; m.frustumCulled = false; if (mat.userData.depth) m.customDepthMaterial = mat.userData.depth; return m; };
  const B = own.map((b, bi) => makeBlock(b, bi));
  // Rows stop where a road or yard crosses them, whatever the saved outline says
  function trim(R) {
    R.rows = R.rows.map(q => { let best = null, run = null; for (let t = q.a; t <= q.b + .01; t += 2) { const on = onHard(...R.at(q, t), 3); if (!on) { run ||= { a: t, b: t }; run.b = t; if (!best || run.b - run.a > best.b - best.a) best = run; } else run = null; } return best && best.b - best.a > 14 ? { ...q, a: best.a, b: Math.min(q.b, best.b + 2) } : null; }).filter(Boolean);
  }
  function makeBlock(b, bi) {
    const P = b.polygon.map(XZ), r = rng(100 + bi * 17), planted = (b.status || 'active') === 'active', g = new THREE.Group(), [cx, cz] = centroid(P); scene.add(g);
    const plan = planted && b.layout?.rows?.length ? b.layout : null, R = plan ? rowsFrom(plan, XZ) : rowsIn(P, b.row_heading_deg || 0, planted ? Number(b.row_spacing_ft) || 7 : 7, planted ? b.rows_counted : 0); if (planted && !plan) trim(R); const vs = Number(b.vine_spacing_ft) || 5;
    const o = { b, P, R, g, planted, cx, cz, red: b.color_type ? b.color_type === 'red' : grape(b.variety), vines: [], state: null, plan };
    // How thick the cover crop stands along a mid-row, 1 = the usual for this block (only where a photo measured it)
    const thick = (m, t) => { const c = m?.cover; if (!c?.length) return 1; const u = clamp((t - m.a) / (m.b - m.a)) * c.length - .5, i = clamp(Math.floor(u), 0, c.length - 1), j = Math.min(i + 1, c.length - 1); return clamp(lerp(c[i], c[j], clamp(u - i)) / (plan.cover_usual || .32), .12, 1.6); }; o.thick = thick;
    const soil = new THREE.Mesh(T.drape(P, .06 + bi * .004), new THREE.MeshStandardMaterial({ map: soilTex, color: '#8a7355', roughness: 1 })); gritty(soil.material, gritS, 5, { bump: 5 }); soil.receiveShadow = true; g.add(soil); o.soil = soil;
    // Mid-row strips of cover crop (the whole floor on open ground)
    const w = planted ? Math.max(2, R.spacing - 2) : 0; let sodG;
    if (planted) {
      const list = [], push = (r1, off) => { const fadeA = (x, z) => (1 - smooth(w / 2 - .6, w / 2 + .5, Math.abs(x * R.n[0] + z * R.n[1] - off))) * (r1.cover ? clamp(.15 + .85 * thick(r1, x * R.d[0] + z * R.d[1])) : 1); for (const [s0, s1] of [[-w / 2 - .5, -w / 2 + .6], [-w / 2 + .6, w / 2 - .6], [w / 2 - .6, w / 2 + .5]]) list.push({ P: [[r1.a - 3, off + s0], [r1.b + 3, off + s0], [r1.b + 3, off + s1], [r1.a - 3, off + s1]].map(([t, s]) => [t * R.d[0] + s * R.n[0], t * R.d[1] + s * R.n[1]]), a: fadeA }); };
      o.mids = []; R.rows.forEach((q, i) => { const nx = R.rows[i + 1]; if (nx && nx.i === q.i + 1) { const a = Math.max(q.a, nx.a), e = Math.min(q.b, nx.b); if (e - a > 10) { const m = { a, b: e, s: (q.s + nx.s) / 2, cover: q.m?.cover }; o.mids.push(m); push(m, m.s); } } });
      sodG = T.drapeAll(list, .12 + bi * .004, { scale: 1 / 14 });
    } else { sodG = T.drape(P, .12 + bi * .004, { scale: 1 / 14 }); o.mids = R.rows.map(q => ({ a: q.a, b: q.b, s: q.s })); }
    const sod = new THREE.Mesh(sodG, new THREE.MeshStandardMaterial({ map: sodTex, vertexColors: planted, color: '#7b8f45', roughness: 1, transparent: true })); gritty(sod.material, gritG, 2.6, { bump: 3 }); sod.receiveShadow = true; g.add(sod); o.sod = sod;
    // Standing cover crop: crossed cards in a shuffled order, so drawing fewer of them thins the stand evenly
    const tufts = [], area = areaOf(P), want = planted ? Math.min(24000, area / 2.1) : Math.min(30000, area / 3.4), lenAll = o.mids.reduce((s, m) => s + m.b - m.a, 0) || 1, per = want / lenAll;
    for (const m of o.mids) for (let i = 0, n = Math.round((m.b - m.a) * per); i < n; i++) { const t = r(m.a, m.b), s = m.s + r(-.5, .5) * (planted ? w - .6 : R.spacing); if (m.cover && r() * 1.3 > thick(m, t)) continue; const x = t * R.d[0] + s * R.n[0], z = t * R.d[1] + s * R.n[1]; if (planted || inside(x, z, P) && !onHard(x, z, .5)) tufts.push([x, z]); }
    for (let i = tufts.length - 1; i > 0; i--) { const j = Math.floor(r(i + 1)); [tufts[i], tufts[j]] = [tufts[j], tufts[i]]; }
    const tm = growable(new THREE.MeshStandardMaterial({ map: coverTex('mix', 0), alphaTest: .42, side: THREE.DoubleSide, roughness: 1 }), 0, eye, tuftR); tm.userData.depth.map = tm.map;
    const tuft = inst(cards([{}, { ang: Math.PI / 2 }]), tm, tufts.length, false); tuft.receiveShadow = true;
    tufts.forEach(([x, z], i) => { const s = r(.7, 1.25); tuft.setMatrixAt(i, M4.compose(V(x, ht(x, z) + .05, z), Q.setFromAxisAngle(UP, r(TAU)), V(s, s * r(.8, 1.2), s))); tuft.setColorAt(i, col.setHSL(r(.18, .27), .25, r(.72, .95))); }); g.add(tuft); o.tuft = tuft; o.tufts = tufts;
    if (planted) {
      R.rows.forEach((q, i) => { if (q.m) { for (let k = 0; k < q.m.n; k++) { const t = q.a + q.m.first + k * q.m.pitch, p = R.at(q, t), a = ht(...R.at(q, t - vs / 2)), c = ht(...R.at(q, t + vs / 2)); o.vines.push({ p, row: i, k, t, v: r(), w: r(), y: ht(...p), tilt: Math.atan2(c - a, vs) }); } return; } const n = Math.max(1, Math.floor((q.b - q.a) / vs)), pad = (q.b - q.a - n * vs) / 2; for (let k = 0; k <= n; k++) { const t = q.a + pad + k * vs; const p = R.at(q, t), a = ht(...R.at(q, t - vs / 2)), c = ht(...R.at(q, t + vs / 2)); o.vines.push({ p, row: i, t, v: r(), w: r(), y: ht(...p), tilt: Math.atan2(c - a, vs) }); } });
      const n = o.vines.length, ang = Math.atan2(-R.d[1], R.d[0]), rot = new THREE.Quaternion().setFromAxisAngle(UP, ang); o.rot = ang;
      const barkM = growable(new THREE.MeshStandardMaterial({ color: '#5e4a39', roughness: 1 }), 0, eye, card), trunkG = merge([paint(new THREE.CylinderGeometry(.09, .13, 2.9, 5, 1, true).translate(0, 1.45, 0), '#fff')]), trunk = inst(trunkG, barkM, n);
      const armM = growable(new THREE.MeshStandardMaterial({ color: '#5e4a39', roughness: 1 }), 2.95, eye, card), arms = inst(new THREE.CylinderGeometry(.06, .06, vs * .94, 4, 1, true).rotateZ(Math.PI / 2).translate(0, 2.95, 0), armM, n);
      // Canopy: two leaning walls of leaves plus cross pieces, wire at 3 ft
      const wall = sprigs(vs);
      const leafM = growable(new THREE.MeshStandardMaterial({ map: leafTex, alphaTest: .4, side: THREE.DoubleSide, roughness: .85 }), 2.95, eye, card), leaf = inst(wall, leafM, n); leaf.receiveShadow = true;
      const caneM = growable(new THREE.MeshStandardMaterial({ map: caneTex, alphaTest: .35, side: THREE.DoubleSide, roughness: 1 }), 2.95, eye, card), cane = inst(cards([{ w: vs * .9, h: 3.2, y: 2.9 }]), caneM, n, false);
      const fruitM = growable(new THREE.MeshStandardMaterial({ map: clusterTex, alphaTest: .4, side: THREE.DoubleSide, roughness: .5 }), 3, eye, card), fruit = inst(cards([[-.36, .5], [-.12, -.52], [.14, .52], [.38, -.5]].map(([x, z]) => ({ x: x * vs, z, w: .42, h: .78, y: 2.45, n: [0, .5, Math.sign(z) * .85] }))), fruitM, n, false);
      const cartons = []; if (plan) { const flat = new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), Math.PI / 2), tall = (plan.carton_in || 24) / 12 / 1.7;   // each carton where the photo shows it: on its vine, hung on the wires, or on the ground
        R.rows.forEach((q, i) => { const at = (t, y, Qn, off = 0) => { const x = t * R.d[0] + (q.s + off) * R.n[0], z = t * R.d[1] + (q.s + off) * R.n[1]; cartons.push(new THREE.Matrix4().compose(V(x, ht(x, z) + y, z), Qn, V(1, tall, 1))); };
          for (const k of q.m.up || []) { const t = q.a + q.m.first + k * q.m.pitch, off = (q.m.tilted || []).includes(k); at(t, off ? .5 : .04, new THREE.Quaternion().setFromEuler(new THREE.Euler(off ? .32 : r(-.05, .05), ang + r(-.12, .12) + Math.PI / 4, off ? .2 : r(-.05, .05)))); }
          for (const t of q.m.hung || []) at(q.a + t + .85 * tall, 2.72, rot.clone().multiply(flat), .14); for (const t of q.m.ground || []) at(q.a + t + .85 * tall, .24, rot.clone().multiply(flat), .5); }); }
      const tubed = o.vines.map((v, i) => i).sort((a, c) => o.vines[a].v - o.vines[c].v); o.tubeN = n;
      const tube = inst(merge([0, 1].map(k => paint(new THREE.CylinderGeometry(.18 - k * .012, .18 - k * .012, 1.7, 4, 1, true).translate(0, .85, 0), k ? '#a98a66' : '#fff'))), tubeM, plan ? cartons.length : n); if (plan) cartons.forEach((m, i) => tube.setMatrixAt(i, m)); else tubed.forEach((vi, i) => { const v = o.vines[vi], down = hash(vi, bi, 3) < .13, lean = down ? 1.5 : r() < .16 ? r(.1, .3) : r(.05); tube.setMatrixAt(i, M4.compose(V(v.p[0], v.y + (down ? .2 : .04), v.p[1]), new THREE.Quaternion().setFromEuler(new THREE.Euler(lean * Math.cos(v.w * 9), r(TAU), lean * Math.sin(v.w * 9))), V(1, r(.92, 1.08), 1))); });
      o.vines.forEach((v, i) => { const s = lerp(.86, 1.1, v.v); M4.compose(V(v.p[0], v.y, v.p[1]), rot, V(1, 1, 1)); trunk.setMatrixAt(i, M4); arms.setMatrixAt(i, M4); M4.compose(V(v.p[0], v.y, v.p[1]), v.w < .5 ? rot : new THREE.Quaternion().setFromAxisAngle(UP, ang + Math.PI), V(1, lerp(.95, 1.05, v.w), s)); leaf.setMatrixAt(i, M4); cane.setMatrixAt(i, M4); fruit.setMatrixAt(i, M4); leaf.setColorAt(i, col.set('#fff')); });
      Object.assign(o, { trunk, arms, leaf, cane, fruit, tube }); g.add(trunk, arms, leaf, cane, fruit, tube);
      // Posts and wires
      const posts = [], line = [], drip = [];
      const past = R.measured ? 0 : 2; R.rows.forEach(q => { const k = Math.max(1, Math.round((q.b - q.a) / (plan?.post_ft || POST))); for (let i = 0; i <= k; i++) { const end = i === 0 ? -1 : i === k ? 1 : 0; posts.push([R.at(q, lerp(q.a - past, q.b + past, i / k)), end]); }
        for (let i = 0; i < k; i++) { const [x1, z1] = R.at(q, lerp(q.a - past, q.b + past, i / k)), [x2, z2] = R.at(q, lerp(q.a - past, q.b + past, (i + 1) / k)), h1 = ht(x1, z1), h2 = ht(x2, z2); for (const y of [2.95, 4, 5, 6]) line.push(x1, h1 + y, z1, x2, h2 + y, z2); drip.push(x1, h1 + 1.45, z1, x2, h2 + 1.45, z2); } });
      const post = inst(postGeometry(), metal, posts.length); posts.forEach(([[x, z], e], i) => post.setMatrixAt(i, M4.compose(V(x, ht(x, z), z), rot.clone().multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), -e * .16)), V(e ? 1.5 : 1, 1, e ? 1.5 : 1)))); g.add(post);
      const seg = (a, m) => { const q = new THREE.BufferGeometry(); q.setAttribute('position', new THREE.Float32BufferAttribute(a, 3)); g.add(new THREE.LineSegments(q, m)); }; seg(line, wireM); seg(drip, dripM);
    } else if (b.cover?.irrigated) {
      // Impact sprinklers in a 3 by 3 grid with their feed line
      const T = P.map(([x, z]) => x * R.d[0] + z * R.d[1]), N = P.map(([x, z]) => x * R.n[0] + z * R.n[1]), at = (i, L) => lerp(Math.min(...L), Math.max(...L), (i + .5) / 3), heads = [];
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { let t = at(i, T), s = at(j, N), x, z, k = 1; const [mx, mz] = [cx, cz]; do { x = lerp(mx, t * R.d[0] + s * R.n[0], k); z = lerp(mz, t * R.d[1] + s * R.n[1], k); k -= .08; } while (k > .2 && !inside(x, z, P)); heads.push([x, z]); }
      const brass = new THREE.MeshStandardMaterial({ color: '#b08a3c', metalness: .6, roughness: .4 }), riser = inst(new THREE.CylinderGeometry(.12, .12, 4.4, 6).translate(0, 2.2, 0), new THREE.MeshStandardMaterial({ color: '#d8d8d2' }), 9), head = inst(merge([paint(new THREE.BoxGeometry(.9, .25, .25).translate(.2, 4.5, 0), '#fff'), paint(new THREE.SphereGeometry(.25, 8, 6).translate(0, 4.4, 0), '#fff')]), brass, 9);
      heads.forEach(([x, z], i) => { M4.compose(V(x, ht(x, z), z), Q.setFromAxisAngle(UP, i * 1.3), V(1, 1, 1)); riser.setMatrixAt(i, M4); head.setMatrixAt(i, M4); }); g.add(riser, head);
      const pipeM = new THREE.MeshStandardMaterial({ color: '#1e1e1e', roughness: .7 }), run = pts => g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.slice(1).flatMap((b, i) => Array.from({ length: 13 }, (_, k) => [lerp(pts[i][0], b[0], k / 12), lerp(pts[i][1], b[1], k / 12)])).map(([x, z]) => V(x, ht(x, z) + .18, z)), false, 'catmullrom', .05), 72, .13, 5), pipeM)); run([heads[1], heads[4], heads[7]]); for (const i of [0, 3, 6]) run([heads[i], heads[i + 1], heads[i + 2]]);
    }
    // Weeds and burrow mounds seen in the photos. They fade from the view once the photos are out of date.
    if (plan && (plan.weeds?.length || plan.holes?.length)) {
      const seen = o.seen = new THREE.Group(), W = plan.weeds || [], H = plan.holes || []; g.add(seen);
      if (W.length) { const m = inst(weedGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .8, side: THREE.DoubleSide }), W.length); W.forEach(([la, lo, ft], i) => { const [x, z] = XZ([la, lo]); m.setMatrixAt(i, M4.compose(V(x, ht(x, z) + .06, z), Q.setFromAxisAngle(UP, i * 2.4), V(ft, ft * .8, ft))); }); seen.add(m); }
      if (H.length) { const m = inst(moundGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }), H.length); H.forEach(([la, lo, ft], i) => { const [x, z] = XZ([la, lo]); m.setMatrixAt(i, M4.compose(V(x, ht(x, z) + .08, z), Q.setFromAxisAngle(UP, i * 1.9), V(ft, ft, ft))); }); seen.add(m); }
    }
    // Block edge, lit when picked
    const ring = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(P.map(([x, z]) => V(x, ht(x, z) + .6, z))), new THREE.LineBasicMaterial({ color: '#ffd45e', transparent: true, opacity: 0, depthTest: false })); g.add(ring); o.ring = ring;
    const edge = new THREE.Mesh(T.drapeAll(P.map((p, i) => { const q = P[(i + 1) % P.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, a = -(q[1] - p[1]) / L * .9, b = (q[0] - p[0]) / L * .9; return { P: [[p[0] + a, p[1] + b], [q[0] + a, q[1] + b], [q[0] - a, q[1] - b], [p[0] - a, p[1] - b]] }; }), .3), new THREE.MeshBasicMaterial({ color: '#ffd45e', depthTest: false, transparent: true, opacity: .9, side: THREE.DoubleSide })); edge.visible = false; edge.renderOrder = 5; ring.visible = false; g.add(edge); o.edge = edge;
    const lab = document.createElement('button'); lab.type = 'button'; lab.className = 'v3-lab'; lab.onclick = () => pick('block', b.id); lab.innerHTML = '<b></b><span></span>'; lab.firstChild.textContent = el.clientWidth < 520 ? b.name : b.label || b.name; st.overlay.append(lab); o.lab = lab; o.top = V(cx, ht(cx, cz) + (planted ? 9 : 5), cz);
    return o;
  }

  // ---------- sheep
  const sg = sheepGeometry(), sheepM = new THREE.MeshStandardMaterial({ color: '#d5cfc2', vertexColors: true, roughness: 1 }), blobM = new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: .28, depthWrite: false, map: texture(canvas(64, 64, g => { const q = g.createRadialGradient(32, 32, 4, 32, 32, 32); q.addColorStop(0, '#fff'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.fillRect(0, 0, 64, 64); })) });
  const flock = []; let sheepOn = false, last = 0;
  function setFlock(o, count) {   // o = the block they graze today
    count = Math.min(24, Math.round(count || 0)); const key = o ? o.b.id + count : '';
    if (flock.key === key) return; flock.key = key; flock.splice(0).forEach(s => scene.remove(s.m)); sheepOn = !!(o && count); if (!sheepOn) return;
    const r = rng(77); flock.o = o;
    // Keep them together in one mid-row area near the middle of the block
    const mids = o.mids.filter(m => m.b - m.a > 40), k0 = Math.floor(mids.length * .42);
    for (let i = 0; i < count; i++) {
      const m = mids[clamp(k0 + (o.planted ? i % 3 : i % 3), 0, mids.length - 1)] || o.mids[0]; if (!m) break;
      const g = sheepMesh(sg, sheepM); g.scale.setScalar(r(.92, 1.06)); const sh = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 2.4).rotateX(-Math.PI / 2), blobM); sh.position.y = .1; g.add(sh); g.children[0].castShadow = g.children[1].castShadow = false;
      const s = { m: g, mid: m, t: lerp(m.a, m.b, .5) + (i - count / 2) * 4.2 + r(-2, 2), side: r(-1, 1), dir: r() < .5 ? 1 : -1, next: r(1, 5), walk: 0, ph: r(9) }; flock.push(s); scene.add(g); pose(s, 0);
    }
  }
  function pose(s, T) {
    const R = flock.o.R, off = s.mid.s + s.side * (flock.o.planted ? .9 : 3), x = s.t * R.d[0] + off * R.n[0], z = s.t * R.d[1] + off * R.n[1]; s.m.position.set(x, ht(x, z) + .1 + (s.walk > 0 ? Math.abs(Math.sin(T * 7 + s.ph)) * .05 : 0), z);
    const yaw = Math.atan2(-R.d[1] * s.dir, R.d[0] * s.dir) + .35 * s.side; s.m.rotation.y += Math.atan2(Math.sin(yaw - s.m.rotation.y), Math.cos(yaw - s.m.rotation.y)) * (T ? .08 : 1);
    s.m.userData.head.rotation.z = s.walk > 0 ? -.35 : -1.02 + Math.sin(T * 5 + s.ph) * .07;
  }
  const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
  st.before.push(now => {
    if (!sheepOn || !st.visible || document.hidden) return false;
    const dt = Math.min(.1, (now - last) / 1000 || 0); last = now; if (calm) return false;
    for (const s of flock) { s.next -= dt; if (s.next < 0) { s.walk = s.walk > 0 ? 0 : 1; s.next = s.walk ? 1.5 + s.ph % 2 : 3 + s.ph % 5; if (s.walk && (Math.abs(s.t - lerp(s.mid.a, s.mid.b, .5)) > 14)) s.dir = s.t > lerp(s.mid.a, s.mid.b, .5) ? -1 : 1; } if (s.walk > 0) s.t = clamp(s.t + s.dir * dt * 1.6, s.mid.a + 4, s.mid.b - 4); pose(s, now / 1000); }
    // 30 frames a second is plenty for grazing
    setTimeout(st.ask, 33); return false;
  });

  st.before.push(() => { const d = camera.position.distanceTo(controls.target), p = camera.position, low = ht(p.x, p.z) + .9; if (p.y < low) { p.y = low; camera.lookAt(controls.target); } scene.fog.near = Math.max(span * 2.2, d * 1.7); scene.fog.far = scene.fog.near + (T.real ? 15000 : span * 5); return false; });
  // ---------- real shapes near the camera, and sharper shadows the closer it is
  const near = mountNear({ st, B, trees: woods, roads, solid, paved, ground: land.material, inside, high: ht }); eye.value = near.eye.value; const sunDir = V(0, 1, 0), foc = V(1e9, 0, 0), aimAt = V(); let focQ = 0, lastShade = 0;
  function aim(force, now = 0) {
    const full = span * .78, d = camera.position.distanceTo(controls.target), q = clamp(d * 1.15, 34, full), want = q > full * .8 ? aimAt.copy(C) : aimAt.copy(controls.target).setY(ht(controls.target.x, controls.target.z)), moved = q / focQ > 1.3 || focQ / q > 1.5 || want.distanceTo(foc) > focQ * .3; if (!force && !moved) return false; if (!force && now - lastShade < 160) return true;
    const Q2 = moved || force ? q : focQ, sc = sun.shadow.camera; focQ = Q2; foc.copy(want); lastShade = now; sun.target.position.copy(want); sun.position.copy(want).addScaledVector(sunDir, 1200); sun.target.updateMatrixWorld(); sc.left = sc.bottom = -Q2; sc.right = sc.top = Q2; sc.near = Math.max(50, 1200 - Q2 * 1.6 - 60); sc.far = 1200 + Q2 * 1.6 + 60; sc.updateProjectionMatrix(); sun.shadow.bias = -.0005; sun.shadow.normalBias = clamp(Q2 / 1100, .025, .5); st.shadows(); return false;
  }
  // At rest: half the drawings take light from the sun's disc, half from a spot somewhere in the sky
  const way = V(), skyLight = new THREE.Color(), hal = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; }; let kept = null;
  const shine = d => { sun.position.copy(foc).addScaledVector(d, 1200); sun.target.position.copy(foc); sun.target.updateMatrixWorld(); st.shadows(); };
  st.refine = {
    sample(i) {
      if (!kept) kept = { sun: sun.intensity, hemi: hemi.intensity, soft: sun.shadow.intensity, col: sun.color.clone() }; const j = (i >> 1) + 1; hemi.intensity = kept.hemi * .38; sun.shadow.intensity = 1;
      if (i % 2) { sun.color.copy(kept.col); sun.intensity = kept.sun * 2; const a = hal(j, 2) * TAU, q = Math.sqrt(hal(j, 3)) * .022; way.copy(sunDir).add(V(Math.cos(a) * q, Math.sin(a * 2) * q * .4, Math.sin(a) * q)).normalize(); }
      else { sun.color.copy(skyLight.copy(hemi.color)); sun.intensity = kept.hemi * .62 * 1.5 * 2; const a = hal(j, 2) * TAU, y = Math.sqrt(lerp(.06, 1, hal(j, 3))), q = Math.sqrt(1 - y * y); way.set(Math.cos(a) * q, y, Math.sin(a) * q); }
      shine(way);
    },
    end() { if (!kept) return; sun.intensity = kept.sun; hemi.intensity = kept.hemi; sun.color.copy(kept.col); sun.shadow.intensity = kept.soft; kept = null; shine(sunDir); },
  };
  let settle = 0; st.before.push(now => {
    card.value.copy(near.R.card); tuftR.value.copy(near.R.tuft); treeFar.value.copy(near.R.t2);
    const d = camera.position.distanceTo(controls.target), n = clamp(d * .02, .15, 4); if (Math.abs(camera.near / n - 1) > .15) { camera.near = n; camera.updateProjectionMatrix(); }
    const f = near.tick(now, st.slow), late = aim(false, now); if (f === true) { clearTimeout(settle); settle = setTimeout(() => { if (settle < 0) return; st.shadows(); st.ask(); }, 180); } return f === 'later' || late;
  });
  // ---------- the real ground: an overhead photo laid where it was taken. Plants then stand only where the photo is green.
  let photo = null;
  function setGround(pic) {
    if (!pic?.image || !pic.meta?.tl) return; const { image, meta } = pic, A = XZ(meta.tl), Bx = XZ(meta.tr), Cx = XZ(meta.bl), ux = Bx[0] - A[0], uz = Bx[1] - A[1], vx = Cx[0] - A[0], vz = Cx[1] - A[1], det = ux * vz - uz * vx;
    const UV = (x, z) => { x -= A[0]; z -= A[1]; return [(x * vz - z * vx) / det, (z * ux - x * uz) / det]; }, trim = meta.trim || [0, 0, 0, 0], fade = meta.fade || [.05, .05, .05, .05];
    const cap = Math.min(renderer.capabilities.maxTextureSize, phone ? 2048 : 4096), k = Math.min(1, cap / image.width), pic2 = k < 1 ? canvas(Math.round(image.width * k), Math.round(image.height * k), (g, w, h) => g.drawImage(image, 0, 0, w, h)) : canvas(image.width, image.height, g => g.drawImage(image, 0, 0)), tex = texture(pic2, { aniso: 16 });
    const at = (u, v) => [A[0] + ux * u + vx * v, A[1] + uz * u + vz * v], geo = T.drape([[trim[0], trim[1]], [1 - trim[2], trim[1]], [1 - trim[2], 1 - trim[3]], [trim[0], 1 - trim[3]]].map(q => at(...q)), .2), p = geo.attributes.position, uv = geo.attributes.uv; for (let i = 0; i < p.count; i++) { const [u, v] = UV(p.getX(i), p.getZ(i)); uv.setXY(i, u, 1 - v); }
    const seen = { value: 1 }, mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 1, transparent: true, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6, bumpMap: gritS.clone(), bumpScale: 3 }); mat.bumpMap.repeat.set(26, 20); mat.bumpMap.needsUpdate = true;
    mat.onBeforeCompile = sh => { sh.uniforms.uSeen = seen; sh.fragmentShader = 'uniform float uSeen;\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      { vec4 lo = vec4(${[trim[0], trim[3], trim[2], trim[1]].map(q => q.toFixed(4)).join()}), fd = vec4(${[fade[0], fade[3], fade[2], fade[1]].map(q => q.toFixed(4)).join()}), e = vec4(vMapUv, 1. - vMapUv) - lo; vec4 f = smoothstep(vec4(0.), fd, e + (texture2D(bumpMap, vBumpMapUv * .13).r - .5) * .02); diffuseColor.a = f.x * f.y * f.z * f.w * uSeen;
        float near1 = 1. - smoothstep(12., 120., length(vViewPosition)); float g1 = texture2D(bumpMap, vBumpMapUv).r, g2 = texture2D(bumpMap, vBumpMapUv * .37 + .31).r; diffuseColor.rgb *= mix(1., .45 + .72 * g1 + .4 * g2, near1); }`); }; mat.customProgramCacheKey = () => 'photo' + trim + fade;
    const mesh = new THREE.Mesh(geo, mat); mesh.receiveShadow = true; mesh.renderOrder = 1.5; scene.add(mesh);
    // Small copy to read colours from: how green each spot is
    const W = 1024, H = Math.round(W * image.height / image.width), px = canvas(W, H, g => g.drawImage(image, 0, 0, W, H)).getContext('2d').getImageData(0, 0, W, H).data;
    const read = (x, z) => { const [u, v] = UV(x, z); if (u < trim[0] + fade[0] || u > 1 - trim[2] || v < trim[1] || v > 1 - trim[3]) return null; const i = (Math.min(H - 1, Math.floor(v * H)) * W + Math.min(W - 1, Math.floor(u * W))) * 4, a = px[i], b = px[i + 1], c = px[i + 2]; return { green: clamp((2 * b - a - c - 4) / 34), r: a / 255, g: b / 255, b: c / 255 }; };
    photo = { mesh, mat, seen, read, date: meta.date, on: false, tex };
    for (const o of B) { let inn = 0; for (const [x, z] of o.P) if (read(x, z)) inn++; if (inn < o.P.length * .6 || !o.tufts.length) continue; o.photo = true;
      const m = new THREE.Matrix4(), c = new THREE.Color(); let n = 0; const keep = []; for (let i = 0; i < o.tufts.length; i++) { const q = read(...o.tufts[i]); if (!q || q.green < .3 + .3 * hash(i, 4, 9)) continue; o.tuft.getMatrixAt(i, m); o.tuft.setMatrixAt(n, m); o.tuft.getColorAt(i, c); c.lerp(new THREE.Color().setRGB(q.r, q.g, q.b, THREE.SRGBColorSpace).multiplyScalar(2.2), .5); o.tuft.setColorAt(n, c); keep.push(o.tufts[i]); n++; } o.tufts = keep; o.tuft.instanceMatrix.needsUpdate = o.tuft.instanceColor.needsUpdate = true; }
    near.photo = photo; if (cur) update({});
  }
  // The photo is the ground around the day it was taken, and gives way to the simulated ground as the season moves on
  function photoDay() { if (!photo) return; const days = Math.abs((new Date(cur.date) - new Date(photo.date)) / 864e5) % 365.25, d = Math.min(days, 365.25 - days), far = Math.abs(new Date(cur.date) - new Date(photo.date)) / 864e5 > 200; photo.seen.value = far ? 0 : 1 - smooth(25, 60, d); photo.on = photo.seen.value > .5 && !cur.layer; photo.mesh.visible = photo.seen.value > .01; }

  // ---------- one vine at a time: numbers, a marker on the chosen one, and labels that show when there is room
  let vineSets = {}, one1 = null, numbersOn = true; const flags = [], pin = document.createElement('div'); pin.className = 'v3-vine-pin'; pin.hidden = true; st.overlay.append(pin);
  const halo = new THREE.Mesh(new THREE.RingGeometry(.95, 1.2, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffd45e', transparent: true, opacity: .95, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -20 })); halo.visible = false; halo.renderOrder = 6; scene.add(halo);
  function setVines(sets) {
    vineSets = sets || {}; for (const o of B) { const S = vineSets[o.b.id]; if (!o.planted || !o.plan) continue; o.byN = new Map();
      o.vines.forEach((v, i) => { v.n = S?.numbers?.[v.row]?.[v.k] ?? null; const f = v.n != null && S.info?.[v.n] || {}; v.off = !!f.off; v.size = f.size || 1; if (v.n != null) o.byN.set(v.n, v); const s = v.off ? 0 : lerp(.86, 1.1, v.v) * v.size, z = v.off ? 0 : v.size; M4.compose(V(v.p[0], v.y, v.p[1]), Q.setFromAxisAngle(UP, o.rot), V(z, z, z)); o.trunk.setMatrixAt(i, M4); o.arms.setMatrixAt(i, M4); M4.compose(V(v.p[0], v.y, v.p[1]), Q.setFromAxisAngle(UP, o.rot + (v.w < .5 ? 0 : Math.PI)), V(z, z * lerp(.95, 1.05, v.w), s)); for (const m of [o.leaf, o.cane, o.fruit]) m.setMatrixAt(i, M4); });
      for (const m of [o.trunk, o.arms, o.leaf, o.cane, o.fruit]) m.instanceMatrix.needsUpdate = true; } near.sync(); st.shadows(); st.ask();
  }
  function pickVine(id, n, { fly = true, ms = 1100 } = {}) {
    const o = B.find(q => q.b.id === id), v = n != null && o?.byN?.get(n); one1 = v ? { o, v } : null; halo.visible = !!v; pin.hidden = !v; for (const q of B) q.edge.visible = !v && q.b.id === chosen; if (!v) { st.ask(); return false; }
    halo.position.set(v.p[0], v.y + .3, v.p[1]); halo.quaternion.setFromUnitVectors(UP, T.normal(v.p[0], v.p[1])); pin.textContent = n; if (o.b.id !== chosen) select(o.b.id); o.edge.visible = false; layerRow = fly;
    if (fly) { const { d, n: nn } = o.R, side = -1, along = v.t - o.R.rows[v.row].a < 9 ? 1 : -1, x = v.p[0] + nn[0] * 4.3 * side + d[0] * 6.4 * along, z = v.p[1] + nn[1] * 4.3 * side + d[1] * 6.4 * along; st.moveTo(V(x, ht(x, z) + 4.9, z), V(v.p[0], v.y + 2.1, v.p[1]), ms); } st.ask(); return true;
  }
  const feetPx = at => el.clientHeight / (2 * Math.tan(camera.fov * Math.PI / 360) * Math.max(1, camera.position.distanceTo(at)));   // how many pixels a foot takes up there
  const P3 = V(), flag = i => flags[i] ||= (() => { const d = document.createElement('div'); d.className = 'v3-num'; st.overlay.append(d); return d; })();
  st.after.push(() => {
    let used = 0; const put = (p, text, cls) => { const f = flag(used++); if (f._t !== text) f.textContent = f._t = text; if (f._c !== cls) { f._c = cls; f.className = 'v3-num ' + cls; } f.style.display = ''; f.style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px) translate(-50%,-50%)`; f._at = p; };
    for (const o of B) { if (!numbersOn || !o.byN?.size) continue; const near1 = [];
      for (const v of o.byN.values()) { P3.set(v.p[0], v.y + .25, v.p[1]); const f = feetPx(P3); if (f * 4 < 34 || one1?.v === v) continue; const p = st.project(P3); if (p.on) near1.push([camera.position.distanceTo(P3), p, v]); }
      near1.sort((a, b) => a[0] - b[0]); const spots2 = []; for (const [, p, v] of near1.slice(0, 60)) { if (spots2.length > 34) break; if (spots2.some(q => Math.abs(q.x - p.x) < 34 && Math.abs(q.y - p.y) < 19)) continue; spots2.push(p); put(p, String(v.n), v.off ? 'off' : ''); }
      if (near1.length < 3) { const taken = [], R = o.R.rows, last = R.length - 1; [0, last, ...R.keys()].forEach((i, k) => { const q = R[i]; if (k > 1 && (!i || i === last)) return; const e = [q.a - 5, q.b + 5].map(t => { const [x, z] = o.R.at(q, t); return V(x, ht(x, z) + 1, z); }).sort((a, b) => camera.position.distanceTo(a) - camera.position.distanceTo(b))[0], f = feetPx(e); if (f * o.R.spacing < 9) return; const p = st.project(e); if (!p.on || taken.some(k => Math.hypot(k.x - p.x, k.y - p.y) < 19)) return; taken.push(p); put(p, f * o.R.spacing > 60 ? 'Row ' + (i + 1) : String(i + 1), 'row'); }); } }
    for (let i = used; i < flags.length; i++) if (flags[i].style.display !== 'none') flags[i].style.display = 'none';
    if (one1) { const { v } = one1, p = st.project(P3.set(v.p[0], v.y + 6.9, v.p[1])), q = st.project(V(v.p[0], v.y + 3, v.p[1])); pin.style.display = q.on ? '' : 'none'; pin.style.transform = `translate(${q.x.toFixed(1)}px,${clamp(p.y, 34, el.clientHeight - 20).toFixed(1)}px) translate(-50%,-100%)`; }
  });
  // The vine under a tap: the line of sight has to pass close to its trunk, and vines must be far enough apart on screen to mean it
  function vineAt() {
    let best = null; const o0 = ray.ray.origin, dir = ray.ray.direction, w = V(); for (const o of B) for (const v of o.byN?.values() || []) {
      const top = v.y + 5; w.set(v.p[0], v.y, v.p[1]); const px = feetPx(w); if (px * 4 < 11) continue; const fx = v.p[0] - o0.x, fz = v.p[1] - o0.z, dd = dir.x * dir.x + dir.z * dir.z; let miss = 1e9, t = 0;
      for (const y of [v.y + .2, v.y + 1.6, v.y + 3, top]) { const k = fx * dir.x + (y - o0.y) * dir.y + fz * dir.z; if (k <= 0) continue; const m = Math.hypot(o0.x + dir.x * k - v.p[0], o0.y + dir.y * k - y, o0.z + dir.z * k - v.p[1]); if (m < miss) { miss = m; t = k; } } if (dd < 1e-9 && miss > 2) continue;
      const lim = Math.max(1.15, 11 / px); if (miss < lim && (!best || miss + t * .012 < best.s)) best = { s: miss + t * .012, o, v }; }
    return best;
  }
  // ---------- labels follow the view
  st.after.push(() => { const L = B.map(o => ({ o, p: st.project(o.top) })), taken = []; for (const { o, p } of L) { const far = camera.position.distanceTo(o.top), show = p.on && far > 70 && !layerRow; o.lab.style.display = show ? '' : 'none'; if (!show) continue; const w = o.lab._w ||= o.lab.offsetWidth || 90; let y = p.y - 20; for (const q of taken) if (Math.abs(q.x - p.x) < (q.w + w) / 2 + 4 && Math.abs(q.y - y) < 40) y = q.y + (y < q.y ? -42 : 42); taken.push({ x: p.x, y, w }); const x = clamp(p.x, w / 2 + 4, el.clientWidth - w / 2 - 4); o.lab.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-50%)`; } });
  let layerRow = false;

  // ---------- the season
  const SEASON = [[1, '#7f9550'], [70, '#7fa04a'], [110, '#8fa552'], [140, '#b9ad66'], [175, '#d2b878'], [260, '#cdb173'], [300, '#bfa66c'], [325, '#97995a'], [366, '#7f9550']];
  const DEFAULT = { dev: 0, canopy: 0, leafYear: 3, heightIn: 36, berry: 0, color: 0, clusters: 0, soil: { water: .7 }, cover: { kind: 'mix', heightIn: 4, frac: .8, greenness: 1, biomass: 500 }, floor: 'cover' };
  let cur = null; const sunCol = new THREE.Color();
  function update(u = {}) {
    cur = { ...(cur || {}), ...u }; const date = cur.date || new Date().toISOString().slice(0, 10), doy = dayOfYear(date), states = cur.states || {}, layer = cur.layer;
    ramp(SEASON, doy, land.material.color); const S = sunAt(date, O[0]); sunDir.copy(S.dir); aim(true);
    sun.color.set(mix('#ffe2b8', '#fff6e6', smooth(20, 60, S.el))); sunCol.copy(sun.color); sky.userData.u.sunDir.value.copy(sunDir); sky.userData.u.cloud.value = lerp(.56, .3, smooth(15, 60, S.el)); dim(); photoDay();
    for (const [m, sp] of treeMats) ramp(sp.season, doy, m.color); if (hillTrees) ramp([[1, '#5d7340'], [110, '#6c8a45'], [170, '#5f7a40'], [290, '#667539'], [366, '#5d7340']], doy, hillTrees.color);
    let grazing = null, count = 0;
    for (const o of B) {
      const s = { ...DEFAULT, ...(states[o.b.id] || {}) }; s.cover = { ...DEFAULT.cover, ...s.cover }; s.soil = { ...DEFAULT.soil, ...s.soil }; o.state = s; if (s.sheep?.count > 0) { grazing = o; count = s.sheep.count; }
      floor(o, s, doy); if (o.planted) vines(o, s); heat(o, layer?.grids?.[o.b.id]);
    }
    for (const [m, { bare }] of treeMats) m.userData.u.uDrop.value = !bare ? 0 : (doy < 200 ? 1 - smooth(bare[2], bare[3], doy) : smooth(bare[0], bare[1], doy)) * 1.01;
    setFlock(grazing, count); near.sync(); st.shadows(); st.ask();
  }
  function floor(o, s) {
    if (o.seen) { const days = (new Date(cur.date) - new Date(o.plan.date)) / 864e5; o.seen.visible = !(Math.abs(days) > 75); }
    const c = s.cover, f = s.floor || 'cover', wet = clamp(s.soil.water ?? .6), none = c.kind === 'none' || f === 'tilled' || f === 'bare', fr = none ? 0 : clamp(c.frac ?? .7), green = clamp(c.greenness ?? 1), h = Math.max(0, c.heightIn ?? 4) / 12;
    o.soil.material.color.copy(mix('#b39b7a', '#7f6b55', wet));
    const sod = mix('#c7ad6f', o.planted ? '#9ab552' : '#93b04c', green); if (f === 'rolled') sod.lerp(new THREE.Color('#b8a468'), .55); if (f === 'residue' || f === 'mowed') sod.lerp(new THREE.Color('#c0ad72'), .28); if (f === 'grazed') sod.lerp(new THREE.Color('#8f8a55'), .35);
    o.sod.material.color.copy(sod); o.sod.material.opacity = none ? 0 : clamp(.25 + fr * .6); o.sod.visible = !none;
    if (f === 'tilled') o.soil.material.color.multiplyScalar(.85);
    const kind = ['mix', 'legume', 'grass', 'brassica', 'resident'].includes(c.kind) ? c.kind : 'mix', bloom = clamp(c.bloom ?? (green > .45 ? smooth(1, 2.2, h) : 0)), t = coverTex(kind, bloom), m = o.tuft.material;
    if (m.map !== t) { m.map = t; m.needsUpdate = true; }
    const hh = f === 'rolled' ? Math.min(h, .3) : f === 'mowed' || f === 'grazed' ? Math.min(Math.max(h, .18), .5) : h; o.tuft.count = hh < .08 ? 0 : Math.round(o.tufts.length * clamp(fr * 1.05)); const wide = clamp(1.45 + hh * .45, 1.4, 3); m.userData.grow.value.set(wide, Math.max(.22, hh * 1.12), wide);
    m.color.copy(mix('#e2c88c', kind === 'grass' ? '#b3cf5a' : '#a9c859', green)); o.lab.lastChild.textContent = o.planted ? '' : c.kind === 'none' ? 'Open ground' : 'Cover crop';
  }
  function vines(o, s) {
    const L = s.leafYear || 3, wire = clamp((s.heightIn ?? 36) / 35), dev = s.dev ?? 0, can = clamp(s.canopy ?? 0), leafy = dev >= .95 && dev < 5.02 && can > .02, arm = clamp((L - 1.5) / 1.4) * smooth(.75, 1, wire), th = clamp((s.trunkIn ?? .5 + L * .3) / 1.2, .35, 2.6);
    o.trunk.material.userData.grow.value.set(th, Math.max(.35, wire), th); o.arms.visible = arm > .05; o.arms.material.userData.grow.value.set(Math.max(.05, arm), clamp(th, .5, 1.6), clamp(th, .5, 1.6));
    for (const m of [o.arms, o.leaf, o.cane, o.fruit]) m.position.y = (Math.max(.35, wire) - 1) * 2.95;
    const wx = lerp(.22, 1, Math.max(arm, .1)), up = lerp(.16, 1, smooth(0, .85, can)); o.leaf.visible = leafy;
    if (leafy) { const fall = smooth(4.55, 5, dev), m = o.leaf.material; m.userData.grow.value.set(wx * lerp(.72, 1, up), up * lerp(1, .86, fall), lerp(.4, 1, up)); m.alphaTest = m.userData.depth.alphaTest = .4; m.map.offset.set(0, 0);
      ramp(o.red ? [[1, '#c3d873'], [1.6, '#8fbb4c'], [2.2, '#6f9f3f'], [3.4, '#63903a'], [4.1, '#8a9a3c'], [4.5, '#c98a35'], [4.8, '#b4492c'], [5, '#8d4128']] : [[1, '#cfe07e'], [1.6, '#a0c654'], [2.2, '#82ad47'], [3.4, '#779f42'], [4.1, '#a5ab43'], [4.5, '#dcc04a'], [4.8, '#d9a93a'], [5, '#b08637']], dev, m.color); m.emissive.copy(m.color).multiplyScalar(.1); o.leaf.count = Math.round(o.vines.length * (fall > .6 ? lerp(1, .35, (fall - .6) / .4) : 1)); }
    // Bare canes stand until pruning; the simulation can say they are gone with `pruned`
    const canes = !leafy && (s.pruned === false || (s.pruned == null && (dev >= 4.9 || (dev < .95 && dayOfYear(cur.date) > 300)))); o.cane.visible = canes || (leafy && can < .5 && up < .5 && L > 1); o.cane.material.userData.grow.value.set(Math.max(.25, wx), canes ? lerp(.35, .95, clamp(L / 4)) : up * .8, 1); o.cane.count = Math.round(o.vines.length * clamp((L - 1) * .4, .08, 1));
    const fr = clamp(s.berry ?? 0); o.fruit.visible = leafy && fr > .15 && (s.clusters ?? 0) > .5; if (o.fruit.visible) { const k = lerp(.45, 1.15, fr); o.fruit.material.userData.grow.value.set(Math.max(.5, wx), k, 1); o.fruit.material.color.copy(o.red ? ramp([[0, '#9cc45c'], [.4, '#94506a'], [1, '#3a1f45']], s.color ?? 0) : ramp([[0, '#a9cd63'], [1, '#e3c456']], s.color ?? 0)); o.fruit.count = Math.round(o.vines.length * clamp((s.clusters ?? 8) / 14, .2, 1)); }
    // Drone photos show cartons on most young vines, coming off as vines reach the wire
    if (o.plan) { o.tube.visible = L <= 3 && s.tubes !== 0; return; }
    const share = s.tubes != null ? clamp(+s.tubes) : L <= 1 ? 1 : L === 2 ? .72 : L === 3 ? .45 : 0; o.tube.count = Math.round(o.vines.length * share); o.tube.visible = share > 0;
  }
  // Risk colours: painted on the floor and on the leaves above it
  function heat(o, grid) {
    const cells = grid?.cells; if (!cells?.length) { if (o.heat) o.heat.visible = false; if (o.heated && o.leaf) { for (let i = 0; i < o.vines.length; i++) o.leaf.setColorAt(i, col.set('#fff')); o.leaf.instanceColor.needsUpdate = true; } o.heated = false; return; }
    const X = o.P.map(p => p[0]), Z = o.P.map(p => p[1]), x0 = Math.min(...X), x1 = Math.max(...X), z0 = Math.min(...Z), z1 = Math.max(...Z), W = 256, H = Math.max(32, Math.round(W * (z1 - z0) / (x1 - x0))), pts = cells.map(c => [...XZ([c.lat, c.lon]), c.v]), R = Math.max(8, (grid.cellFt || 20) * 1.15);
    const val = (x, z) => { let s = 0, w = 0; for (const [a, b, v] of pts) { const d = ((a - x) ** 2 + (b - z) ** 2) / (R * R); if (d < 6) { const k = Math.exp(-d * 1.6); s += k * v; w += k; } } if (w > 1e-4) return s / w; let best = 1e12, bv = 0; for (const [a, b, v] of pts) { const d = (a - x) ** 2 + (b - z) ** 2; if (d < best) { best = d; bv = v; } } return bv; };
    const G = 48, gh = Math.max(8, Math.round(G * H / W)), c = o.heatC ||= document.createElement('canvas'); c.width = G; c.height = gh; const g = c.getContext('2d'), im = g.createImageData(G, gh); for (let j = 0; j < gh; j++) for (let i = 0; i < G; i++) { ramp(RISK, val(lerp(x0, x1, (i + .5) / G), lerp(z0, z1, (j + .5) / gh)), col); const k = (j * G + i) * 4, h = col.getHex(); im.data.set([h >> 16, h >> 8 & 255, h & 255, 255], k); } g.putImageData(im, 0, 0);
    if (!o.heat) { const geo = T.drape(o.P, .34), p = geo.attributes.position, uv = geo.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) - x0) / (x1 - x0), 1 - (p.getZ(i) - z0) / (z1 - z0)); const t = texture(c); t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; o.heat = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: .74, side: THREE.DoubleSide, toneMapped: false })); o.heat.renderOrder = 2; o.g.add(o.heat); }
    o.heat.visible = true; o.heat.material.map.needsUpdate = true; o.heated = true;
    if (o.leaf) { o.vines.forEach((v, i) => o.leaf.setColorAt(i, ramp(RISK, val(...v.p), col).multiplyScalar(1.9))); o.leaf.instanceColor.needsUpdate = true; if (o.leaf.visible) o.leaf.material.color.set('#e8e8da'); }
    o.tuft.count = Math.round(o.tuft.count * .35);
  }
  let dark = false;
  function dim() { const S = sunAt(cur?.date || '2026-06-21', O[0]).el; sun.intensity = (dark ? 1.9 : 2.5) * lerp(1.15, 1.05, smooth(15, 60, S)); hemi.intensity = (dark ? 1.05 : 1.55) * lerp(1.65, 1, smooth(15, 50, S)); hemi.color.set(dark ? '#8fa9d8' : '#dcebff'); scene.fog.color.set(dark ? '#26343c' : '#dfe8e2'); hills?.material.color.set(dark ? '#2c3f41' : '#93a98f'); hills2?.material.color.set(dark ? '#33464d' : '#b4c6c6'); if (dark) sun.color.set('#ffd9ae'); }
  st.onTheme(d => { dark = d; dim(); });

  // ---------- picking and views
  let chosen = null;
  function select(id) { chosen = id; for (const o of B) { o.edge.visible = o.b.id === id; o.lab.setAttribute('aria-pressed', o.b.id === id); } st.ask(); }
  function pick(kind, id) { if (kind === 'block') select(id); onPick?.(kind, id); }
  const ray = new THREE.Raycaster();
  // Tap a tree or a building to read what it is, and whether that came from the photos or is a guess
  const tag = document.createElement('div'); tag.className = 'v3-tag'; tag.hidden = true; tag.setAttribute('role', 'status'); st.overlay.append(tag); let tagAt = null;
  function name(at, f, kind) { tagAt = at; tag.hidden = !at; if (at) { const n = kind ? kind[0].toUpperCase() + kind.slice(1) : f.name; tag.innerHTML = '<b></b><span></span>'; tag.firstChild.textContent = kind === 'hedge' || SPECIES[kind]?.tall < 10 ? f.name || n : n; tag.lastChild.textContent = f.sure ? f.sure[0].toUpperCase() + f.sure.slice(1) : ''; } st.ask(); }
  st.after.push(() => { if (!tagAt) return; const p = st.project(tagAt); tag.style.display = p.on ? '' : 'none'; tag.style.transform = `translate(${clamp(p.x, 80, el.clientWidth - 80).toFixed(1)}px,${Math.max(24, p.y - 16).toFixed(1)}px) translate(-50%,-100%)`; });
  const treeHit = far => { let best = null; for (const s of spots) { const h = s.top || 5, w = s.wide * .8, c = V(s.x, s.y + h * .6, s.z), o = ray.ray.origin, d = ray.ray.direction, k = V(w, h * .45, w), q = o.clone().sub(c).divide(k), e = d.clone().divide(k), a = e.dot(e), b = q.dot(e), D = b * b - a * (q.dot(q) - 1); if (D < 0) continue; const t = (-b - Math.sqrt(D)) / a; if (t > 0 && t < far && (!best || t < best.t)) best = { t, s }; } return best?.s; };
  st.tap(n => { ray.setFromCamera(n, camera); name(null); const sx = (n.x + 1) / 2 * el.clientWidth, sy = (1 - n.y) / 2 * el.clientHeight, on = flags.find(f => f.style.display !== 'none' && !f._c.includes('row') && Math.abs(f._at.x - sx) < 20 && Math.abs(f._at.y - sy) < 14);
    if (on) { const o = B.find(o => o.byN?.has(+on._t)); if (o) return onPick?.('vine', o.b.id, +on._t); } if (sheepOn && ray.intersectObjects(flock.map(s => s.m), true).length) return pick('sheep', flock.o.b.id); const hit = T.hit(ray.ray, 1.5), s = treeHit(hit ? hit.distanceTo(ray.ray.origin) + 1 : 1e9), vn = !s && vineAt(); if (vn) return onPick?.('vine', vn.o.b.id, vn.v.n); if (s) return name(V(s.x, s.y + s.top, s.z), s.f, s.kind); if (!hit) return; const h = tapped.find(q => inside(hit.x, hit.z, q.P)); if (h) return name(V(hit.x, h.y, hit.z), h.f); const o = B.find(o => inside(hit.x, hit.z, o.P)); if (o) pick('block', o.b.id); });
  let name3 = 'all'; const fit = (cx, cz, r, pitch, yaw, ms) => { const t = V(cx, ht(cx, cz), cz), a = Math.min(1, camera.aspect * (name3 === 'one' ? .95 : .8)), d = r / Math.tan(camera.fov * Math.PI / 360) / a; st.moveTo(V(cx + Math.sin(yaw) * Math.cos(pitch) * d, Math.sin(pitch) * d, cz + Math.cos(yaw) * Math.cos(pitch) * d), t, ms); };
  let started = false;
  function view(name, ms = started ? 900 : 0) {
    started = true; const o = B.find(o => o.b.id === name); layerRow = name === 'row' || name === 'sheep'; 
    if (name === 'top') return fit(C.x, C.z, span * .56, 1.5607, 0, ms);
    if (name === 'row') { const k = B.find(o => o.b.id === chosen && o.planted) || B.find(o => o.planted) || B[0]; if (!k) return; const m = k.mids[Math.floor(k.mids.length * .45)] || k.R.rows[0], e = m.a + Math.min(26, (m.b - m.a) * .15), p = t => [t * k.R.d[0] + m.s * k.R.n[0], t * k.R.d[1] + m.s * k.R.n[1]], up = k.R.d[1] < 0 ? 1 : -1, [x, z] = p(up > 0 ? e : m.b - (e - m.a)), [tx, tz] = p(up > 0 ? e + 26 : m.b - (e - m.a) - 26); return st.moveTo(V(x, ht(x, z) + 5.6, z), V(tx, ht(tx, tz) + 3.4, tz), ms); }
    if (name === 'sheep') { if (!flock.length) return view('all', ms); const c = flock.reduce((v, s) => v.add(s.m.position), V()).divideScalar(flock.length), R = flock.o.R; return st.moveTo(c.clone().add(flock.o.planted ? V(-R.d[0] * 24, 7.5, -R.d[1] * 24) : V(-R.d[0] * 12 - R.n[0] * 17, 7, -R.d[1] * 12 - R.n[1] * 17)), c.clone().setY(c.y + 1.4), ms); }
    name3 = o ? 'one' : 'all'; if (o) { const X = o.P.map(p => p[0]), Z = o.P.map(p => p[1]); return fit(...mid(o.P), Math.max(Math.max(...X) - Math.min(...X), Math.max(...Z) - Math.min(...Z)) * .5, .62, .25, ms); }
    // Whole vineyard: turn and back off just enough that every block fills the frame
    const pts = B.flatMap(o => o.P), tall = camera.aspect < 1.1, tan = Math.tan(camera.fov * Math.PI / 360), pitch = tall ? .8 : .66; let best = null;
    for (const yaw of tall ? [.3, .7, 1.1, 1.45, -.4, -.9] : [.3]) {
      let t = V(C.x, 0, C.z), d = span; const back = V(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)), right = V(Math.cos(yaw), 0, -Math.sin(yaw)), up = back.clone().cross(right);
      for (let i = 0; i < 12; i++) {
        let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
        for (const [x, z] of pts) { const v = V(x, 0, z).sub(t), k = (d - v.dot(back)) * tan, a = v.dot(right) / k / camera.aspect, b = v.dot(up) / k; x0 = Math.min(x0, a); x1 = Math.max(x1, a); y0 = Math.min(y0, b); y1 = Math.max(y1, b); }
        t.addScaledVector(right, (x0 + x1) / 2 * d * tan * camera.aspect * .9).addScaledVector(V(-Math.sin(yaw), 0, -Math.cos(yaw)), (y0 + y1) / 2 * d * tan / Math.sin(pitch) * .9);
        d *= lerp(1, Math.max((x1 - x0) / 2 / .9, (y1 - y0) / 2 / .8), .8);
      }
      if (!best || d < best.d * .97) best = { t, d, back };
    }
    st.moveTo(best.t.clone().addScaledVector(best.back, best.d), best.t, ms);
  }
  update({}); view('all', 0);
  return { update, view, select, setGround, setVines, pickVine, numbers: on => { numbersOn = on; st.ask(); }, chosenVine: () => one1?.v.n ?? null, resize: st.resize, _T: T, info: () => ({ triangles: renderer.info.render.triangles, calls: renderer.info.render.calls, near: near.info(), vines: B.map(o => [o.b.name, o.vines.length, o.tufts.length]) }), _st: st, dispose() { sheepOn = false; clearTimeout(settle); settle = -1; near.dispose(); [gritG, gritS, gritR, sprig, gravelBark].forEach(t => t.dispose()); photo?.tex.dispose(); [leafTex, caneTex, clusterTex, soilTex, sodTex, gravel, ...covers.values()].forEach(t => t.dispose()); sg.body.dispose(); sg.head.dispose(); st.dispose(); } };
}
