// Every vine by its own number: the register that keeps the numbers the same from year to year, the card for one vine,
// the map of all of them, and the form that adds a note, reading, photo or phone scan to one.
//
// A vine is listed once its rows are measured (block.layout from the setup file). Numbers run along row 1 from its `a` end,
// then row 2, and so on. They are kept in a document per block ("vines-<block id>"); when a newer layout arrives, each spot
// takes the number of the vine already standing there, and only new spots get new numbers.
// What happens to a vine is ordinary log entries tagged "vine" and "vine:<block id>:<number>", so the log and search see them too.
const FT = 364567, near = 2;   // feet in a degree of latitude; how far a vine may seem to move between two surveys
export const VINE = 'vine', vineTag = (id, n) => `vine:${id}:${n}`;
export const vineOf = r => { const t = r.tags?.find(t => /^vine:.+:\d+$/.test(t)); if (!t) return null; const i = t.lastIndexOf(':'); return { block: t.slice(5, i), n: +t.slice(i + 1) }; };
export const hiddenTag = t => t.startsWith('setup-') || t.startsWith('vine:') || t.startsWith('vine-is:');
export const STATUS = { ok: ['Healthy', '#3f8a45'], weak: ['Weak', '#d9902a'], sick: ['Sick or damaged', '#a3182f'], dead: ['Dead or missing', '#2b2b2b'], new: ['Replanted', '#2a78d6'] };
const TRUNK = 'Vine trunk diameter', HEIGHT = 'Vine height';

const flat = (la0, lo0) => { const k = FT * Math.cos(la0 * Math.PI / 180); return (la, lo) => [(lo - lo0) * k, (la - la0) * FT]; };
// Where each vine in a layout stands: [{ row, spot, lat, lon, t }], row and spot counted from 0
export function spotsOf(layout) {
  return layout.rows.flatMap((q, row) => { const L = Math.hypot(...flat(...q.a)(...q.b)) || 1; return Array.from({ length: q.n }, (_, spot) => { const t = q.first + spot * q.pitch, f = t / L; return { row, spot, t, lat: +(q.a[0] + (q.b[0] - q.a[0]) * f).toFixed(7), lon: +(q.a[1] + (q.b[1] - q.a[1]) * f).toFixed(7) }; }); });
}
// Gives every spot its number. reg: { next, list: [[n, lat, lon, row, spot]] } or null the first time.
export function numberVines(layout, reg) {
  const S = spotsOf(layout);
  if (!reg?.list?.length) { S.forEach((s, i) => s.n = i + 1); return { spots: S, reg: { v: 1, next: S.length + 1, list: S.map(s => [s.n, s.lat, s.lon, s.row, s.spot]) }, changed: true, gone: [] }; }
  const xy = flat(reg.list[0][1], reg.list[0][2]), R = reg.list.map(([n, la, lo]) => ({ n, p: xy(la, lo) })), P = S.map(s => xy(s.lat, s.lon));
  const match = (dx, dy, lim) => { const pairs = []; P.forEach(([x, y], i) => R.forEach((r, j) => { const d = Math.hypot(r.p[0] - x - dx, r.p[1] - y - dy); if (d < lim) pairs.push([d, i, j]); })); pairs.sort((a, b) => a[0] - b[0]); const a = new Map(), used = new Set(); for (const [, i, j] of pairs) if (!a.has(i) && !used.has(j)) { a.set(i, j); used.add(j); } return a; };
  const mid = l => l.sort((a, b) => a - b)[l.length >> 1] || 0, first = match(0, 0, near), dx = mid([...first].map(([i, j]) => R[j].p[0] - P[i][0])), dy = mid([...first].map(([i, j]) => R[j].p[1] - P[i][1])), got = match(dx, dy, near);   // two surveys are rarely lined up to the foot: take out the shared shift first
  let next = reg.next; const seen = new Set(), add = []; S.forEach((s, i) => { if (got.has(i)) { s.n = R[got.get(i)].n; seen.add(s.n); } else { s.n = next++; add.push([s.n, s.lat, s.lon, s.row, s.spot]); } });
  return { spots: S, reg: add.length ? { ...reg, next, list: [...reg.list, ...add] } : reg, changed: add.length > 0, gone: reg.list.filter(q => !seen.has(q[0])).map(q => q[0]) };
}

// Everything known about the vines of one block
export async function loadVines(ctx, block, reports = []) {
  if (!block?.layout?.rows?.length) return null; const { store } = ctx, key = 'vines-' + block.id, L = block.layout;
  const { spots, reg, changed, gone } = numberVines(L, await store.doc(key)); if (changed && ctx.canEdit()) await store.saveDoc(key, reg).catch(e => console.warn('Vine numbers not saved yet', e));
  const xy = flat(spots[0].lat, spots[0].lon), at = (la, lo) => xy(la, lo), far = (v, la, lo) => { const a = at(v.lat, v.lon), b = at(la, lo); return Math.hypot(a[0] - b[0], a[1] - b[1]); };
  const V = { block, reg, gone, list: spots, byN: new Map(), numbers: L.rows.map(() => []), date: L.date };
  for (const v of spots) { V.byN.set(v.n, v); V.numbers[v.row][v.spot] = v.n; const q = L.rows[v.row]; v.of = q.n; v.seen = [];
    v.tube = !!q.up?.includes(v.spot); if (v.tube) v.seen.push(q.tilted?.includes(v.spot) ? 'Grow tube on, slid up and tilted' : 'Grow tube on');
    if (q.hung?.some(t => Math.abs(t + 1 - v.t) < q.pitch / 2)) v.seen.push('A grow tube is hung on the wire here'); if (q.ground?.some(t => Math.abs(t + 1 - v.t) < q.pitch / 2)) v.seen.push('A loose grow tube on the ground here'); }
  const nearest = (la, lo, lim) => { let b = null, d = lim; for (const v of spots) { const q = far(v, la, lo); if (q < d) { d = q; b = v; } } return b; };
  for (const [la, lo] of L.weeds || []) { const v = nearest(la, lo, 3); if (v) { v.weed = true; v.seen.push('A large broad-leaved weed at its base'); } }
  for (const r of reports) { if (!r.what || r.lat == null) continue; for (const v of spots) if (far(v, r.lat, r.lon) < 8) (v.reports ||= []).push(r); }
  V.reload = async () => {
    const [rows, ms] = await Promise.all([store.tagged(VINE), store.measurements()]), by = {}; for (const m of ms) if (m.metric === TRUNK || m.metric === HEIGHT) (by[m.record_id] ||= []).push(m);
    for (const v of spots) { v.records = []; v.status = null; v.trunk = []; v.height = []; }
    for (const r of rows) { const q = vineOf(r), v = q && q.block === block.id && V.byN.get(q.n); if (!v) continue; v.records.push(r); const s = r.tags.find(t => t.startsWith('vine-is:'))?.slice(8); if (s && STATUS[s] && !v.status) { v.status = s; v.since = r.record_date; } for (const m of by[r.id] || []) v[m.metric === TRUNK ? 'trunk' : 'height'].push({ date: r.record_date, v: +m.value }); }
    return V;
  };
  V.info = () => Object.fromEntries(spots.filter(v => v.status).map(v => [v.n, { off: v.status === 'dead', size: v.status === 'new' ? .5 : v.status === 'weak' ? .78 : 1 }]));
  await V.reload().catch(e => console.warn('Vine history not loaded', e)); return V;
}

const end = V => { const q = V.block.layout.rows[0], dy = q.b[0] - q.a[0], dx = (q.b[1] - q.a[1]) * .78; return Math.abs(dy) > Math.abs(dx) ? dy > 0 ? 'south' : 'north' : dx > 0 ? 'west' : 'east'; };
const nth = n => n + (['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || 'th');
export const place = (V, v) => `Row ${v.row + 1}, ${nth(v.spot + 1)} vine from the ${end(V)} end`;
const last = l => l?.[0];

// The card under the 3D view
export function vineCard(ctx, el, V, n, { onPick, onClose, onPart, numbersOn, onNumbers }) {
  const { esc } = ctx, v = n != null ? V.byN.get(n) : null, max = V.reg.next - 1, nums = V.list.map(q => q.n).sort((a, b) => a - b), step = d => { const i = nums.indexOf(n); onPick(nums[(i + d + nums.length) % nums.length]); };
  const S = v?.status && STATUS[v.status], rep = (v?.reports || []).filter((r, i, a) => a.findIndex(q => q.what === r.what && q.date === r.date) === i).slice(0, 4);
  el.innerHTML = `<form class="vfind"><label for="v-n">${esc(V.block.name)} vine</label><input id="v-n" type="number" inputmode="numeric" min="1" max="${max}" placeholder="1 to ${max}" value="${v ? n : ''}"><button class="btn small">Go</button>
    ${v ? '<span class="vstep"><button type="button" class="btn small" data-step="-1"aria-label="Previous vine">‹</button><button type="button" class="btn small" data-step="1" aria-label="Next vine">›</button></span>' : ''}<label class="vnum"><input type="checkbox"${numbersOn ? ' checked' : ''}> Show numbers</label></form>
    ${!v ? `<p class="small muted">Type a number, or zoom in and tap a vine. Vine 1 is at the ${end(V)} end of row 1.</p>` : `<div class="card vcard"><div class="vtop"><canvas width="264" height="264" hidden role="img" aria-label="Vine ${n} from above"></canvas><div class="vmain">
      <h3>Vine ${n} ${S ? `<span class="vst" style="--c:${S[1]}">${esc(S[0])}</span>` : ''}</h3><p class="small">${esc(place(V, v))}</p>
      ${v.trunk?.length || v.height?.length ? `<dl class="vread">${[['Trunk', v.trunk, 'in', 2], ['Height', v.height, 'in', 0]].filter(q => q[1]?.length).map(([k, l, u, d]) => `<div><dt>${k}</dt><dd><b>${last(l).v.toFixed(d)} ${u}</b> <span class="muted small">${esc(ctx.fmtDate(last(l).date))}${l[1] ? `, ${last(l).v - l[1].v >= 0 ? 'up' : 'down'} ${Math.abs(last(l).v - l[1].v).toFixed(d)} since ${esc(ctx.fmtDate(l[1].date))}` : ''}</span></dd></div>`).join('')}</dl>` : ''}
      ${v.seen.length ? `<p class="small"><b>In the photos from ${esc(ctx.fmtDate(V.date))}:</b> ${esc(v.seen.join('. '))}.</p>` : ''}
      ${rep.length ? `<p class="small"><b>Reported within 8 feet:</b> ${esc(rep.map(r => `${r.what} (${ctx.fmtDate(r.date)})`).join(', '))}.</p>` : ''}
      <div class="row vbtn">${ctx.canEdit() ? '<button type="button" class="btn small primary" data-add>Add to this vine</button>' : ''}<button type="button" class="btn small" data-parts>See its parts</button><button type="button" class="btn small" data-close>Done</button></div></div></div>
      <div class="vhist"><h4>History</h4><div class="reclist">${v.records?.length ? v.records.map(ctx.recRow).join('') : '<p class="small muted">Nothing logged for this vine yet.</p>'}</div></div></div>`}`;
  el.querySelector('form').onsubmit = e => { e.preventDefault(); const k = +el.querySelector('#v-n').value; V.byN.has(k) ? onPick(k) : ctx.toast(`There is no vine ${k || ''} here. Numbers run from 1 to ${max}.`, 4000); };
  el.querySelectorAll('[data-step]').forEach(b => b.onclick = () => step(+b.dataset.step)); el.querySelector('.vnum input').onchange = e => onNumbers(e.target.checked);
  if (!v) return; el.querySelector('[data-close]').onclick = onClose; el.querySelector('[data-parts]').onclick = onPart; el.querySelector('[data-add]')?.addEventListener('click', () => vineForm(ctx, V, v, () => onPick(n, true)));
  ctx.bindRecRows(el, v.records || []);
  ctx.picture?.('above').then(pic => { const c = el.querySelector('canvas'); if (!pic || !c || !c.isConnected || !drawAbove(c, pic, v)) return; c.hidden = false; c.title = `From the drone, ${ctx.fmtDate(pic.meta.date)}`; });
}
// The vine as the drone saw it: about 9 feet across, the vine in the middle
function drawAbove(c, { image, meta }, v) {
  const xy = flat(...meta.tl), a = xy(...meta.tr), b = xy(...meta.bl), p = xy(v.lat, v.lon), det = a[0] * b[1] - a[1] * b[0], x = (p[0] * b[1] - p[1] * b[0]) / det * image.width, y = (p[1] * a[0] - p[0] * a[1]) / det * image.height, half = 4.5 / Math.hypot(...a) * image.width;
  if (x < half || y < half || x > image.width - half || y > image.height - half) return false; const g = c.getContext('2d'), W = c.width; g.imageSmoothingQuality = 'high'; g.drawImage(image, x - half, y - half, half * 2, half * 2, 0, 0, W, W);
  g.strokeStyle = '#ffd45e'; g.lineWidth = 3; g.beginPath(); g.arc(W / 2, W / 2, W * .11, 0, 7); g.stroke(); return true;
}

// Every vine of the block laid out the way it is planted
const keep = { show: 'status' };
export function vineMap(ctx, box, V, n, onPick) {
  const { esc } = ctx, count = k => V.list.filter(v => v.status === k).length, F = { status: ['Condition', null], tube: ['Grow tube on', v => v.tube], weed: ['Weed or report near', v => v.weed || v.reports?.length], log: ['Has history', v => v.records?.length] };
  const on = F[keep.show][1], hits = on ? V.list.filter(on).length : 0, color = v => on ? on(v) ? 'var(--gold)' : '' : v.status ? STATUS[v.status][1] : '';
  box.innerHTML = `<div class="row head"><h3 class="grow">${V.list.length} ${esc(V.block.name)} vines</h3></div><div class="chips scrollx">${Object.entries(F).map(([k, [t]]) => `<button type="button" class="btn small" data-f="${k}" aria-pressed="${k === keep.show}">${t}</button>`).join('')}</div>
    <div class="sim-key small">${on ? `<span>${hits} of ${V.list.length} vines</span>` : Object.entries(STATUS).map(([k, [t, c]]) => `<span><i style="background:${c}"></i>${t} ${count(k)}</span>`).join('') + `<span><i class="vno"></i>Not checked yet ${V.list.filter(v => !v.status).length}</span>`}</div>
    <div class="vmap" tabindex="0" role="group" aria-label="All vines by row"><div class="vends small muted"><span>${esc(end(V))} end</span></div>${V.numbers.map((row, i) => `<div class="vrow"><span>Row ${i + 1}</span>${row.map(k => { const v = V.byN.get(k), c = color(v), t = v.status ? STATUS[v.status][0] : 'not checked'; return `<button type="button" data-v="${k}"${c ? ` class="on" style="--c:${c}"` : ''}${k === n ? ' aria-current="true"' : ''} aria-label="Vine ${k}, ${t}">${k}</button>`; }).join('')}</div>`).join('')}</div>
    ${V.gone.length ? `<p class="small muted">Not found in the newest photos: ${V.gone.join(', ')}. Their history is kept in the log.</p>` : ''}`;
  box.querySelectorAll('[data-f]').forEach(b => b.onclick = e => { e.stopPropagation(); keep.show = b.dataset.f; vineMap(ctx, box, V, n, onPick); }); box.querySelectorAll('[data-v]').forEach(b => b.onclick = e => { e.stopPropagation(); onPick(+b.dataset.v); });
}

const SCAN = /\.(glb|spz|ply|splat|ksplat|sog)$/i;
function vineForm(ctx, V, v, done) {
  const { dlg, esc, store } = ctx, q = s => dlg.querySelector(s);
  dlg.innerHTML = `<form id="vf" method="dialog"><div class="dh"><h3 style="flex:1">${esc(V.block.name)} vine ${v.n}</h3><button type="button" class="btn small" id="x">Cancel</button></div><div class="db">
    <label style="margin-top:0">How is it?</label><div class="vstat">${[['', ['No change', 'transparent']], ...Object.entries(STATUS)].map(([k, [t, c]], i) => `<label><input type="radio" name="vs" value="${k}"${i ? '' : ' checked'}>${k ? `<i style="background:${c}"></i>` : ''}${t}</label>`).join('')}</div>
    <label for="v-note">Note</label><textarea id="v-note" rows="2" placeholder="What you saw or did"></textarea>
    <label for="v-file">Photo, video or phone scan</label><input type="file" id="v-file" accept="image/*,video/*,.glb,.spz,.ply,.splat,.ksplat,.sog"><details class="small"><summary>How to scan a vine in 3D</summary><p>Get the free Scaniverse app on an iPhone. Choose Splat, walk slowly once around the vine, then export the scan as SPZ and add that file here. You can then turn the real vine around in the app.</p></details>
    <div class="f2"><div><label for="v-t">Trunk, inches across</label><input id="v-t" type="number" step="0.01" min="0.05" max="12" inputmode="decimal"></div><div><label for="v-h">Height, inches</label><input id="v-h" type="number" step="1" min="1" max="120" inputmode="decimal"></div></div>
    <label for="v-d">Date</label><input type="date" id="v-d" value="${ctx.todayStr()}" required><p id="v-msg" class="small muted" role="status"></p></div><div class="df"><button class="btn primary" id="v-save">Save</button></div></form>`;
  dlg.showModal(); q('#x').onclick = () => dlg.close();
  q('#vf').onsubmit = async e => {
    e.preventDefault(); const s = q('[name=vs]:checked').value, file = q('#v-file').files[0], body = q('#v-note').value.trim(), t = parseFloat(q('#v-t').value), h = parseFloat(q('#v-h').value), ms = []; if (t > 0) ms.push({ metric: TRUNK, value: t, unit: 'in' }); if (h > 0) ms.push({ metric: HEIGHT, value: h, unit: 'in' });
    if (!s && !file && !body && !ms.length) { q('#v-msg').textContent = 'Add a condition, a note, a file or a reading first.'; return; } const scan = file && SCAN.test(file.name);
    if (file?.size > 50e6 && store.mode === 'cloud') { q('#v-msg').textContent = scan ? 'This scan is over 50 MB, the limit on the free plan. Export it as SPZ, which is much smaller.' : 'This file is over 50 MB, the limit on the free plan. Trim it first.'; return; }
    const what = [s && STATUS[s][0], scan ? '3D scan' : file ? /^video/.test(file.type) ? 'video' : 'photo' : '', ms.length && 'measured', !s && !file && !ms.length && 'note'].filter(Boolean).join(', '); q('#v-save').disabled = true;
    try { await store.saveRecord({ kind: scan ? 'document' : file ? /^video/.test(file.type) ? 'video' : 'photo' : 'note', record_date: q('#v-d').value, block_id: V.block.id, title: `${V.block.name} vine ${v.n}: ${what.charAt(0).toLowerCase() + what.slice(1)}`, body: body || null, tags: [VINE, vineTag(V.block.id, v.n), ...(s ? ['vine-is:' + s] : []), ...(scan ? ['scan'] : [])], lat: v.lat, lon: v.lon, measurements: ms }, file || null, m => q('#v-msg').textContent = m);
      dlg.close(); ctx.toast('Saved to vine ' + v.n); await V.reload(); done(); } catch (err) { q('#v-msg').textContent = 'Could not save: ' + err.message; q('#v-save').disabled = false; }
  };
}
