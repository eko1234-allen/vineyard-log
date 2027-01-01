// Real shapes for whatever is close to the camera in the vineyard view: leaves with veins and curl, canes, berries,
// trunks, wires, cover crop plants, stones. Farther off, field3d.js draws lighter versions of the same things.
// Every plant is built once at full size; a few numbers per block then set how much of it has grown (see `grow`).
import * as THREE from 'three';
import { clamp, lerp, smooth, V, TAU, rng, canvas, texture, leafOutline, bothSides } from './kit3d.js?v=2027010101';
import { drawLeafFace } from './vine3d.js?v=2027010101';

// Same answer every time for the same plant position, so plants stay put as the camera moves
export const hash = (a, b = 0, c = 0) => { let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 1274126177); h = Math.imul(h ^ h >>> 13, 1103515245); return ((h ^ h >>> 16) >>> 0) / 4294967296; };

// ---------- geometry with two extra facts per corner: where it is attached, and [feet along the shoot, random, shoot x]
export class Bag {
  constructor() { this.p = []; this.n = []; this.u = []; this.c = []; this.b = []; this.k = []; this.i = []; }
  get count() { return this.p.length / 3; }
  vert(p, n, u, v, c, b, k) { this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z); this.u.push(u, v); this.c.push(c[0], c[1], c[2]); this.b.push(b.x, b.y, b.z); this.k.push(k[0], k[1], k[2]); return this.count - 1; }
  tube(pts, rad, { sides = 6, color = [1, 1, 1], len = 0, rand = 1, sx = 0, rough = 0, cap = false } = {}) {
    const N = pts.length, d = V(), s = V(), t = V(), nn = V(), start = this.count; let run = 0; s.set(1, 0, .01);
    for (let i = 0; i < N; i++) {
      if (i) run += pts[i].distanceTo(pts[i - 1]);
      d.copy(pts[Math.min(N - 1, i + 1)]).sub(pts[Math.max(0, i - 1)]).normalize(); s.addScaledVector(d, -s.dot(d)); if (s.lengthSq() < 1e-4) s.set(0, 0, 1).addScaledVector(d, -d.z); s.normalize(); t.crossVectors(d, s);
      const R = rad(i / (N - 1));
      for (let j = 0; j <= sides; j++) { const a = j / sides * TAU, q = R * (1 + rough * Math.sin(j % sides * 2.4 + i * 1.1) * Math.sin(i * .9 + j % sides * 4)); nn.copy(s).multiplyScalar(Math.cos(a)).addScaledVector(t, Math.sin(a)); this.vert(pts[i].clone().addScaledVector(nn, q), nn, j / sides, run * 1.5, color, pts[i], [len ? run : 0, rand, sx]); }
      if (i) for (let j = 0; j < sides; j++) { const a = start + (i - 1) * (sides + 1) + j, b = a + sides + 1; this.i.push(a, a + 1, b, b, a + 1, b + 1); }
    }
    if (cap) { const o = this.vert(pts[N - 1], d, .5, .5, color, pts[N - 1], [len ? run : 0, rand, sx]); for (let j = 0; j < sides; j++) this.i.push(o - sides - 1 + j, o - sides + j, o); }
    return this;
  }
  // A ready-made shape {p, n, u, i} moved into place
  add(shape, m, { color = [1, 1, 1], base, k = [0, 1, 0] }) {
    const nm = new THREE.Matrix3().getNormalMatrix(m), o = this.count, P = V(), N = V();
    for (let i = 0; i < shape.p.length / 3; i++) this.vert(P.fromArray(shape.p, i * 3).applyMatrix4(m), N.fromArray(shape.n, i * 3).applyMatrix3(nm).normalize(), shape.u[i * 2], shape.u[i * 2 + 1], color, base, k);
    for (const x of shape.i) this.i.push(o + x);
    return this;
  }
  done() { const g = new THREE.BufferGeometry(), A = (n, a, s) => g.setAttribute(n, new THREE.Float32BufferAttribute(a, s)); A('position', this.p, 3); A('normal', this.n, 3); A('uv', this.u, 2); A('color', this.c, 3); A('aBase', this.b, 3); A('aK', this.k, 3); g.setIndex(this.i); return g; }
}
const shapeOf = g => { const n = g.attributes.position.count; return { p: g.attributes.position.array, n: g.attributes.normal.array, u: g.attributes.uv.array, i: g.index ? g.index.array : Array.from({ length: n }, (_, i) => i) }; };
// Curled leaf blade on a grid; the outline comes from a mask picture. Stem at the origin, tip toward +x.
function blade(nx, ny) {
  const g = new THREE.PlaneGeometry(1.5, 1.5, nx, ny).rotateX(-Math.PI / 2).translate(.4, 0, 0), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getZ(i), r = Math.abs(y); p.setY(i, .26 * r - .42 * r * r - .2 * x * x + (nx > 2 ? .035 * Math.sin(x * 9 + y * 7) : 0)); }
  g.computeVertexNormals(); return shapeOf(g);
}
// Small round things: few sides, smooth shading
const bead = () => shapeOf(new THREE.SphereGeometry(1, 7, 5));
const sphere = d => { const g = new THREE.IcosahedronGeometry(1, d); g.setAttribute('normal', g.attributes.position.clone()); return shapeOf(g); };

// ---------- the shader part. Uniforms: uLen feet of shoot grown, uSize leaf size, uDrop share fallen, uArm reach along the wire,
// uWire how far up to the wire a young vine is, uRange nearest and farthest distance at which this version is drawn.
export function grow(mat, eye, range, { center = 3, ramp = .7, wood = false } = {}) {
  const u = mat.userData.u = { uLen: { value: 9 }, uSize: { value: 1 }, uDrop: { value: 0 }, uArm: { value: 9 }, uWire: { value: 1 }, uEye: eye, uRange: { value: range } };
  const hook = sh => {
    if (mat.side === THREE.DoubleSide && sh.fragmentShader.includes('<normal_fragment_begin>') && !mat.userData.flip) bothSides(sh);
    Object.assign(sh.uniforms, u); if (mat.map && !mat.alphaMap) keepFull(sh);
    sh.vertexShader = 'attribute vec3 aBase; attribute vec3 aK; uniform float uLen, uSize, uDrop, uArm, uWire; uniform vec3 uEye; uniform vec2 uRange;\n' + sh.vertexShader.replace('#include <begin_vertex>', `
      vec3 bb = aBase; ${wood ? 'bb.x = clamp(bb.x, -uArm, uArm);' : ''}
      vec3 transformed = bb + (position - aBase) * uSize * clamp((uLen - aK.x) / ${ramp.toFixed(2)}, 0., 1.) * step(uDrop, aK.y) * step(abs(aK.z), uArm);
      transformed.y ${wood ? '*= uWire' : '+= (uWire - 1.) * 2.95'};
      #ifdef USE_INSTANCING
        float away = distance((modelMatrix * instanceMatrix * vec4(0., ${center.toFixed(1)}, 0., 1.)).xyz, uEye);
        if (away < uRange.x || away >= uRange.y) transformed = vec3(0.);
      #endif`);
  };
  const key = 'near' + center + ramp + wood; mat.onBeforeCompile = hook; mat.customProgramCacheKey = () => key + (mat.userData.flip ? 'f' : '');
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: mat.alphaMap ? null : mat.map, alphaMap: mat.alphaMap, alphaTest: mat.alphaTest, side: THREE.DoubleSide }); depth.onBeforeCompile = hook; depth.customProgramCacheKey = () => key + 'd';
  mat.userData.depth = depth; return mat;
}

// See-through leaf pictures thin out as they shrink; this keeps far rows and trees as full as near ones
export const keepFull = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <alphatest_fragment>', `#ifdef USE_MAP
    { vec2 tx = vMapUv * 256.; float ml = max(0., .5 * log2(max(dot(dFdx(tx), dFdx(tx)), dot(dFdy(tx), dFdy(tx))))); diffuseColor.rgb /= max(.2, diffuseColor.a); diffuseColor.a *= 1. + ml * .45; }
  #endif
  #include <alphatest_fragment>`); };

// ---------- pictures
export function leafPictures() {
  const S = 512, face = canvas(S, S, g => drawLeafFace(g, S, new THREE.Color('#c2c6b0'), [], 5));
  const mask = canvas(S, S, g => { g.fillStyle = '#000'; g.fillRect(0, 0, S, S); g.fillStyle = '#fff'; g.beginPath(); leafOutline(1).forEach(([x, y], i) => { const a = (x + .35) / 1.5 * S, b = S - (y + .75) / 1.5 * S; i ? g.lineTo(a, b) : g.moveTo(a, b); }); g.fill(); });
  const m = texture(mask); m.colorSpace = THREE.NoColorSpace; return { map: texture(face), alphaMap: m };
}
// A sprig of whole leaves, nothing cut off at the edge, for plants farther away
export function sprigTexture(leaf = 'grape', seed = 3) {
  const r = rng(seed);
  return texture(canvas(256, 256, (g, w) => {
    const n = leaf === 'grape' ? 26 : 110;
    for (let i = 0; i < n; i++) {
      const a = r(TAU), t = Math.sqrt(r()) * w * (leaf === 'grape' ? .32 : .41), v = Math.round(lerp(120, 250, i / n) * r(.88, 1)), x = w / 2 + Math.cos(a) * t, y = w / 2 + Math.sin(a) * t;
      g.save(); g.translate(x, y); g.rotate(r(TAU)); g.fillStyle = `rgb(${v},${v},${Math.round(v * .92)})`; g.beginPath();
      if (leaf === 'grape') { const q = r(38, 54); leafOutline(0).forEach(([p, s], k) => k ? g.lineTo((p - .4) * q, s * q) : g.moveTo((p - .4) * q, s * q)); } else g.ellipse(0, 0, r(9, 14), r(4.5, 7), 0, 0, TAU);
      g.fill(); g.restore();
    }
  }));
}
// Height picture of crumbs or stones, used both to bump the ground and to shade it
export function gritTexture(kind = 'soil', seed = 11) {
  const r = rng(seed), S = 1024, t = texture(canvas(S, S, g => {
    const stone = kind === 'gravel'; g.fillStyle = stone ? '#4a4a4a' : '#747474'; g.fillRect(0, 0, S, S);
    const n = stone ? 9000 : kind === 'grass' ? 2600 : 8000;
    for (let i = 0; i < n; i++) {
      const big = Math.pow(r(), 4), q = stone ? 5 + 9 * big : 2.5 + 15 * big, x = r(S), y = r(S), v = stone ? r(120, 235) : r(105, 190), a = r(TAU), f = r(.6, 1);
      for (const dx of x < 30 ? [0, S] : x > S - 30 ? [0, -S] : [0]) for (const dy of y < 30 ? [0, S] : y > S - 30 ? [0, -S] : [0]) {
        g.save(); g.translate(x + dx, y + dy); g.rotate(a); g.scale(1, f);
        const k = g.createRadialGradient(-q * .15, -q * .15, 0, 0, 0, q); k.addColorStop(0, `rgba(${v},${v},${v},1)`); k.addColorStop(.72, `rgba(${v * .86},${v * .86},${v * .86},.95)`); k.addColorStop(1, `rgba(40,40,40,${stone ? .8 : .25})`);
        g.fillStyle = k; g.beginPath(); g.arc(0, 0, q, 0, TAU); g.fill(); g.restore();
      }
    }
    if (kind !== 'gravel') for (let i = 0; i < (kind === 'grass' ? 16000 : 1700); i++) { const v = r(70, 235), x = r(S), y = r(S), a = r(TAU), l = r(7, 26); g.strokeStyle = `rgba(${v},${v},${v},.75)`; g.lineWidth = r(1, 2.6); g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a) * l * .5 + r(-4, 4), y + Math.sin(a) * l * .5 + r(-4, 4), x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); }
  }), { repeat: true, aniso: 8 });
  t.colorSpace = THREE.NoColorSpace; return t;
}
// Adds the grit to a ground material, fading out before its repeats could show
export function gritty(mat, tex, repeat, { bump = 2, strength = .9 } = {}) {
  mat.bumpMap = tex.clone(); mat.bumpMap.repeat.set(repeat, repeat); mat.bumpMap.needsUpdate = true; mat.bumpScale = bump;
  mat.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
    { float near1 = ${strength.toFixed(2)} * (1. - smoothstep(25., 190., length(vViewPosition))); float g1 = texture2D(bumpMap, vBumpMapUv).r, g2 = texture2D(bumpMap, vBumpMapUv * .37 + .31).r; diffuseColor.rgb *= mix(1., .28 + 1.0 * g1 + .5 * g2, near1); }`); };
  mat.customProgramCacheKey = () => 'grit' + strength; return mat;
}

// ---------- one grapevine, full grown, as four pieces
export function vineGeometry(seed, spacing, close) {
  const r = rng(seed), leaf = new Bag(), shoot = new Bag(), wood = new Bag(), fruit = new Bag(), L = blade(close ? 4 : 2, close ? 4 : 1), berry = close ? bead() : sphere(0), M = new THREE.Matrix4(), E = new THREE.Euler(0, 0, 0, 'YZX'), Q = new THREE.Quaternion();
  const reach = spacing * .47, bark = () => { const v = r(.82, 1.12); return [v, v * .98, v * .95]; };
  const tp = Array.from({ length: close ? 13 : 5 }, (_, i) => { const t = i / (close ? 12 : 4); return V(Math.sin(t * 6 + seed) * .07 * Math.sin(t * Math.PI), lerp(-.1, 2.95, t), Math.cos(t * 5 + seed) * .06 * Math.sin(t * Math.PI)); });
  wood.tube(tp, t => .085 * (1.45 - .5 * t + .35 * Math.exp(-((t - .13) ** 2) / .002)), { sides: close ? 10 : 5, color: bark(), rough: close ? .16 : 0 });
  for (const s of [-1, 1]) { const n = close ? 12 : 4; wood.tube(Array.from({ length: n + 1 }, (_, i) => { const t = i / n; return V(s * reach * t, 2.95 + .05 * Math.sin(t * 9 + seed) * t - .1 * (1 - smooth(0, .15, t)), .035 * Math.sin(t * 8 + s)); }), t => .062 - .024 * t, { sides: close ? 8 : 4, color: bark(), rough: close ? .2 : 0, cap: true }); }
  for (const s of [-1, 1]) for (let j = 0; j < 6; j++) {
    const x = s * lerp(.12, reach - .08, j / 5) + r(-.05, .05), root = V(x, 2.97, r(-.02, .02)), end = root.clone().add(V(r(-.06, .06), .2, r(-.05, .05)));
    wood.tube([root, root.clone().lerp(end, .5).add(V(r(-.02, .02), 0, 0)), end], t => .034 - .01 * t, { sides: close ? 6 : 3, color: bark(), sx: Math.abs(x), cap: true });
    for (let q = 0; q < (r() < .4 ? 2 : 1); q++) {
      const lean = r(-.13, .13), wob = r(9), out = r(-.12, .12), side = r() < .5 ? -1 : 1, full = r(3.6, 4.7), n = close ? 16 : 7, path = t => { const h = t * full, y = 3.15 + h, over = Math.max(0, y - 6.3); return V(end.x + lean * h + .06 * Math.sin(h * 2.1 + wob), y - over * .75, end.z + out * Math.min(1, h) + .06 * Math.cos(h * 1.7 + wob) + side * over * .7); }, pts = Array.from({ length: n + 1 }, (_, i) => path(i / n)), id = r(), sx = Math.abs(x);
      shoot.tube(pts, t => .017 - .011 * t, { sides: close ? 5 : 3, len: 1, rand: id, sx, color: bark() });
      for (let h = .12, k = 0; h < full; h += close ? .25 : .3, k++) for (let e = 0; e < (k < 9 && r() < .5 ? 2 : 1); e++) {
        const p = path(h / full), front = (k + e) % 2 ? 1 : -1, yaw = -front * Math.PI / 2 + r(-1, 1), stem = r(.14, .3) + e * .12, o = V(Math.cos(yaw) * stem, .06 + e * .08, -Math.sin(yaw) * stem).add(p), size = r(.31, .45) * (e ? .72 : 1) * (1 - .35 * h / full), v = r(.8, 1.12), c = [v * r(.95, 1.1), v, v * r(.8, 1)], key = [h, r(), sx];
        leaf.add(L, M.compose(o, Q.setFromEuler(E.set(r(-.45, .45), yaw, -r(.35, 1.05))), V(size, size, size)), { color: c, base: o, k: key });
        if (close) { const d = o.clone().sub(p); shoot.tube([p, p.clone().addScaledVector(d, .5).add(V(0, .02, 0)), o], () => .005, { sides: 3, len: 0, rand: -1, sx, color: [1.1, 1, .8] }); for (let z = shoot.k.length - 36; z < shoot.k.length; z += 3) shoot.k[z] = h; }   // -1: leaf stems go when the leaves do
      }
      // Clusters hang from the second and third nodes
      if (q === 0 && r() < .85) { const top = path(.42 / full).add(V(r(-.04, .04), -.05, side * r(.1, .2))), id2 = r(), long = r(.42, .58), wide = r(.13, .17), nb = close ? 52 : 14, col = r(.85, 1.1);
        for (let b = 0; b < nb; b++) { const t = (b + .5) / nb, a = b * 2.4, w = wide * (1 - t * .72) * (t < .12 ? .7 : 1), s = close ? r(.029, .037) : .055, vv = col * r(.82, 1.15); fruit.add(berry, M.compose(V(top.x + Math.cos(a) * w, top.y - .06 - t * long, top.z + Math.sin(a) * w), Q.identity(), V(s, s * 1.06, s)), { color: [vv, vv, vv], base: top, k: [0, id2, sx] }); }
        if (close) fruit.tube([path(.42 / full), top, top.clone().add(V(0, -long * .8, 0))], () => .009, { sides: 4, color: [.7, .75, .5], rand: id2, sx }); }
    }
  }
  return { leaf: leaf.done(), shoot: shoot.done(), wood: wood.done(), fruit: fruit.done() };
}
// Wires, drip hose with emitters and a pencil-rod stake: the piece of trellis that belongs to one vine
export function trellisGeometry(spacing) {
  const b = new Bag(), h = spacing / 2, steel = [.62, .63, .64], line = (y, z, q, c, sag = 0) => b.tube([-h, -h / 2, 0, h / 2, h].map(x => V(x, y - sag * (1 - (x / h) ** 2), z)), () => q, { sides: 5, color: c });
  line(2.95, -.06, .008, steel); for (const y of [4, 5, 6]) for (const z of [-.08, .08]) line(y, z, .0055, steel, .03);
  line(1.45, .05, .034, [.035, .035, .04], .05); for (const x of [-.8, .8]) b.tube([V(x, 1.41, .05), V(x, 1.31, .05)], () => .038, { sides: 6, color: [.05, .05, .05], cap: true });
  b.tube([V(.13, -.2, -.05), V(.13, 5.4, -.05)], () => .017, { sides: 5, color: [.34, .2, .14], cap: true });
  return b.done();
}
// Steel T-post with its studs, rusted like the ones in the drone photos
export function postGeometry() {
  const s = new THREE.Shape([[-.075, .02], [.075, .02], [.075, 0], [.012, 0], [.012, -.085], [-.012, -.085], [-.012, 0], [-.075, 0]].map(p => new THREE.Vector2(...p))), g = new THREE.ExtrudeGeometry(s, { depth: 6.6, bevelEnabled: false }).rotateX(-Math.PI / 2), b = new Bag(), sh = shapeOf(g);
  b.add(sh, new THREE.Matrix4(), { base: V() }); const stud = shapeOf(new THREE.BoxGeometry(.04, .05, .03)); for (let y = 1; y < 6.5; y += .7) b.add(stud, new THREE.Matrix4().makeTranslation(0, y, -.03), { base: V(), color: [.8, .8, .8] });
  g.dispose(); return b.done();
}

// ---------- cover crop plants, one unit tall. Colours are light greys, tinted per block and season
export function sproutGeometry(kind, seed, close) {
  const r = rng(seed), b = new Bag(), f = new Bag(), zero = V();
  const strip = (pts, w, c, n = 3) => { const o = b.count, side = V(), d = V(), nn = V(); for (let i = 0; i <= n; i++) { const t = i / n, k = t * (pts.length - 1), a = Math.min(pts.length - 2, Math.floor(k)), p = pts[a].clone().lerp(pts[a + 1], k - a); d.copy(pts[a + 1]).sub(pts[a]).normalize(); side.set(-d.z, 0, d.x); if (side.lengthSq() < 1e-4) side.set(Math.cos(seed + i), 0, Math.sin(seed + i)); side.normalize(); nn.crossVectors(side, d); if (nn.y < 0) nn.negate(); nn.y += .7; nn.normalize(); const q = w(t), v = .55 + .5 * smooth(0, .8, p.y), cc = c.map(x => x * v); b.vert(p.clone().addScaledVector(side, q), nn, 0, t, cc, zero, [0, 1, 0]); b.vert(p.clone().addScaledVector(side, -q), nn, 1, t, cc, zero, [0, 1, 0]); if (i) { const z = o + i * 2; b.i.push(z - 2, z - 1, z, z, z - 1, z + 1); } } };
  const tone = () => { const v = r(.72, 1.08); return [v * r(.92, 1.1), v, v * r(.8, 1)]; }, petal = sphere(0), dot = (p, s, c) => f.add(petal, new THREE.Matrix4().compose(p, new THREE.Quaternion(), V(s, s * .8, s)), { color: c, base: zero });
  if (kind === 'grass') for (let i = 0; i < (close ? 12 : 5); i++) { const a = r(TAU), l = r(.12, .62), h = r(.55, 1), bow = r(.2, .5); strip([V(Math.cos(a) * .03, 0, Math.sin(a) * .03), V(Math.cos(a) * l * .3, h * .6, Math.sin(a) * l * .3), V(Math.cos(a) * l * .7, h, Math.sin(a) * l * .7), V(Math.cos(a) * l * 1.1, h * (1 - bow * .5), Math.sin(a) * l * 1.1)], t => (close ? .022 : .045) * (1 - t * t), tone(), close ? 5 : 2); }
  else if (kind === 'legume') for (let i = 0; i < (close ? 4 : 2); i++) {
    const a = r(TAU), l = r(.15, .55), h = r(.6, 1), at = t => V(Math.cos(a) * l * t + .03 * Math.sin(t * 9), h * t * (1.15 - .15 * t), Math.sin(a) * l * t); if (close) strip([at(0), at(.5), at(1)], () => .012, [.8, .85, .6], 3);
    for (let k = close ? .12 : .25, j = 0; k <= 1; k += close ? .11 : .25, j++) for (const s of [-1, 1]) { const p = at(k), q = a + s * 1.3 + r(-.4, .4) + j, z = (close ? .17 : .3) * (1.15 - k * .5), c = tone(); strip([p, p.clone().add(V(Math.cos(q) * z * .55, .06, Math.sin(q) * z * .55)), p.clone().add(V(Math.cos(q) * z, r(-.02, .06), Math.sin(q) * z))], t => (close ? .062 : .1) * Math.sin(Math.PI * clamp(.12 + t * .86)), c, close ? 4 : 2); }
    for (let k = 0; k < 5; k++) dot(at(.7 + k * .07).add(V(r(-.05, .05), .03, r(-.05, .05))), .028, r() < .6 ? [.42, .2, .62] : [.93, .9, .95]);
  }
  else {
    for (let i = 0, n = close ? 9 : 4; i < n; i++) { const a = i * 2.4 + r(.5), l = r(.32, .55) * (1 - i / n * .45), y = .05 + i / n * .35; strip([V(0, y, 0), V(Math.cos(a) * l * .5, y + .2, Math.sin(a) * l * .5), V(Math.cos(a) * l, y + .12, Math.sin(a) * l)], t => .11 * Math.sin(Math.PI * clamp(.06 + t * .9)) * (close ? 1 + .3 * Math.sin(t * 21) : 1.2), tone(), close ? 6 : 2); }
    strip([V(0, 0, 0), V(.02, .5, .01), V(.05, 1, .02)], t => .02 - .01 * t, [.8, .85, .6], 2); for (let k = 0; k < 14; k++) dot(V(.05 + r(-.12, .12), r(.72, 1.04), r(-.12, .12)), .03, [.97, .78, .06]);
  }
  return { leaf: b.done(), bloom: f.count ? f.done() : null };
}
export function rockGeometry(seed = 5) {
  const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 1 + .2 * Math.sin(x * 4 + seed) * Math.cos(z * 5 + seed) + .12 * Math.sin(y * 7 + x * 3); p.setXYZ(i, x * k, y * k * .62, z * k * .85); } g.computeVertexNormals();
  const b = new Bag(); b.add(shapeOf(g), new THREE.Matrix4(), { base: V() }); g.dispose(); return b.done();
}

// ---------- trees and shrubs, one recipe per species. `r` is the crown radius and `tall` the height of a typical grown one, in feet.
// season: day of year and leaf colour. bare: [day leaves fall, day bare, day new leaves start, day full], or null when evergreen.
const EVER = (a, b) => [[1, a], [110, b], [170, a], [366, a]];
export const SPECIES = {
  'valley oak': { r: 26, tall: 56, trunk: 10, rad: 1.15, tilt: [.6, 1.2], droop: .05, kids: 5, bark: '#8b8276', leaf: [.44, 1], blob: 3.3, season: [[1, '#a89c74'], [75, '#b9bf7c'], [100, '#a3b864'], [150, '#6f8d47'], [260, '#75853f'], [310, '#a98a45'], [366, '#a89c74']], bare: [305, 345, 72, 104] },
  'coast live oak': { r: 20, tall: 34, trunk: 6, rad: 1.1, tilt: [.95, 1.4], droop: .02, kids: 5, bark: '#6d655c', leaf: [.3, .9], blob: 3, dense: 1.25, season: EVER('#55703a', '#7c9248'), bare: null },
  'white alder': { r: 11, tall: 58, leader: 48, rad: .8, bark: '#aaa396', leaf: [.4, 1.1], blob: 2.4, season: [[1, '#8f7f6d'], [55, '#9a8a6c'], [80, '#8fb055'], [150, '#5f8f42'], [280, '#6e8a3f'], [320, '#96894a'], [366, '#8f7f6d']], bare: [310, 340, 58, 88] },
  'willow': { r: 12, tall: 24, stems: 5, trunk: 7, rad: .5, tilt: [.35, .75], droop: -.02, kids: 3, bark: '#877a5e', leaf: [.62, .3], blob: 2.6, season: [[1, '#a99f55'], [50, '#c3c257'], [85, '#a7bb55'], [160, '#7f9f55'], [290, '#a3a04a'], [330, '#c0a646'], [366, '#a99f55']], bare: [318, 350, 45, 72] },
  'bay laurel': { r: 13, tall: 42, stems: 3, trunk: 10, rad: .7, tilt: [.35, .7], droop: 0, kids: 4, bark: '#6b6259', leaf: [.42, .42], blob: 2.6, dense: 1.3, season: EVER('#4d6b34', '#7f9a45'), bare: null },
  'shrub': { r: 3.1, tall: 5, bush: 60, leaf: [.17, .8], blob: .9, bark: '#6b5c4a', season: EVER('#5b7440', '#7d9550'), bare: null },
  'hedge': { r: 3.4, tall: 6.5, bush: 70, leaf: [.17, .8], blob: 1, bark: '#6b5c4a', season: EVER('#5a6b39', '#76893f'), bare: null },
  'lavender': { r: 1.9, tall: 2.6, bush: 46, spiky: true, leaf: [.3, .16], blob: .5, bark: '#7c7462', season: EVER('#8f9c84', '#9aa88a'), bare: null },
  'young tree': { r: 3, tall: 7.5, trunk: 2.2, rad: .12, tilt: [.5, .9], droop: 0, kids: 3, small: .2, bark: '#7d6d5b', leaf: [.24, .8], blob: .9, season: [[1, '#a89c74'], [90, '#a7c063'], [160, '#7a9c4c'], [300, '#a59a48'], [366, '#a89c74']], bare: [312, 338, 74, 100] },
};
export const speciesOf = n => SPECIES[n] ? n : 'valley oak';
export function treeGeometry(kind, seed) {
  const sp = SPECIES[speciesOf(kind)], r = rng(seed), wood = new Bag(), far = new Bag(), near = new Bag(), tips = [], twigs = [], M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), k0 = sp.small || 1;
  const limb = (p, dir, len, rad, depth) => {
    rad = Math.min(rad, [.13, .34, 1, 9][depth] * k0);
    const n = 5, pts = [p.clone()], d = dir.clone(); for (let i = 0; i < n; i++) { d.add(V(r(-.2, .2), r(-.08, .16) - (depth < 2 ? (sp.droop || 0) * 4 : 0), r(-.2, .2))).normalize(); pts.push(pts.at(-1).clone().addScaledVector(d, len / n)); }
    const end = pts.at(-1); wood.tube(pts, t => rad * (depth ? 1 - .4 * t + (depth > 2 ? .5 * Math.exp(-t * 9) : 0) : 1 - .92 * t), { sides: depth > 2 ? 10 : depth > 1 ? 6 : depth ? 4 : 3, rough: depth > 2 ? .1 : 0 });
    if (depth < 2) { end.d = d.clone(); pts[3].d = d.clone(); tips.push(end, pts[3]); if (sp.bare) { const lowp = pts[1].clone().lerp(pts[2], .5); lowp.d = d.clone(); lowp.twig = true; twigs.push(lowp); } } if (!depth) return;
    limb(end.clone().addScaledVector(d, -rad * .5), d, len * .72, rad * .6, depth - 1);   // the limb runs on; the rest branch off along it
    const kids = depth > 2 ? sp.kids : 3, spin = r(TAU); for (let i = 0; i < kids; i++) { const a = spin + i / kids * TAU + r(-.4, .4), tilt = r(...sp.tilt), e = V(Math.cos(a) * Math.sin(tilt), Math.cos(tilt), Math.sin(a) * Math.sin(tilt)).lerp(d, .2).normalize(); limb(pts[depth > 2 ? 4 + i % 2 : 2 + i % 3], e, len * r(.6, .85), rad * r(.34, .46), depth - 1); }
  };
  if (sp.bush) {   // many short stems from the ground, leaves on a dome (or a spray of spikes)
    for (let i = 0; i < sp.bush; i++) { const a = i * 2.4 + r(.4), q = Math.sqrt((i + .5) / sp.bush), up = Math.sqrt(1 - q * q * .82), t = V(Math.cos(a) * q * sp.r * .85, sp.tall * (.2 + .68 * up) * r(.82, 1.08), Math.sin(a) * q * sp.r * .85); tips.push(t); if (!sp.spiky) tips.push(t.clone().multiplyScalar(r(.5, .72)).add(V(r(-.3, .3), r(-.2, .2), r(-.3, .3)))); if (i % 2 === 0) wood.tube([V(Math.cos(a) * .15, -.2, Math.sin(a) * .15), t.clone().multiplyScalar(.5).add(V(0, .3, 0)), t], u => .05 - .035 * u, { sides: 3 }); }
  } else if (sp.leader) {   // one straight stem with tiers of light side branches, narrowing to the top
    const top = sp.leader, P = Array.from({ length: 11 }, (_, i) => { const t = i / 10; return V(Math.sin(t * 5 + seed) * .7 * t, lerp(-.5, top, t), Math.cos(t * 4 + seed) * .7 * t); }); wood.tube(P, t => sp.rad * (1 - .86 * t + .4 * Math.exp(-t * 26)), { sides: 9, rough: .05 }); tips.push(P[10].clone());
    for (let i = 0; i < 30; i++) { const t = lerp(.26, .97, i / 29), f = t * 10, j = Math.min(9, Math.floor(f)), root = P[j].clone().lerp(P[j + 1], f - j), a = i * 2.4 + r(.6), long = (1.6 + 7.4 * Math.sqrt(Math.max(0, 1 - ((t - .52) / .47) ** 2))) * r(.8, 1.15), end = root.clone().add(V(Math.cos(a) * long, long * r(.25, .55), Math.sin(a) * long)), m = root.clone().lerp(end, .5).add(V(0, r(-.3, .5), 0)); wood.tube([root, m, end], u => .17 * (1.1 - t) * (1.5 - 1.2 * u) + .02, { sides: 4 });
      end.d = end.clone().sub(root).normalize(); const half = m.clone().lerp(end, .45); half.d = end.d; tips.push(end, half); for (let q = 0; q < 3; q++) { const b = m.clone().lerp(end, q / 3), e = b.clone().add(V(r(-2.6, 2.6), r(.2, 2.2), r(-2.6, 2.6))); wood.tube([b, e], u => .05 - .035 * u, { sides: 3 }); tips.push(e); } }
  } else for (let i = 0, n = sp.stems || 1; i < n; i++) { const a = i / n * TAU + r(.5), l = n > 1 ? r(.18, .42) : .04; limb(V(n > 1 ? Math.cos(a) * .7 : 0, -.5, n > 1 ? Math.sin(a) * .7 : 0), V(Math.cos(a) * l, 1, Math.sin(a) * l).normalize(), sp.trunk * r(.85, 1.1), sp.rad, n > 1 ? 2 : 3); }
  let c = V(); tips.forEach(t => c.add(t)); c.divideScalar(tips.length); const quad = shapeOf(new THREE.PlaneGeometry(1, 1)), lw = sp.leaf[1], one = { p: [-.5, 0, 0, -.2, .05, .2 * lw, .16, .05, .19 * lw, .5, -.05, 0, .16, .05, -.19 * lw, -.2, .05, -.2 * lw], n: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], u: [0, .5, .3, 1, .7, 1, 1, .5, .7, 0, .3, 0], i: [0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5] }, hi = tips.reduce((m, t) => Math.max(m, t.y), 0), lo = tips.reduce((m, t) => Math.min(m, t.y), 99), B = sp.blob;
  const face = (bag, from, p) => { const n = p.clone().sub(c).normalize(); n.y += .35; n.normalize(); for (let i = from; i < bag.count; i++) { bag.n[i * 3] = lerp(bag.n[i * 3], n.x, .75); bag.n[i * 3 + 1] = lerp(bag.n[i * 3 + 1], n.y, .75); bag.n[i * 3 + 2] = lerp(bag.n[i * 3 + 2], n.z, .75); } };
  const every = tips.length > 170 ? 5 : 7, leaves = Math.min(150, Math.round(17000 / tips.length)) * (sp.dense || 1), grown = Math.sqrt(105 / (17000 / tips.length)), fat = clamp(grown, 1, 1.35);
  for (const [ti, t] of tips.entries()) {
    const small = B < 1.5; if (!small) for (let i = 0; i < 3; i++) { const q = t.clone().add(V(r(-.7, .7) * B, r(-.2, .7) * B, r(-.7, .7) * B)); near.tube([t, t.clone().lerp(q, .5).add(V(r(-.3, .3), r(-.2, .4), 0)), q], k => .05 - .04 * k, { sides: 3, rand: 2, color: [.55, .5, .45] }); }
    for (let i = 0; i < (small ? 2 : every); i++) { const p = t.clone().add(V(r(-.9, .9) * B, r(-.6, .6) * B, r(-.9, .9) * B)), s = r(1.15, 1.7) * B, v = (.55 + .5 * smooth(lo - 2, hi, p.y)) * r(.85, 1.1), from = far.count; far.add(quad, M.compose(p, Q.setFromEuler(E.set(r(-1, 1), r(TAU), r(TAU))), V(s, s, s)), { color: [v, v, v], base: p, k: [0, r(), 0] }); face(far, from, p); }
    for (let i = 0; i < leaves * (small ? .9 : 1); i++) {
      const a = r(TAU), q = Math.cbrt(r()) * 1.05 * B, h = r(-1, 1), w = Math.sqrt(1 - h * h), p = t.clone().add(V(Math.cos(a) * w * q, h * q * .75, Math.sin(a) * w * q)), s = sp.leaf[0] * r(.72, 1.3) * (small ? 1 : fat), v = (.5 + .55 * smooth(lo - 2, hi, p.y)) * r(.78, 1.18), from = near.count;
      near.add(one, M.compose(p, Q.setFromEuler(sp.spiky ? E.set(r(-.4, .4), Math.atan2(-t.z, t.x) + r(-.5, .5), r(.7, 1.4)) : E.set(r(-1.1, 1.1), r(TAU), r(-1.1, 1.1))), V(s, s, s)), { color: [v * r(.95, 1.1), v, v * r(.8, 1)], base: p, k: [0, r(), 0] }); face(near, from, p);
    }
  }
  // Bare twigs: slivers fanning out from every branch end, so a winter crown reads as a haze of fine wood
  if (sp.bare && !sp.small) {
    const from = [...tips, ...twigs], n = Math.min(24, Math.round(5200 / from.length)), q = V(), side = V(), nn = V(), sliver = (p, dir, l, w) => { side.crossVectors(dir, V(r(-1, 1), r(-1, 1), r(-1, 1))).normalize(); nn.crossVectors(side, dir).normalize(); const o = wood.count; wood.vert(p.clone().addScaledVector(side, w), nn, 0, 0, [1, 1, 1], p, [0, 1, 0]); wood.vert(p.clone().addScaledVector(side, -w), nn, .1, 0, [1, 1, 1], p, [0, 1, 0]); const e = p.clone().addScaledVector(dir, l); wood.vert(e, nn, .05, l, [1, 1, 1], p, [0, 1, 0]); wood.i.push(o, o + 1, o + 2); };
    for (const t of from) { const d = t.d || V(0, 1, 0); for (let i = 0; i < n; i += 3) { q.copy(d).add(V(r(-.9, .9), r(-.35, .8), r(-.9, .9))).normalize(); const l = r(.45, .95) * B, p = t.clone().addScaledVector(d, -r(.9) * B); sliver(p, q, l, .035); for (let k = 0; k < 2; k++) sliver(p.clone().addScaledVector(q, l * r(.3, .75)), q.clone().add(V(r(-.7, .7), r(-.3, .7), r(-.7, .7))).normalize(), l * r(.4, .75), .022); } }
  }
  // How wide and tall this one came out, so it can be scaled to the crown seen in the aerial photo
  const wide = tips.map(t => Math.hypot(t.x, t.z)).sort((a, b) => a - b); return { wood: wood.done(), far: far.done(), near: near.done(), tips: tips.length, r: wide[Math.floor(wide.length * .93)] + B * .8, tall: hi + B * .7 };
}

// ---------- keeps the detailed plants around the camera
// B: the blocks from field3d.js. roads: [{ pts, half }]. solid: building outlines. Call sync() after a state change; tick() runs before each frame.
export function mountNear({ st, B, trees = [], roads = [], solid = [], paved = [], ground, inside, high = () => 0 }) {
  const { scene, camera, controls } = st, phone = Math.min(innerWidth, innerHeight) < 600, eye = { value: V(0, 1e6, 0) }, R = { a: new THREE.Vector2(), b: new THREE.Vector2(), card: new THREE.Vector2(), p1: new THREE.Vector2(), p2: new THREE.Vector2(), tuft: new THREE.Vector2(), rock: new THREE.Vector2(), t1: new THREE.Vector2(), t2: new THREE.Vector2(), all: new THREE.Vector2(0, 1e9) };
  let level = 0; const ranges = q => { if (q === level) return; level = q; const a = 21 * q, b = 66 * q, p = 25 * q, t = 64 * q; R.a.set(0, a); R.b.set(a, b); R.card.set(b, 1e9); R.p1.set(0, p); R.p2.set(p, t); R.tuft.set(t, 1e9); R.rock.set(0, 21 * q); R.t1.set(0, 62 * q); R.t2.set(62 * q, 1e9); };
  const base = phone ? .62 : 1; ranges(base);
  const group = new THREE.Group(); scene.add(group); const pics = leafPictures(), bark = gritTexture('soil', 3), made = [pics.map, pics.alphaMap, bark], M = new THREE.Matrix4(), Q = new THREE.Quaternion(), UP = V(0, 1, 0), P = V(), S = V(), col = new THREE.Color(), dir = V();
  const pool = (geo, mat, n, { cast = true, recv = true, color = false } = {}) => { const m = new THREE.InstancedMesh(geo, mat, n); m.count = 0; m.frustumCulled = false; m.castShadow = cast; m.receiveShadow = recv; m.customDepthMaterial = mat.userData.depth; if (color) m.setColorAt(0, col.set('#fff')); m.visible = false; group.add(m); return m; };
  const std = o => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .85, ...o });

  // Vines
  const geos = new Map(), shapes = (k, close, sp) => { const id = [k, close, sp].join(); if (!geos.has(id)) geos.set(id, vineGeometry(11 + k * 7, sp, close)); return geos.get(id); }, wires = new Map(); let ready = false;
  function vineSets() {   // built the first time someone comes close
    ready = true;
    for (const o of B) { if (!o.planted) continue; o.near = [];
      const sp = Number(o.b.vine_spacing_ft) || 5; if (!wires.has(sp)) wires.set(sp, trellisGeometry(sp));
      for (const [close, range, kinds, cap] of [[true, R.a, 3, 90], [false, R.b, 2, 420]]) {
        const leaf = grow(std({ map: pics.map, alphaMap: pics.alphaMap, alphaTest: .5, side: THREE.DoubleSide, roughness: .62 }), eye, range, { ramp: .9 }), shoot = grow(std({ roughness: .8 }), eye, range, { ramp: .5 }), wood = grow(std({ color: '#74604d', bumpMap: bark, bumpScale: 3, roughness: 1 }), eye, range, { wood: true }), fruit = grow(std({ roughness: .34 }), eye, range, {}), steel = grow(std({ roughness: .55, metalness: .25 }), eye, range, {});
        for (let k = 0; k < kinds; k++) { const g = shapes(k, close, sp); o.near.push({ close, k, kinds, range, leaf: pool(g.leaf, leaf, cap, { color: true }), shoot: pool(g.shoot, shoot, cap), wood: pool(g.wood, wood, cap), fruit: pool(g.fruit, fruit, cap), steel: pool(wires.get(sp), steel, cap, { recv: false }) }); }
      }
    }
    sync();
  }
  // Copies what the far version shows today onto the near one
  function sync() {
    for (const o of B) {
      if (!o.near || !o.state) continue; const s = o.state, L = s.leafYear || 3, wire = clamp((s.heightIn ?? 36) / 35, .35, 1), leafy = o.leaf.visible, can = clamp(s.canopy ?? 0), dev = s.dev ?? 0, arm = clamp((L - 1.5) / 1.4) * smooth(.75, 1, wire), reach = Math.max(.42, arm * 2.6), canes = o.cane.visible && !leafy;
      const len = leafy ? clamp((s.shootIn ?? 45) / 12, .15, 4.8) : canes ? lerp(1.2, 3.6, clamp(L / 4)) : 0, th = clamp((s.trunkIn ?? .5 + L * .3) / 1.7, .22, 2.4), fall = smooth(4.5, 5, dev), green = 1 - smooth(3.3, 4.4, dev);
      for (const n of o.near) {
        const set = (m, v) => { const u = m.material.userData.u; for (const k in v) u[k].value = v[k]; };
        n.leaf.on = leafy; set(n.leaf, { uLen: len + .35, uSize: lerp(.72, 1.08, can), uDrop: fall * .98, uArm: reach, uWire: wire }); n.leaf.material.color.copy(o.leaf.material.color).multiplyScalar(o.heated ? 1 : 1.12); n.leaf.material.emissive.copy(o.leaf.material.color).multiplyScalar(.05);
        n.shoot.on = len > .2; set(n.shoot, { uLen: len + .25, uSize: 1, uDrop: leafy && fall < .6 ? -2 : 0, uArm: reach, uWire: wire }); n.shoot.material.color.copy(new THREE.Color(canes ? '#a57a52' : '#9a6a42').lerp(new THREE.Color('#93b257'), leafy ? green : 0));
        n.wood.on = true; set(n.wood, { uLen: 99, uSize: th, uArm: arm > .05 ? reach : .02, uWire: wire });
        n.fruit.on = o.fruit.visible; set(n.fruit, { uLen: 99, uSize: lerp(.5, 1.06, clamp(s.berry ?? 0)), uDrop: 1 - clamp((s.clusters ?? 8) / 14, .2, 1), uArm: reach, uWire: wire }); n.fruit.material.color.copy(o.fruit.material.color); n.steel.on = true;
      }
    }
    force = true;
  }

  // Floor plants and stones, shared by every block
  const KIND = { mix: ['grass', 'legume', 'legume', 'grass', 'brassica', 'legume'], legume: ['legume'], grass: ['grass'], brassica: ['brassica', 'brassica', 'grass'], resident: ['grass', 'grass', 'grass', 'brassica', 'legume'] }, plants = {}, leafMat = [], bloomMat = [];
  for (const [i, range] of [R.p1, R.p2].entries()) { leafMat.push(grow(std({ side: THREE.DoubleSide, roughness: .8 }), eye, range, { center: 0 })); bloomMat.push(grow(std({ side: THREE.DoubleSide }), eye, range, { center: 0 })); }
  const plantPool = (kind, v, tier) => plants[kind + v + tier] ||= (() => { const g = sproutGeometry(kind, 40 + v * 13 + kind.length, !tier), cap = tier ? 9000 : 3600; return { leaf: pool(g.leaf, leafMat[tier], cap, { cast: !tier, color: true }), bloom: g.bloom ? pool(g.bloom, bloomMat[tier], cap, { cast: false }) : null }; })();
  const rockM = grow(std({ roughness: 1 }), eye, R.rock, { center: 0 }), rocks = [1, 2].map(s => pool(rockGeometry(s * 5), rockM, 2600, { color: true, cast: !phone }));
  const nearTrees = trees.map(t => { const m = pool(t.geo.near, grow(std({ side: THREE.DoubleSide, roughness: .75 }), eye, R.t1, { center: 0 }), Math.min(t.list.length, t.small ? 60 : 8), { color: true }); return { ...t, m }; });

  const FWD = V(0, 0, 1), Q2 = new THREE.Quaternion();
  const put = (m, x, y, z, a, sx, sy, sz, c, tilt = 0) => { if (m.count >= m.instanceMatrix.count) return; Q.setFromAxisAngle(UP, a); if (tilt) Q.multiply(Q2.setFromAxisAngle(FWD, tilt)); m.setMatrixAt(m.count, M.compose(P.set(x, y + high(x, z), z), Q, S.set(sx, sy, sz))); if (c) m.setColorAt(m.count, c); m.count++; };
  const roadAt = (x, z, near) => near.some(r => r.segs.some(([a, b]) => { const dx = b.x - a.x, dz = b.z - a.z, t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)); return Math.hypot(a.x + dx * t - x, a.z + dz * t - z) < r.half; }));
  const lastEye = V(0, 1e6, 0), lastDir = V(); let force = true, lastFill = 0, shown = false;
  const all = () => [...B.flatMap(o => (o.near || []).flatMap(n => [n.leaf, n.shoot, n.wood, n.fruit, n.steel])), ...Object.values(plants).flatMap(p => p.bloom ? [p.leaf, p.bloom] : [p.leaf]), ...rocks, ...nearTrees.map(t => t.m)];

  function fill() {
    const e = camera.position, G = high(e.x, e.z), eh = Math.max(0, e.y - G), half = Math.atan(Math.tan(camera.fov * Math.PI / 360) * Math.hypot(1, camera.aspect)) + .3, cosA = Math.cos(half); camera.getWorldDirection(dir);
    const seen = (x, y, z, pad) => { const dx = x - e.x, dy = y - eh, dz = z - e.z, d = Math.hypot(dx, dy, dz); return d < pad || (dx * dir.x + dy * dir.y + dz * dir.z) / d > cosA - pad / d * .6; };
    for (const m of all()) m.count = 0;
    if (eh < R.b.y + 8 && B.some(o => o.planted)) {
      for (const o of B) { if (!o.planted) continue;
        for (let i = 0; i < o.vines.length; i++) {
          const v = o.vines[i], dx = v.p[0] - e.x, dz = v.p[1] - e.z; if (Math.abs(dx) > R.b.y + 6 || Math.abs(dz) > R.b.y + 6) continue;
          const d = Math.hypot(dx, dz, e.y - 3 - o.vines[i].y); if (d > R.b.y + 5 || !seen(v.p[0], 3, v.p[1], 9)) continue; if (!ready) vineSets();
          for (const n of o.near) {
            if (d < n.range.x - 5 || d > n.range.y + 5 || i % n.kinds !== n.k) continue;
            const a = o.rot + (v.w < .5 ? 0 : Math.PI), z = lerp(.86, 1.1, v.v), y = lerp(.96, 1.04, v.w); if (o.heated && n.leaf.on) o.leaf.getColorAt(i, col); else col.setRGB(1, 1, 1).multiplyScalar(.9 + .2 * v.v);
            const q = v.size || 1; if (!v.off) { if (n.leaf.on) put(n.leaf, v.p[0], 0, v.p[1], a, q, q, z * q, col); if (n.shoot.on) put(n.shoot, v.p[0], 0, v.p[1], a, q, q, z * q); if (n.fruit.on) put(n.fruit, v.p[0], 0, v.p[1], a, q, q, z * q); put(n.wood, v.p[0], 0, v.p[1], a, q, q, q); } if (v.t <= o.R.rows[v.row].b) put(n.steel, v.p[0], 0, v.p[1], o.rot, 1, 1, 1, null, v.tilt);
          }
        }
      }
    }
    // Drilled cover crop, in lines about 7 inches apart like the ones in the photos
    for (const [tier, range] of [R.p1, R.p2].entries()) {
      const reach = Math.sqrt(Math.max(0, (range.y + 4) ** 2 - eh ** 2)), step = tier ? .95 : .48, gap = tier ? .9 : .6; if (!reach) continue;
      for (const [bi, o] of B.entries()) {
        const s = o.state; if (!s) continue; const c = s.cover, f = s.floor || 'cover', none = c.kind === 'none' || f === 'tilled' || f === 'bare'; if (none || !o.tuft.count) continue;
        const { d, n } = o.R, et = e.x * d[0] + e.z * d[1], es = e.x * n[0] + e.z * n[1], fr = clamp((c.frac ?? .7) * 1.05) * (o.heated ? .4 : 1), low = f === 'rolled' || f === 'mowed' || f === 'grazed', h = Math.max(0, c.heightIn ?? 4) / 12, hh = f === 'rolled' ? Math.min(h, .25) : low ? Math.min(Math.max(h, .16), .45) : h, kinds = KIND[c.kind] || KIND.mix, green = clamp(c.greenness ?? 1), bloom = low ? 0 : clamp(c.bloom ?? (green > .45 ? smooth(1, 2.2, h) : 0)), w = o.planted ? Math.max(2, o.R.spacing - 2.2) : o.R.spacing, lines = Math.max(1, Math.round(w / gap)), wide = clamp(.42 + hh * .5, .4, 1.5) * (tier ? 1.5 : 1);
        for (let mi = 0; mi < o.mids.length; mi++) { const m = o.mids[mi]; if (Math.abs(m.s - es) > reach + w) continue;
          for (let q = 0; q < lines; q++) { const off = m.s + ((q + .5) / lines - .5) * w, dp = Math.abs(off - es); if (dp > reach) continue; const run = Math.sqrt(reach * reach - dp * dp), i0 = Math.ceil(Math.max(m.a, et - run) / step), i1 = Math.floor(Math.min(m.b, et + run) / step);
            for (let i = i0; i <= i1; i++) { const h1 = hash(i, mi * 40 + q, bi * 2 + tier), patch = .5 + .5 * Math.sin(i * step * .21 + mi * 1.7) * Math.sin(i * step * .093 + q + mi * .6); if (!(o.photo && api.photo?.on) && h1 > fr * lerp(.72, 1.12, patch) * (m.cover ? o.thick(m, i * step) : 1)) continue;
              const h2 = hash(i, mi * 40 + q, 77 + tier), h3 = hash(i, mi * 40 + q, 191), t = i * step + (h2 - .5) * step * .9, ss = off + (h3 - .5) * .22, x = t * d[0] + ss * n[0], z = t * d[1] + ss * n[1]; if (!seen(x, 0, z, 4)) continue; const ph = o.photo && api.photo?.on ? api.photo.read(x, z) : null; if (o.photo && api.photo?.on && (!ph || ph.green < .12 + .4 * h1)) continue;
              const kind = kinds[Math.floor(h2 * 997) % kinds.length], p = plantPool(kind, Math.floor(h3 * 991) % (tier ? 1 : 3), tier), k = lerp(.65, 1.25, h3), dry = h1 < .1 ? .35 : 1; col.setStyle('#a3906a').lerp(leafC, green * dry).multiplyScalar(lerp(.8, 1.2, h2)); if (ph) col.lerp(leafP.setRGB(ph.r, ph.g, ph.b, THREE.SRGBColorSpace).multiplyScalar(1.7), .6); if (kind === 'legume') col.offsetHSL(.012, .02, 0); put(p.leaf, x, .05, z, h2 * 40, wide * k, hh * k * (kind === 'grass' ? 1.15 : 1), wide * k, col); if (p.bloom && bloom > h1 * .9 + .1) put(p.bloom, x, .05, z, h2 * 40, wide * k, hh * k, wide * k);
            }
          }
        }
      }
      // Rough grass outside the blocks
      const g = tier ? 2.1 : .95, rr = reach * reach, road = roads.map(r => ({ half: r.half + .4, segs: r.pts.slice(1).map((b, i) => [r.pts[i], b]).filter(([a, b]) => Math.min(Math.hypot(a.x - e.x, a.z - e.z), Math.hypot(b.x - e.x, b.z - e.z)) < reach + r.half + a.distanceTo(b)) })).filter(r => r.segs.length), polys = [...B.map(o => o.P), ...solid, ...paved.map(q => q.P)].filter(p => p.some(([x, z]) => Math.hypot(x - e.x, z - e.z) < reach + 5) || p.length > 2);
      for (let i = Math.ceil((e.x - reach) / g); i * g < e.x + reach; i++) for (let j = Math.ceil((e.z - reach) / g); j * g < e.z + reach; j++) {
        const h1 = hash(i, j, 5 + tier), h2 = hash(i, j, 9), x = (i + h1 - .5) * g, z = (j + h2 - .5) * g; if ((x - e.x) ** 2 + (z - e.z) ** 2 > rr || !seen(x, 0, z, 3)) continue; if (polys.some(p => inside(x, z, p)) || (road.length && roadAt(x, z, road))) continue;
        const p = plantPool('grass', Math.floor(h2 * 991) % (tier ? 1 : 3), tier), k = lerp(.6, 1.4, hash(i, j, 21)); col.copy(ground.color).multiplyScalar(lerp(.75, 1.15, h1)); put(p.leaf, x, -.1, z, h1 * 40, (tier ? 1.1 : .62) * k, (tier ? .34 : .3) * k, (tier ? 1.1 : .62) * k, col);
      }
      if (tier) continue;
      const rk = Math.sqrt(Math.max(0, (R.rock.y + 3) ** 2 - eh ** 2)), gr = .56; if (rk) for (let i = Math.ceil((e.x - rk) / gr); i * gr < e.x + rk; i++) for (let j = Math.ceil((e.z - rk) / gr); j * gr < e.z + rk; j++) {
        const h1 = hash(i, j, 31), h2 = hash(i, j, 37), x = (i + h1) * gr, z = (j + h2) * gr; if ((x - e.x) ** 2 + (z - e.z) ** 2 > rk * rk || !seen(x, 0, z, 2)) continue; const o = B.find(o => inside(x, z, o.P)), onRoad = roadAt(x, z, road) || (!o && paved.some(q => !q.soil && inside(x, z, q.P))); if (!o && !onRoad) continue; if (o && hash(i, j, 41) > .45) continue;
        const k = hash(i, j, 43), q = onRoad ? lerp(.03, .075, k * k) : lerp(.03, .13, k ** 4); if (onRoad) col.setHSL(.6, .04, lerp(.36, .72, h1)); else col.copy(o.soil.material.color).multiplyScalar(lerp(.75, 1.15, h2)); put(rocks[(i + j) & 1], x, onRoad ? .16 : o.planted ? .07 : .08, z, h2 * 6, q, q, q, col);
      }
    }
    for (const t of nearTrees) { t.m.on = true; t.list.forEach((s, i) => { if (Math.hypot(s.x - e.x, s.z - e.z, e.y - s.y) > R.t1.y + 12) return; t.far.getColorAt(i, col); put(t.m, s.x, -.2, s.z, s.a, s.s, s.t, s.s, col); }); t.m.material.color.copy(t.far.material.color); t.m.material.userData.u.uDrop.value = t.far.material.userData.u.uDrop.value; }
    for (const m of all()) { m.visible = m.count > 0; if (!m.count) continue; m.instanceMatrix.clearUpdateRanges?.(); m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
    lastEye.copy(e); lastDir.copy(dir); force = false; shown = all().some(m => m.visible);
  }
  const leafC = new THREE.Color('#84a544'), leafP = new THREE.Color();
  // Before each frame: move the hand-over distance with the camera, refresh the set when it has moved enough. Says whether it refilled.
  function tick(now, slow) {
    eye.value.copy(camera.position); const q = base * (slow ? .72 : 1); if (q !== level) { ranges(q); force = true; }
    if (camera.position.y - high(camera.position.x, camera.position.z) > R.t1.y + 14) { if (shown) { fill(); return true; } return false; }
    camera.getWorldDirection(dir); if (!force && camera.position.distanceTo(lastEye) < 2.6 && dir.dot(lastDir) > .985) return false; if (!force && now - lastFill < 90) return 'later';
    lastFill = now; fill(); return true;
  }
  // Prepare the vines while nothing else is happening, one shape at a time, so the first zoom does not stall
  let timer = 0; const sp0 = [...new Set(B.filter(o => o.planted).map(o => Number(o.b.vine_spacing_ft) || 5))].flatMap(sp => [[0, true, sp], [1, true, sp], [2, true, sp], [0, false, sp], [1, false, sp]]);
  const prep = () => { const j = sp0.shift(); if (j) shapes(...j); else { if (!ready && B.some(o => o.planted)) vineSets(); st.renderer.compileAsync?.(scene, camera).catch(() => {}); return; } timer = setTimeout(prep, 60); }; timer = setTimeout(prep, 700);
  const api = { eye, R, sync, tick, photo: null, info: () => ({ vines: B.map(o => (o.near || []).map(n => n.wood.count)), plants: Object.fromEntries(Object.entries(plants).map(([k, p]) => [k, p.leaf.count])), rocks: rocks.map(r => r.count) }), dispose() { clearTimeout(timer); made.forEach(t => t.dispose()); for (const p of Object.values(plants)) p.leaf.customDepthMaterial?.dispose(); } };
  return api;
}
