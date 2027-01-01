// One vine, close up: trellis, trunk, shoots, leaves, fruit, cover crop and a cut through the soil to the roots.
//
//   const v = mountVine(el, { variety, color: 'red' | 'white', pins: true, onPick(partId) });
//   v.show(DayState, { plan, marks: ['mildew', ...], cover });  v.light(partId | null);  v.view('all' | 'fruit' | 'roots' | 'top');  v.has(partId);  v.dispose();
//
// Units are feet; the row runs along x and the soil is cut away at z = 0, right through the vine.
import * as THREE from 'three';
import { gritTexture, gritty, postGeometry, rockGeometry } from './near.js?v=2027010101';
import { clamp, lerp, smooth, V, TAU, rng, ramp, mix, css, dayOfYear, canvas, texture, groundTexture, leafOutline, stage, paint, merge, bothSides, sunAt } from './kit3d.js?v=2027010101';

const GREEN = ['budbreak', 'shoot_growth', 'bloom', 'berry_growth', 'veraison', 'harvest'], ALL = ['dormant', ...GREEN, 'postharvest'];
// action: cut = take off with shears or by hand, pick = harvest, leave = do not touch, watch = check it
export const VINE_PARTS = [
  { id: 'leaves', name: 'Leaves', where: 'All along the shoots, up through the wires.', does: 'Make the sugar that builds roots, trunk and fruit.', action: 'leave', todo: 'Keep about 15 healthy leaves on each shoot. Turn some over when you scout: mildew, mites and leafhoppers start underneath.', stages: GREEN },
  { id: 'fruitleaves', name: 'Leaves around the fruit', where: 'The first few leaves above the cordon, beside the clusters.', does: 'Shade the clusters. Too many hold damp air and block sprays.', action: 'cut', todo: 'After fruit set, pull leaves on the morning-sun side only. Keep the hot afternoon side covered so fruit does not burn.', stages: ['bloom', 'berry_growth', 'veraison'] },
  { id: 'shoots', name: 'Shoots', where: 'Growing up from the spurs, tucked between the wires.', does: 'This year\'s growth. They carry the leaves and the fruit, and become next winter\'s canes.', action: 'cut', todo: 'In spring, rub off extra shoots to leave about 3 to 5 for each foot of cordon. Tuck the rest into the wires before windy days.', stages: GREEN },
  { id: 'flowers', name: 'Flower clusters', where: 'On the lower nodes of each shoot, across from a leaf.', does: 'Each flower that sets becomes a berry.', action: 'leave', todo: 'Hands off at bloom. On vines in their first two years, take clusters off so the vine builds roots and trunk instead.', stages: ['shoot_growth', 'bloom'] },
  { id: 'clusters', name: 'Grape clusters', where: 'In the fruit zone, just above the cordon wire.', does: 'The crop.', action: 'pick', todo: 'Sample berries each week from color change. Pick by cutting the stem close to the shoot when sugar, acid and flavor are where you want them.', stages: ['berry_growth', 'veraison', 'harvest'] },
  { id: 'spurs', name: 'Spurs', where: 'Short stubs every hand-width along the cordon.', does: 'Hold the buds that make next year\'s shoots.', action: 'cut', todo: 'In a dry spell in late winter, cut each cane back to two buds. Slope the cut away from the last bud.', stages: ['dormant', 'postharvest', 'budbreak'] },
  { id: 'cordon', name: 'Cordon (arms)', where: 'The two arms tied along the bottom wire.', does: 'Permanent wood that spreads the shoots out evenly.', action: 'leave', todo: 'Keep it straight and tied to the wire. On young vines, lay down one good shoot each way once the trunk is pencil-thick at the wire.', stages: ALL },
  { id: 'trunk', name: 'Trunk', where: 'From the ground up to the first wire.', does: 'Carries water up and sugar down, and stores food for spring.', action: 'watch', todo: 'Look for cracks, cankers and gnaw marks. Keep string trimmers and sheep off trunks that are still thin.', stages: ALL },
  { id: 'suckers', name: 'Suckers', where: 'Shoots from low on the trunk or below the graft.', does: 'Take water and sugar from the vine. Those below the graft are rootstock, not your variety.', action: 'cut', todo: 'Rub or pull them off while they are short and green, flush with the trunk.', stages: ['shoot_growth', 'bloom', 'berry_growth'] },
  { id: 'graft', name: 'Graft union', where: 'The swollen joint a few inches above the soil.', does: 'Where the wine variety meets the rootstock.', action: 'watch', todo: 'Keep it above the soil line. If soil or mulch covers it, the variety can grow its own roots and lose the rootstock\'s protection.', stages: ALL },
  { id: 'tube', name: 'Grow tube', where: 'The tan carton around a young vine.', does: 'Keeps off rabbits, wind and weed work while the trunk is thin.', action: 'watch', todo: 'Stand up any that have fallen. Check inside for weeds and ants, and take them off once the trunk is woody.', stages: ALL },
  { id: 'drip', name: 'Drip line', where: 'The black hose along the row.', does: 'Waters the root zone slowly.', action: 'watch', todo: 'Run it and walk the row: look for geysers, dry emitters and chewed hose.', stages: ALL },
  { id: 'cover', name: 'Cover crop', where: 'The strip between the rows.', does: 'Holds soil in winter rain, feeds the soil, and gives helpful insects a home.', action: 'cut', todo: 'Mow, roll or graze it before it dries the soil out in spring. Leave the cuttings on the ground.', stages: ALL },
  { id: 'roots', name: 'Roots', where: 'Spreading below ground; most are in the top 3 feet.', does: 'Take up water and nitrogen, and store food for budbreak.', action: 'leave', todo: 'Water young vines deeply and less often so roots go down. Keep heavy machines off wet soil.', stages: ALL },
];
const PART = Object.fromEntries(VINE_PARTS.map((p, i) => [p.id, { ...p, n: i + 1 }]));

const X = 4, DEEP = 5, WIRES = [3, 4, 5, 6];
// Leaf with a fold along the middle and drooping edges; stem end at the origin, tip toward +x, face up
function leafGeometry() {
  const P = leafOutline(1), pos = [], uv = [], at = ([x, y]) => { const r = Math.abs(y); pos.push(x, .1 * r - .3 * r * r - .2 * x * x + .03 * Math.sin(x * 14) * r, y); uv.push((x + .35) / 1.5, (y + .75) / 1.5); }, rib = p => [clamp(p[0] * .85, 0, .98), 0];
  P.forEach((p, i) => { const q = P[(i + 1) % P.length]; at(p); at(rib(q)); at(q); at(p); at(rib(p)); at(rib(q)); });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals();
  const n = g.attributes.normal; let up = 0; for (let i = 0; i < n.count; i++) up += n.getY(i); if (up < 0) for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  return g;
}
export function drawLeafFace(g, S, base, marks, seed) {
  const r = rng(seed), px = (x, y) => [(x + .35) / 1.5 * S, S - (y + .75) / 1.5 * S], path = () => { g.beginPath(); leafOutline(1).forEach((p, i) => i ? g.lineTo(...px(...p)) : g.moveTo(...px(...p))); g.closePath(); }, m = k => marks.includes(k);
  g.clearRect(0, 0, S, S); g.globalCompositeOperation = 'source-over'; g.fillStyle = css(base); g.fillRect(0, 0, S, S);
  for (let i = 0; i < 240; i++) { g.fillStyle = r() < .5 ? 'rgba(255,255,190,.05)' : 'rgba(0,30,0,.06)'; g.beginPath(); g.arc(r(S), r(S), r(4, 26), 0, TAU); g.fill(); }
  const vein = css(base.clone().lerp(new THREE.Color('#f1f3b5'), .5)); g.strokeStyle = vein; g.lineCap = 'round';
  const line = (a, b, w) => { g.lineWidth = w * S / 512; g.beginPath(); g.moveTo(...px(...a)); g.lineTo(...px(...b)); g.stroke(); };
  for (const [tip, w] of [[[1, 0], 7], [[.55, .54], 5.5], [[.55, -.54], 5.5], [[-.06, .46], 4.5], [[-.06, -.46], 4.5]]) { line([0, 0], tip, w); for (let k = .3; k < .9; k += .17) for (const s of [-1, 1]) { const a = Math.atan2(tip[1], tip[0]) + s * .75, L = .26 * (1 - k * .6); line([tip[0] * k, tip[1] * k], [tip[0] * k + Math.cos(a) * L, tip[1] * k + Math.sin(a) * L], 2); } }
  const spot = (x, y, R, c0, c1) => { const [a, b] = px(x, y), q = g.createRadialGradient(a, b, 0, a, b, R * S / 1.5); q.addColorStop(0, c0); q.addColorStop(.6, c0); q.addColorStop(1, c1); g.fillStyle = q; g.beginPath(); g.arc(a, b, R * S / 1.5, 0, TAU); g.fill(); }, any = () => [r(-.1, .85), r(-.45, .45)];
  if (m('mites')) { g.fillStyle = 'rgba(150,98,40,.5)'; g.fillRect(0, 0, S, S); for (let i = 0; i < 1500; i++) { g.fillStyle = r() < .6 ? 'rgba(214,170,95,.6)' : 'rgba(110,64,24,.5)'; g.fillRect(r(S), r(S), 2.6, 2.6); } }
  if (m('leafhopper')) for (let i = 0; i < 1300; i++) { const [a, b] = px(...any()); g.fillStyle = 'rgba(250,248,214,.85)'; g.beginPath(); g.arc(a, b, r(1.4, 3), 0, TAU); g.fill(); }
  if (m('downy')) for (let i = 0; i < 7; i++) spot(...any(), r(.07, .14), 'rgba(232,206,60,.85)', 'rgba(232,206,60,0)');
  if (m('phomopsis')) for (let i = 0; i < 60; i++) { const p = any(); spot(...p, .028, 'rgba(230,214,80,.8)', 'rgba(230,214,80,0)'); spot(...p, .011, '#1d130c', '#1d130c'); }
  if (m('heat')) for (let i = 0; i < 4; i++) spot(...any(), r(.14, .24), 'rgba(158,104,56,.95)', 'rgba(214,176,90,0)');
  if (m('pierces')) { for (const [w, c] of [[92, 'rgba(214,176,58,.8)'], [70, 'rgba(158,52,34,.75)'], [54, '#8a5a34'], [22, '#6d4426']]) { path(); g.strokeStyle = c; g.lineWidth = w * S / 512; g.stroke(); } }
  if (m('mildew')) for (let i = 0; i < 9; i++) { const p = any(), R = r(.08, .19); for (let k = 0; k < 7; k++) spot(p[0] + r(-R, R) * .7, p[1] + r(-R, R) * .7, R * r(.35, .8), 'rgba(246,246,240,.5)', 'rgba(246,246,240,0)'); for (let k = 0; k < 60; k++) { const [a, b] = px(p[0] + r(-R, R), p[1] + r(-R, R)); g.fillStyle = 'rgba(255,255,255,.55)'; g.fillRect(a, b, 2.4, 2.4); } }
}
// Small plants for the floor, one unit tall: leaves in greys (tinted later) and flowers in real colours
function plantGeometry(kind, seed) {
  const r = rng(seed), leaf = [], bloom = [], quad = (out, a, b, w, c, n = V(0, 1, .3)) => { const d = b.clone().sub(a), s = V(-d.z, 0, d.x); if (s.lengthSq() < 1e-5) s.set(1, 0, 0); s.normalize().multiplyScalar(w / 2); const m = a.clone().lerp(b, .5); const g = new THREE.BufferGeometry().setFromPoints([a, m.clone().add(s), b, a, b, m.clone().sub(s)]); g.setAttribute('normal', new THREE.Float32BufferAttribute(Array(6).fill([n.x, n.y, n.z]).flat(), 3)); out.push(paint(g, c)); };
  const grey = () => { const v = r(.62, 1); return new THREE.Color(v, v, v * .95); }, dot = (p, q, c) => { const g = new THREE.OctahedronGeometry(q); g.translate(p.x, p.y, p.z); bloom.push(paint(g, c)); };
  if (kind === 'grass') for (let i = 0; i < 16; i++) { const a = r(TAU), l = r(.1, .5), h = r(.5, 1), m = V(Math.cos(a) * l * .35, h * .62, Math.sin(a) * l * .35), e = V(Math.cos(a) * l, h, Math.sin(a) * l), c = grey(); quad(leaf, V(0, 0, 0), m, .05, c); quad(leaf, m.clone().multiplyScalar(.9), e, .042, c); }
  else if (kind === 'legume') for (let i = 0; i < 4; i++) { const a = r(TAU), l = r(.1, .35), h = r(.65, 1), at = t => V(Math.cos(a) * l * t, h * t, Math.sin(a) * l * t); quad(leaf, at(0), at(1), .03, grey()); for (let k = .15; k < 1; k += .14) for (const s of [-1, 1]) { const p = at(k), q = a + s * 1.4 + r(-.3, .3), z = .2 * (1.1 - k * .5); quad(leaf, p, p.clone().add(V(Math.cos(q) * z, .07, Math.sin(q) * z)), .12, grey()); } for (let k = 0; k < 4; k++) dot(at(.72 + k * .08).add(V(r(-.05, .05), 0, r(-.05, .05))), .035, r() < .55 ? '#8d57bd' : '#f4eef6'); }
  else for (let i = 0; i < 2; i++) { const a = r(TAU), l = r(.05, .2), h = r(.8, 1), at = t => V(Math.cos(a) * l * t, h * t, Math.sin(a) * l * t); quad(leaf, at(0), at(1), .035, grey()); for (let k = 0; k < 7; k++) { const p = at(.05 + k * .11), q = k * 2.4, z = .34 * (1 - k * .11); quad(leaf, p, p.clone().add(V(Math.cos(q) * z, .1, Math.sin(q) * z)), .15 * (1 - k * .08), grey()); } for (let k = 0; k < 12; k++) dot(at(1).add(V(r(-.09, .09), r(-.16, .05), r(-.09, .09))), .03, r() < .75 ? '#f7d51d' : '#fbe763'); }
  return { leaf: merge(leaf), bloom: bloom.length ? merge(bloom) : null };
}

export function mountVine(el, { variety = '', color, pins = true, onPick } = {}) {
  el.classList.add('v3-vine');
  const red = color ? color === 'red' : /sangio|noir|cab|merlot|syrah|zin/i.test(variety), st = stage(el, { fov: 34, near: .2, far: 120 }), { scene, camera, controls } = st;
  controls.minDistance = 2; controls.maxDistance = 26; controls.maxPolarAngle = 1.75; controls.enablePan = true;
  const sun = new THREE.DirectionalLight('#fff4df', 2.3), hemi = new THREE.HemisphereLight('#e8f2ff', '#a39572', 1.5); sun.position.set(-6, 11, 9); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -.0004; sun.shadow.normalBias = .02; Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 8, bottom: -7, near: 1, far: 34 }); scene.add(sun, hemi);
  st.onTheme(d => { sun.intensity = d ? 1.9 : 2.3; hemi.intensity = d ? 1.15 : 1.5; });
  // Materials, one or more per part, so a part can be lit
  const mats = {}, std = (part, o) => { const m = new THREE.MeshStandardMaterial({ roughness: .9, ...o }); (mats[part] ||= []).push(m); m.userData.part = part; return m; };
  const wood = std('trunk', { color: '#6b5442', bumpMap: groundTexture(3, { blade: 9, dots: 4000, size: 256 }), bumpScale: 3 }), armW = std('cordon', { color: '#6b5442', bumpMap: wood.bumpMap, bumpScale: 2 }), spurW = std('spurs', { color: '#8a6a4b' }), graftW = std('graft', { color: '#5d4736' }), shootM = std('shoots', { color: '#8fb052' }), rootM = std('roots', { color: '#c79a63' }), hoseM = std('drip', { color: '#191919', roughness: .5 }), suckM = std('suckers', { color: '#8fb052' }), tubeM = std('tube', { color: '#dcb487', side: THREE.DoubleSide });
  const lm = part => { const c = document.createElement('canvas'); c.width = c.height = 512; const m = std(part, { map: texture(c), side: THREE.DoubleSide, roughness: .7 }); m.onBeforeCompile = bothSides; m.userData.c = c; return m; }, leafA = lm('leaves'), leafB = lm('leaves'), zoneA = lm('fruitleaves'), zoneB = lm('fruitleaves');
  [zoneA, zoneB].forEach((m, i) => { m.map.dispose(); m.map = [leafA, leafB][i].map; });
  const suckL = std('suckers', { color: '#a8c86a', side: THREE.DoubleSide }), berryM = std('clusters', { roughness: .42 }), flowerM = std('flowers', { roughness: .9 }), stemM = std('clusters', { color: '#8fa055' }), fuzzM = new THREE.MeshStandardMaterial({ color: '#cfc9bd', roughness: 1, transparent: true, opacity: .55 });
  const moundM = std('roots', { color: '#7a5c3f' }), cottonM = new THREE.MeshStandardMaterial({ color: '#f4f2ee', roughness: 1 }), rillM = new THREE.MeshStandardMaterial({ color: '#4c3a2a', roughness: .6 });
  const greenM = std('cover', { vertexColors: true, side: THREE.DoubleSide }), bloomM = std('cover', { vertexColors: true, side: THREE.DoubleSide }); greenM.onBeforeCompile = bothSides;
  const steel = new THREE.MeshStandardMaterial({ color: '#33302d', roughness: .5, metalness: .5 }), wireM = new THREE.MeshStandardMaterial({ color: '#6b6d6d', roughness: .4, metalness: .7 }), leafG = leafGeometry(), ballG = new THREE.IcosahedronGeometry(1, 2), tag = (m, part) => { m.userData.part = part; m.castShadow = true; m.receiveShadow = true; return m; };

  // ---------- things that never change: soil, posts, wires, hose
  const top = new THREE.Mesh(new THREE.PlaneGeometry(X * 2, 5, 40, 20).rotateX(-Math.PI / 2).translate(0, 0, -2.5), std('cover', { map: groundTexture(4, { dots: 14000, lo: 130, base: 205 }), color: '#8a7355' })); { const p = top.geometry.attributes.position, uv = top.geometry.attributes.uv; for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i); if (z < -.01) p.setY(i, .035 * Math.sin(x * 3 + z * 4) + .03 * Math.sin(x * 7 - z * 5) + (z > -1 ? .05 : 0)); uv.setXY(i, x / 5, z / 5); } top.geometry.computeVertexNormals(); } top.receiveShadow = true; top.userData.part = 'cover'; scene.add(top);
  // Crumbs and stones on the soil, and rusted T-posts like the ones out in the rows
  const gritS = gritTexture('soil', 11), postG = postGeometry(), rust = new THREE.MeshStandardMaterial({ color: '#6a4030', roughness: .85, metalness: .15, vertexColors: true }); gritty(top.material, gritS, 2, { bump: 5 });
  { const r = rng(17), n = 150, I = new THREE.InstancedMesh(rockGeometry(5), new THREE.MeshStandardMaterial({ roughness: 1 }), n), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), c = new THREE.Color(); for (let i = 0; i < n; i++) { const q = lerp(.015, .07, r() ** 4), x = r(-X + .1, X - .1), z = -r(.06, 4.9); I.setMatrixAt(i, M.compose(V(x, .035 * Math.sin(x * 3 + z * 4) + .03 * Math.sin(x * 7 - z * 5) + (z > -1 ? .05 : 0), z), Q.setFromAxisAngle(V(0, 1, 0), r(TAU)), V(q, q, q))); I.setColorAt(i, c.setHSL(.08, .16, r(.3, .5))); } I.castShadow = I.receiveShadow = true; scene.add(I); }
  const faceC = document.createElement('canvas'); faceC.width = 1024; faceC.height = 640; const faceT = texture(faceC), sideT = texture(faceC), faceM = new THREE.MeshStandardMaterial({ map: faceT, roughness: 1 }), face = new THREE.Mesh(new THREE.PlaneGeometry(X * 2, DEEP).translate(0, -DEEP / 2, 0), faceM); face.receiveShadow = true; face.userData.part = 'roots'; scene.add(face); sideT.repeat.set(.6, 1);
  for (const s of [-1, 1]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(5, DEEP).rotateY(s * Math.PI / 2).translate(s * X, -DEEP / 2, -2.5), new THREE.MeshStandardMaterial({ map: sideT, roughness: 1, color: '#d9d2c8' })); scene.add(m); }
  const back = new THREE.Mesh(new THREE.PlaneGeometry(X * 2, DEEP).rotateY(Math.PI).translate(0, -DEEP / 2, -5), new THREE.MeshStandardMaterial({ map: faceT, roughness: 1 })); scene.add(back);
  const cyl = (r1, r2, a, b, m, seg = 8) => { const d = b.clone().sub(a), g = new THREE.Mesh(new THREE.CylinderGeometry(r2, r1, d.length(), seg), m); g.position.copy(a).addScaledVector(d, .5); g.quaternion.setFromUnitVectors(V(0, 1, 0), d.clone().normalize()); g.castShadow = true; return g; };
  for (const s of [-1, 1]) { const p = new THREE.Mesh(postG, rust); p.position.set(s * (X - .25), -1.85, -.06); p.scale.y = 1.26; p.castShadow = true; scene.add(p); }
  scene.add(cyl(.02, .02, V(.14, -1, -.05), V(.14, 5.6, -.05), steel)); for (const y of WIRES) for (const z of y > 3 ? [-.13, .02] : [-.05]) scene.add(cyl(.011, .011, V(-X, y, z), V(X, y, z), wireM, 5));
  const hose = tag(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(Array.from({ length: 9 }, (_, i) => V(-X + i, 1.42 - (i % 2 ? .05 : 0), .04))), 40, .034, 7), hoseM), 'drip'); scene.add(hose); for (const x of [-.75, .75]) { scene.add(tag(new THREE.Mesh(new THREE.CylinderGeometry(.05, .04, .09, 8).translate(x, 1.35, .04), hoseM), 'drip')); }
  const drops = new THREE.InstancedMesh(new THREE.SphereGeometry(.028, 8, 8), new THREE.MeshStandardMaterial({ color: '#7fc3ef', roughness: .1 }), 6); { const m = new THREE.Matrix4(); for (let i = 0; i < 6; i++) drops.setMatrixAt(i, m.makeTranslation(i < 3 ? -.75 : .75, 1.2 - (i % 3) * .42, .04)); } drops.visible = false; scene.add(drops);

  // ---------- the vine for one day
  let built = new THREE.Group(), anchors = {}, cuts = {}, cur = null, lit = null, faceKey = '', leafKey = ''; scene.add(built);
  const ringM = new THREE.MeshBasicMaterial({ color: '#e0233c', depthTest: false, transparent: true, opacity: .95 }), rings = new THREE.Group(); rings.renderOrder = 9; scene.add(rings);
  const tubeAlong = (pts, r0, r1, m, part, seg = 5, n = pts.length * 3) => { const c = new THREE.CatmullRomCurve3(pts), g = new THREE.TubeGeometry(c, n, 1, seg), p = g.attributes.position, q = V(); for (let i = 0; i <= n; i++) { const t = i / n, k = lerp(r0, r1, t); c.getPointAt(t, q); for (let j = 0; j <= seg; j++) { const o = i * (seg + 1) + j; p.setXYZ(o, q.x + (p.getX(o) - q.x) * k, q.y + (p.getY(o) - q.y) * k, q.z + (p.getZ(o) - q.z) * k); } } const o = tag(new THREE.Mesh(g, m), part); built.add(o); return o; };
  const shared = new Set([leafG, ballG]);
  function clear() { built.traverse(o => { if (o.geometry && !shared.has(o.geometry)) o.geometry.dispose(); if (o.isInstancedMesh) o.dispose(); }); built.clear(); }
  const flora = new Map(), plant = (k, i) => { const key = k + i; if (!flora.has(key)) { const g = plantGeometry(k, 40 + i * 7 + k.length); shared.add(g.leaf); if (g.bloom) shared.add(g.bloom); flora.set(key, g); } return flora.get(key); };

  function drawFace(water, om, gopher) {
    const key = [Math.round(water * 20), gopher].join(); if (key === faceKey) return; faceKey = key; const g = faceC.getContext('2d'), W = 1024, H = 640, r = rng(21), dry = 1 - water;
    const q = g.createLinearGradient(0, 0, 0, H), at = (k, a, b) => q.addColorStop(k, css(mix(b, a, clamp(dry * (1.35 - k * .8))))); at(0, '#8b6d4b', '#46321f'); at(.16, '#96744e', '#4e3823'); at(.24, '#ab845a', '#62472e'); at(.6, '#bb9468', '#745638'); at(1, '#c4a077', '#7d6044'); g.fillStyle = q; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 5200; i++) { const y = r(H); g.fillStyle = r() < .5 ? `rgba(30,18,8,${r(.05, .22)})` : `rgba(245,220,180,${r(.04, .16)})`; const s = r(1, 4.5); g.fillRect(r(W), y, s, s * .8); }
    for (let i = 0; i < 70; i++) { const y = lerp(H * .22, H, Math.sqrt(r())), s = r(5, 17); g.fillStyle = `hsl(${r(25, 42)} ${r(6, 16)}% ${r(44, 66)}%)`; g.beginPath(); g.ellipse(r(W), y, s, s * r(.5, .8), r(3), 0, TAU); g.fill(); g.strokeStyle = 'rgba(40,25,12,.35)'; g.lineWidth = 1.5; g.stroke(); }
    // Water held in the soil shows as a cool damp sheen, fading where it has dried from the top
    const w = g.createLinearGradient(0, 0, 0, H); w.addColorStop(0, `rgba(56,96,140,${.2 * smooth(.55, 1, water)})`); w.addColorStop(clamp(.15 + dry * .5), `rgba(56,96,140,${.2 * smooth(.2, .9, water)})`); w.addColorStop(1, `rgba(56,96,140,${.26 * smooth(.1, .8, water)})`); g.fillStyle = w; g.fillRect(0, 0, W, H);
    if (dry > .72) { g.strokeStyle = 'rgba(40,24,10,.55)'; for (let i = 0; i < 13; i++) { let x = r(W), y = 0; g.lineWidth = r(1.5, 4); g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 6; k++) g.lineTo(x += r(-9, 9), y += r(6, 22)); g.stroke(); } }
    if (gopher) { g.fillStyle = '#20150c'; g.beginPath(); g.ellipse(W * .72, H * .2, 62, 20, -.08, 0, TAU); g.fill(); g.lineWidth = 30; g.strokeStyle = '#20150c'; g.lineCap = 'round'; g.beginPath(); g.moveTo(W * .72, H * .2); g.quadraticCurveTo(W * .8, H * .16, W * .83, 0); g.stroke(); g.beginPath(); g.moveTo(W * .7, H * .2); g.quadraticCurveTo(W * .6, H * .25, W * .53, H * .22); g.stroke(); }
    g.font = '600 21px Figtree, system-ui, sans-serif'; for (let f = 1; f < DEEP; f++) { const y = f / DEEP * H; g.fillStyle = 'rgba(255,248,232,.8)'; g.fillRect(0, y - 1.5, 26, 3); g.fillText(f + ' ft', 32, y + 7); }
    faceT.needsUpdate = sideT.needsUpdate = true;
  }

  function show(s = {}, opt = {}) {
    cur = [s, opt]; clear(); anchors = {}; cuts = {};
    const marks = opt.marks || [], has = k => marks.includes(k), plan = opt.plan || {}, one = opt.one, r = rng(one ? 8 + one.n * 31 : 8), date = s.date || '2027-06-15', dev = s.dev ?? 0, L = s.leafYear || 3, tall = clamp((s.heightIn ?? 36) / 36, .15, 1.02), H = 3 * Math.min(1, tall), can = clamp(s.canopy ?? 0), water = clamp(s.soil?.water ?? .6), c = { kind: 'mix', heightIn: 4, frac: .7, greenness: 1, ...(s.cover || {}), ...(opt.cover || {}) };
    const sd = sunAt(date).dir; sun.position.set(-Math.abs(sd.x) * 14 - 2, Math.max(6, sd.y * 15), 9);
    // Trunk, graft and grow tube
    const tr = Math.max(.022, (s.trunkIn ?? .3 + L * .3) / 24 * 1.25), old = clamp((L - 2) / 8), wig = (.03 + old * .1) * (one ? r(.6, 2.2) : 1), turn = one ? r(9) : 1, tp = Array.from({ length: 7 }, (_, i) => { const t = i / 6; return V(Math.sin(t * 7 + turn) * wig * Math.sin(t * Math.PI), lerp(-.35, H, t), -.03 + Math.cos(t * 6) * wig * .5 * Math.sin(t * Math.PI)); });
    tubeAlong(tp, tr * 1.25, tr * .85, wood, 'trunk', 9, 36); const gr = new THREE.Mesh(ballG, graftW); gr.scale.set(tr * 1.6, tr * 1.7 + .03, tr * 1.6); gr.position.set(tp[2].x * .4, .3, -.03); built.add(tag(gr, 'graft')); anchors.trunk = V(tr, H * .62, .1); anchors.graft = V(tr + .02, .3, .12); anchors.drip = V(-2.1, 1.4, .1);
    const tubeOn = one ? one.tube && L <= 3 : plan.growTubes !== false && L <= 2 && (s.tubes == null || s.tubes > 0); if (tubeOn) { const t = tag(new THREE.Mesh(new THREE.CylinderGeometry(.19, .19, 1.65, 4, 1, true).rotateY(Math.PI / 4 + .2).translate(0, .84, -.02), tubeM), 'tube'); t.rotation.z = .03; built.add(t); anchors.tube = V(.05, 1.25, .2); delete anchors.trunk; if (H > 1.9) anchors.trunk = V(tr, (H + 1.65) / 2, .1); delete anchors.graft; }
    // Arms along the wire, then spurs, then shoots
    const arm = H > 2.8 ? clamp((L - 1.4) / 1.5) : 0, reach = 2.25 * arm, ar = tr * .72, nodes = [];
    if (arm > .08) {
      for (const k of [-1, 1]) { tubeAlong([tp[6].clone().add(V(0, -.12, 0)), V(k * .14, H - .01, -.04), V(k * reach * .5, H + .045 + old * .03, -.05), V(k * reach, H + .03, -.045)], ar, ar * .6, armW, 'cordon', 8, 24); const n = Math.max(1, Math.round(5.5 * arm)); for (let i = 0; i < n; i++) nodes.push(V(k * lerp(.28, reach - .04, n === 1 ? .6 : i / (n - 1)), H + .05, -.045)); }
      anchors.cordon = V(-reach * .55, H + .02, .08);
    } else nodes.push(V(0, H, -.03));
    const month = +date.slice(5, 7), leafy = dev >= .95 && dev < 5.02, pd = plan.prune?.date, afterPrune = s.pruned ?? (pd && date >= pd ? (new Date(date) - new Date(pd)) / 864e5 < 200 : pd ? false : month < 10 && !(dev >= 4.9 && month > 6)), canes = !leafy && !afterPrune && L > 1;
    const thin = plan.shootThin === false ? 2 : 1, per = arm > .5 ? (thin === 2 ? 2.6 : 1.5) : arm > .08 ? 1.4 : 1, len = Math.max(0, leafy ? (s.shootIn ?? 40) / 12 : canes ? Math.min(3.6, .8 + L * .75) : .12), shoots = [];
    nodes.forEach((n, i) => {
      if (arm > .08) { const e = n.clone().add(V(r(-.03, .03), .17, r(-.02, .02))); tubeAlong([n.clone().add(V(0, -.05, 0)), e], .034, .026, spurW, 'spurs', 6, 3); if (!leafy) (cuts.spurs ||= []).push(e.clone().add(V(0, canes ? .06 : 0, 0))); }
      const k = Math.floor(per + r()); for (let j = 0; j < Math.max(1, k); j++) shoots.push({ base: arm > .08 ? n.clone().add(V((j - .5) * .05, .12, 0)) : n.clone(), i, j });
    });
    anchors.spurs = arm > .08 ? nodes[Math.min(nodes.length - 1, 2)].clone().add(V(0, .12, .06)) : null; if (arm <= .08) delete anchors.spurs;
    const greenness = 1 - smooth(3.3, 4.4, dev), fall = smooth(4.5, 5, dev), leaves = { a: [], b: [], za: [], zb: [] }, spots = [];
    shootM.color.copy(canes ? new THREE.Color('#9a6a42') : mix('#9a6a42', '#8db353', greenness)); if (has('phomopsis')) shootM.color.lerp(new THREE.Color('#4b382b'), .35);
    const burnt = i => has('frost') && i % 3 !== 1;
    for (const [i, q] of shoots.entries()) {
      const l = len * r(.82, 1.12) * (q.j > 1 ? .6 : 1); if (l < .16) { const b = new THREE.Mesh(ballG, dev > .55 ? shootM : spurW); b.scale.set(.026, .04 + .03 * dev, .026); b.position.copy(q.base).add(V(.02, .07, 0)); built.add(tag(b, 'spurs')); continue; }
      const lean = r(-.16, .16), z0 = r(-.1, .06), wob = r(9), sag = Math.max(0, q.base.y + l - 6.5), pts = [], n = Math.max(3, Math.ceil(l * 2)), dead = burnt(i), bent = dead ? .55 : 0;
      for (let k = 0; k <= n; k++) { const t = k / n, y = q.base.y + l * t * (1 - bent * t * .8); pts.push(V(q.base.x + lean * l * t + Math.sin(t * 5 + wob) * .045 + bent * t * t * l * .5, y > 6.4 ? 6.4 + (y - 6.4) * .45 : y, q.base.z + z0 * t + Math.cos(t * 4 + wob) * .04 + (y > 6.2 ? (y - 6.2) * (i % 2 ? .5 : -.5) : 0))); }
      const m = dead ? spurW : shootM; tubeAlong(pts, .021 + .008 * Math.min(1, l / 3), .008, m, canes ? 'spurs' : 'shoots', 5, n * 3);
      if (i === Math.floor(shoots.length * .7)) { anchors[canes ? 'canes' : 'shoots'] = pts.at(-1).clone().lerp(pts.at(-2), .6).add(V(0, 0, .06)); }
      if (!leafy) continue;
      const curve = new THREE.CatmullRomCurve3(pts), step = .27, count = Math.floor(l / step);
      for (let k = 0; k <= count; k++) {
        const t = clamp((k + .35) * step / l), p = curve.getPointAt(t), zone = p.y < H + 1.05 && dev > 1.8, side = (k + i) % 2 ? 1 : -1, young = clamp((1 - t) * l / .9, .25, 1), base = .4 * young * lerp(.7, 1, can);
        for (let e = 0; e < (can > .55 && k < 8 && dev > 1.9 ? 2 : 1); e++) {
          const front = e ? -side : side, drop = r(); if (drop < fall * 1.02) continue;
          if (zone && (plan.leafPull === 'both' || (plan.leafPull === 'morning' && front < 0)) && dev > 2.2 && r() < .8) continue;
          const yaw = (front > 0 ? -Math.PI / 2 : Math.PI / 2) + r(-.95, .95), stem = .16 * young + e * .12, o = V(Math.cos(yaw) * stem, .03 + e * .06, -Math.sin(yaw) * stem).add(p), big = base * r(.8, 1.18) * (e ? .7 : 1), droop = (dead ? 1.5 : .55) + r(-.25, .3) + (water < .25 ? .35 : 0);
          const x = { o, yaw, pitch: -droop, roll: r(-.3, .3), s: big, dead, sun: front > 0, v: r(.86, 1.06) }, sick = r() < (has('pierces') || has('mites') ? .7 : .52); leaves[(zone ? 'z' : '') + (sick ? 'b' : 'a')].push(x); if (zone && front > 0 && k === 2) (cuts.fruitleaves ||= []).push(p.clone().add(o).multiplyScalar(.5));
        }
      }
      if (dev > 1.35) for (const k of [2, 3]) { const t = (k + .35) * step / l; if (t < .9 && !dead) spots.push({ p: curve.getPointAt(t), front: (k + i) % 3 ? 1 : -1, order: r() }); }
      if (dev > 1.2 && dev < 2.4 && thin === 1 && q.j) (cuts.shoots ||= []).push(q.base.clone().add(V(0, .08, 0)));
    }
    if (leafy) {
      const key = [Math.round(dev * 12), red, marks.join()].join(); if (key !== leafKey) { leafKey = key; const base = red ? ramp([[1, '#a9c55c'], [1.6, '#7ea645'], [2.2, '#5d8c39'], [3.4, '#4f7d33'], [4.1, '#76873a'], [4.45, '#b98134'], [4.75, '#a83f2b'], [5, '#8a3a28']], dev) : ramp([[1, '#b7cd68'], [1.6, '#8bb14b'], [2.2, '#6c983e'], [3.4, '#5e8b39'], [4.1, '#94993f'], [4.45, '#d3b544'], [4.75, '#d2a139'], [5, '#a87e38']], dev); drawLeafFace(leafA.userData.c.getContext('2d'), 512, base, [], 5); drawLeafFace(leafB.userData.c.getContext('2d'), 512, base, marks, 6); leafA.map.needsUpdate = leafB.map.needsUpdate = true; }
      const M = new THREE.Matrix4(), E = new THREE.Euler(0, 0, 0, 'YZX'), Q = new THREE.Quaternion(), cc = new THREE.Color();
      for (const [k, m, part] of [['a', leafA, 'leaves'], ['b', leafB, 'leaves'], ['za', zoneA, 'fruitleaves'], ['zb', zoneB, 'fruitleaves']]) { const A = leaves[k]; if (!A.length) continue; const I = new THREE.InstancedMesh(leafG, m, A.length); A.forEach((x, i) => { M.compose(x.o, Q.setFromEuler(E.set(x.roll, x.yaw, x.pitch)), V(x.s, x.s, x.s)); I.setMatrixAt(i, M); I.setColorAt(i, x.dead ? cc.setRGB(1.05 * x.v, .52 * x.v, .42 * x.v) : cc.setRGB(x.v, x.v * (x.sun ? 1.03 : .97), x.v * .95)); }); I.frustumCulled = false; built.add(tag(I, part)); }
      const all = [...leaves.a, ...leaves.b].filter(x => x.sun); if (all.length) { const hi = all.reduce((a, b) => Math.abs(b.o.x + 1) + Math.abs(b.o.y - H - 1.9) < Math.abs(a.o.x + 1) + Math.abs(a.o.y - H - 1.9) ? b : a); anchors.leaves = hi.o.clone().add(V(0, 0, .2)); }
      const zl = [...leaves.za, ...leaves.zb].filter(x => x.sun); if (zl.length > 5 && dev > 1.9 && dev < 4) anchors.fruitleaves = zl.reduce((a, b) => Math.abs(b.o.x - 1.25) < Math.abs(a.o.x - 1.25) ? b : a).o.clone().add(V(0, .05, .25));
    }
    // Flowers, then berries
    const berry = clamp(s.berry ?? smooth(2.1, 3.6, dev)), want = Math.min(26, Math.round(s.clusters ?? (L < 3 ? 0 : Math.min(20, (L - 2) * 8)))); spots.sort((a, b) => a.order - b.order);
    const C = leafy && dev > 1.35 && dev < 4.35 ? spots.slice(0, want) : [], bloom = berry < .04;
    if (C.length) {
      const per = 58, I = new THREE.InstancedMesh(ballG, bloom ? flowerM : berryM, C.length * per), M = new THREE.Matrix4(), cc = new THREE.Color(), Z = V(), fuzz = []; let n = 0; const ripe = clamp(s.color ?? smooth(3, 3.8, dev)), R = bloom ? .013 : lerp(.014, .036, Math.sqrt(berry)), len = bloom ? .34 : lerp(.36, .58, berry), wide = bloom ? .055 : lerp(.055, .135, berry);
      C.forEach((q, ci) => {
        const hang = q.p.clone().add(V(0, -.1, q.front * lerp(.1, .24, can))), rot = has('botrytis') && ci % 2 === 0, pecked = has('birds') && ci % 3 !== 1, mil = has('mildew') && ci % 2 === 0, burn = has('heat') && q.front > 0;
        tubeAlong([q.p, q.p.clone().lerp(hang, .6).add(V(0, .04, 0)), hang.clone().add(V(0, -len * .75, 0))], .012, .007, stemM, bloom ? 'flowers' : 'clusters', 4, 8);
        for (let k = 0; k < per; k++) {
          const t = (k + .5) / per, a = k * 2.39996, w = wide * Math.min(1, .55 + t * 3) * (1 - t * .72) + (k % 9 === 0 && t < .4 ? wide * .45 : 0), z = V(Math.cos(a) * w, -t * len, Math.sin(a) * w).add(hang); let size = R * r(.9, 1.1);
          if (pecked && r() < .42) { if (r() < .6) continue; size *= .55; }
          if (bloom) cc.setHSL(.19, .38, lerp(.62, .84, smooth(1.85, 2.1, dev)) * r(.9, 1.05)); else { const own = clamp((ripe - r(0, .55)) / .42); red ? ramp([[0, '#93b955'], [.35, '#b56f7a'], [.7, '#6b2c58'], [1, '#432452']], own, cc) : ramp([[0, '#93b955'], [.6, '#c5c85c'], [1, '#e2bb4d']], own, cc); }
          if (mil && r() < .75) cc.lerp(new THREE.Color('#e9e8e2'), r(.45, .85)); if (burn && a % TAU > .4 && a % TAU < 2.8) { cc.set('#7d5233'); size *= .82; }
          if (rot && t > .15 && r() < .62) { cc.set('#7b5c49'); size *= .92; if (fuzz.length < 260) fuzz.push([z.clone(), size * r(1.25, 1.6)]); } if (pecked && size < R * .7) cc.set('#4a2a26');
          M.makeScale(size, size * (bloom ? 1 : 1.08), size).setPosition(z); I.setMatrixAt(n, M); I.setColorAt(n++, cc);
        }
        if (ci === 1 || C.length === 1) { anchors[bloom ? 'flowers' : 'clusters'] = hang.clone().add(V(0, -len * .4, wide + .05)); } if (!bloom && dev > 3.2) (cuts.clusters ||= []).push(hang.clone().add(V(0, .05, 0)));
        if (bloom && L < 3) (cuts.flowers ||= []).push(hang.clone().add(V(0, .05, 0)));
      });
      I.count = n; I.frustumCulled = false; built.add(tag(I, bloom ? 'flowers' : 'clusters'));
      if (fuzz.length) { const F = new THREE.InstancedMesh(ballG, fuzzM, fuzz.length); fuzz.forEach(([p, q], i) => F.setMatrixAt(i, M.makeScale(q, q, q).setPosition(p))); F.userData.part = 'clusters'; built.add(F); }
    }
    if (has('mealybug')) { const n = 46, F = new THREE.InstancedMesh(ballG, cottonM, n), M = new THREE.Matrix4(); for (let i = 0; i < n; i++) { const b = nodes[i % nodes.length], q = r(.014, .034); F.setMatrixAt(i, M.makeScale(q * 1.6, q, q).setPosition(b.x + r(-.12, .12), b.y + r(-.05, .16), b.z + r(.03, .09))); } F.userData.part = 'cordon'; built.add(F); }
    // Suckers from the base in spring and early summer
    if (dev > 1.25 && dev < 3 && !tubeOn && L > 1) { for (const [x, h] of [[.1, .5], [-.09, .36]]) { const a = V(0, .14, .02), b = V(x * 2.4, .14 + h * .6, .13), e = V(x * 3.2, .14 + h, .18); tubeAlong([a, b, e], .013, .007, suckM, 'suckers', 5, 8); const I = new THREE.InstancedMesh(leafG, suckL, 5), M = new THREE.Matrix4(), Q = new THREE.Quaternion(); for (let i = 0; i < 5; i++) { const p = a.clone().lerp(e, .35 + i * .16), q = lerp(.32, .16, i / 5); M.compose(p, Q.setFromEuler(new THREE.Euler(0, -Math.PI / 2 + (i % 2 ? 1 : -1), -.4, 'YZX')), V(q, q, q)); I.setMatrixAt(i, M); } built.add(tag(I, 'suckers')); (cuts.suckers ||= []).push(a.clone().add(V(x * .5, .03, .04))); } anchors.suckers = V(.34, .62, .25); }
    // Roots
    const deep = clamp(s.rootFt ?? L * .8, .5, DEEP - .15), chew = has('gophers'), N = Math.round(lerp(5, 12, clamp(L / 6))); for (let i = 0; i < N; i++) { const k = i % 2 ? 1 : -1, out = clamp(deep * r(.35, 1.15) + .25, .4, X - .35) * (i < 2 ? .22 : 1), down = i < 2 ? deep : deep * r(.32, .85), pts = [V(k * tr * .5, -.2, .01)]; for (let q = 1; q <= 5; q++) { const t = q / 5; pts.push(V(k * out * Math.pow(t, .8) + Math.sin(q * 2 + i) * .07, -.2 - (down - .2) * Math.pow(t, 1.15) + Math.sin(q * 3 + i * 2) * .05, .015 + (i % 3) * .012)); } const cutoff = chew && k > 0 && i > 1 ? 3 : 6, main = pts.slice(0, cutoff); tubeAlong(main, tr * (i < 2 ? .7 : .5) + .008, .009, rootM, 'roots', 5, 14); for (let q = 2; q < main.length; q++) for (let f = 0; f < 2 + (L > 3); f++) { const p = main[q].clone().lerp(main[q - 1], r()), w = r(.18, .5); tubeAlong([p, p.clone().add(V(k * w * r(.2, 1), -w * r(.1, .7), .012)), p.clone().add(V(k * w * r(.4, 1.7), -w * r(.5, 1.5), .006))].map(v => (v.y = Math.max(v.y, -DEEP + .05), v.x = clamp(v.x, -X + .05, X - .05), v)), .0065, .003, rootM, 'roots', 3, 5); } }
    anchors.roots = V(-Math.min(1.6, deep * .5), -deep * .5, .15); rootM.color.set(water < .2 ? '#a9835a' : '#d1a56c'); drawFace(water, s.soil?.om, chew); drops.visible = !!(plan.irrigation?.galPerVineWeek && date >= (plan.irrigation.start || '9') && date <= (plan.irrigation.end || '0'));
    top.material.color.copy(mix('#b0956f', '#6b563f', water));
    // Floor between the rows
    const f = s.floor || 'cover', none = c.kind === 'none' || f === 'tilled' || f === 'bare', low = f === 'mowed' || f === 'grazed' ? .22 : f === 'rolled' ? .16 : 0, h = none ? 0 : low ? Math.min(low, (c.heightIn || 3) / 12) : (c.heightIn || 0) / 12, mixOf = { mix: ['grass', 'legume', 'brassica', 'legume', 'grass'], legume: ['legume'], grass: ['grass'], brassica: ['brassica', 'brassica', 'grass'], resident: ['grass', 'grass', 'brassica'] }[c.kind] || ['grass'];
    const tint = mix('#d9bd80', '#86a840', c.greenness ?? 1); if (f === 'rolled') tint.lerp(new THREE.Color('#c9b47c'), .5); const put = (kinds, n, zone, tall, wide, seed, open, colr) => { const q = rng(seed), B = {}; for (let i = 0; i < n; i++) { const k = kinds[i % kinds.length], v = i % 3, z = zone(q); (B[k + '|' + v] ||= []).push([q(-X + .15, X - .15), z, q(TAU), q(.7, 1.2), q(.8, 1.1)]); } const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), cc = new THREE.Color(); for (const [key, A] of Object.entries(B)) { const [k, v] = key.split('|'), g = plant(k, +v); for (const [geo, m, on] of [[g.leaf, greenM, true], [g.bloom, bloomM, open]]) { if (!geo || !on) continue; const I = new THREE.InstancedMesh(geo, m, A.length); A.forEach(([x, z, a, e, t], i) => { M.compose(V(x, 0, z), Q.setFromAxisAngle(V(0, 1, 0), a), V(wide * e, tall * e, wide * e)); I.setMatrixAt(i, M); I.setColorAt(i, m === greenM ? cc.copy(colr).multiplyScalar(t) : cc.set('#fff')); }); I.frustumCulled = false; built.add(tag(I, 'cover')); } } };
    if (h > .06) put(mixOf, Math.round(lerp(40, 330, clamp(c.frac ?? .7))), q => -q(1.15, 4.85), h, clamp(.35 + h * .55, .3, 1.15), 61, !low && (c.greenness ?? 1) > .6 && h > .85 && !(f === 'rolled'), tint);
    if (has('weeds')) put(['brassica', 'grass', 'legume'], 60, q => -q(.05, .95), .75, .75, 62, true, new THREE.Color('#7d9a45'));
    else if (plan.underVine !== 'cultivate' && plan.underVine !== 'mulch' && f !== 'tilled') put(['grass'], 16, q => -q(.1, 1), .22, .4, 63, false, mix('#cdb27a', '#8fa653', c.greenness ?? 1)); anchors.cover = V(2.6, Math.max(.25, h * .8), -1.2);
    if (chew) { const g = new THREE.ConeGeometry(.62, .42, 18, 4), p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) + r(-.04, .04), p.getY(i) + .2 + r(-.03, .03), p.getZ(i) + r(-.04, .04)); g.computeVertexNormals(); const m = new THREE.Mesh(g, moundM); m.position.set(2.65, 0, -.5); m.scale.setScalar(1.15); built.add(tag(m, 'roots')); }
    if (has('erosion')) for (const z of [-1.05, -2.4]) { const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(Array.from({ length: 9 }, (_, i) => V(-X + i, .015, z + Math.sin(i * 1.7) * .13))), 40, .16, 6); g.scale(1, .28, 1); const m = new THREE.Mesh(g, rillM); built.add(m); }
    if (canes && anchors.canes) anchors.spurs = anchors.canes; delete anchors.canes;
    placePins(); light(lit, true); st.shadows(); st.ask();
  }

  // ---------- parts: numbered pins, lit parts and red rings where to cut
  const pin = {}; if (pins) for (const p of VINE_PARTS) { const b = document.createElement('button'); b.type = 'button'; b.className = 'v3-pin' + (p.action === 'cut' ? ' cut' : ''); b.textContent = PART[p.id].n; b.setAttribute('aria-label', p.name); b.title = p.name; b.onclick = () => onPick?.(p.id); st.overlay.append(b); pin[p.id] = b; }
  const placePins = () => { const put = []; for (const id in pin) { const a = anchors[id]; pin[id].hidden = !a; if (!a) continue; const p = st.project(a); pin[id].style.display = p.on ? '' : 'none'; let { x, y } = p; for (let k = 0; k < 6; k++) { const q = put.find(o => Math.hypot(o.x - x, o.y - y) < 33); if (!q) break; const d = Math.hypot(x - q.x, y - q.y) || 1, ux = (x - q.x) / d || .7, uy = (y - q.y) / d || .7; x = q.x + ux * 35; y = q.y + uy * 35; } put.push({ x, y }); pin[id].style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-50%)`; } };
  st.after.push(placePins);
  function light(id, keep) {
    lit = id || null; for (const [part, L] of Object.entries(mats)) for (const m of L) { m.emissive.set(part === lit ? '#ff9d1e' : '#000'); m.emissiveIntensity = part === lit ? m === berryM ? .1 : .38 : 0; }
    for (const k in pin) pin[k].setAttribute('aria-pressed', k === lit); rings.children.slice().forEach(o => { o.geometry.dispose(); rings.remove(o); });
    if (lit && PART[lit]?.action !== 'leave' || lit === 'flowers') for (const p of (cuts[lit] || []).slice(0, 14)) { const o = new THREE.Mesh(new THREE.TorusGeometry(.085, .017, 8, 24), ringM); o.position.copy(p); o.rotation.x = Math.PI / 2 - .5; o.renderOrder = 9; rings.add(o); }
    if (!keep) st.ask(); }
  const ray = new THREE.Raycaster(); st.tap(n => { ray.setFromCamera(n, camera); const h = ray.intersectObjects([built, hose, top, face], true).find(x => x.object.userData.part); if (h) onPick?.(h.object.userData.part); });
  function view(name = 'all', ms = 800) { const w = Math.min(1, camera.aspect / 1.02), t = name === 'fruit' ? V(0, 3.4, 0) : name === 'roots' ? V(0, -1.4, 0) : name === 'top' ? V(0, 0, -2) : V(0, 1.55, -.4), d = (name === 'fruit' ? 6 : name === 'roots' ? 9 : name === 'top' ? 17 : 17) / Math.max(.5, w), k = name === 'top' ? V(.05, 1, .35) : V(-.3, name === 'roots' ? .08 : .17, 1); st.moveTo(t.clone().addScaledVector(k.normalize(), d), t, ms); }
  view('all', 0); show({});
  return { show, light, view, resize: st.resize, has: id => !!anchors[id], _st: st, info: () => ({ triangles: st.renderer.info.render.triangles, calls: st.renderer.info.render.calls }), dispose() { clear(); gritS.dispose(); postG.dispose(); [leafG, ballG].forEach(g => g.dispose()); flora.forEach(g => { g.leaf.dispose(); g.bloom?.dispose(); }); st.dispose(); el.classList.remove('v3-vine'); } };
}
