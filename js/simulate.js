// Simulate page: the vineyard in 3D on any date of the season, driven by real weather so far,
// the 16-day forecast and typical weather after that. Below it: growth charts, disease and pest
// risks, a practice what-if, and the sheep planner. Also the compact risk card on Today.
//
// Runs are worked out once per block, weather choice and plan, then kept, so dragging the date
// only looks things up. Numbers come from js/sim.js; nothing here invents them.
import { loadSeason, buildSeries, ensemble, SCENARIOS } from './season.js?v=2027010101';
import { simulate, defaultPlan, PRACTICES, RISKS, riskLevel, riskGrid, sheepPlan } from './sim.js?v=2027010101';
import { STAGE_NAME } from './guide.js?v=2027010101';

import { loadVines, vineCard, vineMap } from './vines.js?v=2027010101';

const DAY = 864e5;
const LEVEL = { low: 'Low', moderate: 'Moderate', high: 'High' };
const addDays = (s, n) => new Date(Date.parse(s + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10);
const gap = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / DAY);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const nice = (s, o = { month: 'short', day: 'numeric' }) => s ? new Date(s + 'T12:00:00').toLocaleDateString('en-US', o) : '';
const dow = s => nice(s, { weekday: 'short' });
const esc0 = v => String(v ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const num = (v, d = 0) => v == null || !Number.isFinite(+v) ? '–' : (+v).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: 0 });
const get = (o, path) => path.split('.').reduce((a, k) => a?.[k], o);
function set(o, path, v) { const ks = path.split('.'), last = ks.pop(); let c = o; for (const k of ks) c = (c[k] ??= {}); c[last] = v; }
const merge = (a, b) => { for (const k in b || {}) { if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] && typeof a[k] === 'object') merge(a[k], b[k]); else if (b[k] !== undefined) a[k] = b[k]; } return a; };
const pause = () => new Promise(r => setTimeout(r));

/* ---------- shared model: season, blocks, plans, runs ---------- */
export function growYear(today) { return +today.slice(0, 4) + (+today.slice(5, 7) >= 11 ? 1 : 0); }

let shared = null;   // kept between pages so coming back is instant
async function model(ctx) {
  const season = await (ctx.season ? ctx.season() : loadSeason(ctx.S.settings?.lat, ctx.S.settings?.lon, ctx.S.settings?.timezone));
  const blocks = ctx.S.blocks.filter(b => b.status !== 'removed').map(ctx.blockInfo);
  const [saved, reports] = await Promise.all([ctx.store.doc('plan').catch(() => null), loadReports(ctx).catch(() => [])]);
  const key = JSON.stringify([season.today, String(season.fetchedAt), blocks, saved, reports.length, ctx.profile?.features?.length]);
  if (shared?.key === key) return shared;
  const year = growYear(season.today), from = `${year - 1}-11-01`, to = `${year}-11-30`;
  const M = shared = { key, season, blocks, reports, features: ctx.profile?.features || [], year, from, to, saved: saved || {}, runs: new Map(), series: new Map(), plans: {} };
  for (const b of blocks) M.plans[b.id] = merge(defaultPlan(b, year), saved?.blocks?.[b.id]);
  M.daysFor = (sc, end = to) => { const k = sc + end; if (!M.series.has(k)) M.series.set(k, buildSeries(season, { from, to: end, scenario: sc })); return M.series.get(k); };
  M.run = (b, sc = 'expected', plan = M.plans[b.id], end = to) => {
    const k = b.id + sc + end + JSON.stringify(plan);
    if (!M.runs.has(k)) { if (M.runs.size > 60) M.runs.delete(M.runs.keys().next().value); M.runs.set(k, simulate({ block: b, days: M.daysFor(sc, end), plan, features: M.features, reports })); }
    return M.runs.get(k);
  };
  return M;
}
async function loadReports(ctx) {
  const [ms, spots] = await Promise.all([ctx.store.measurements(), ctx.store.spots()]);
  const at = Object.fromEntries(spots.map(s => [s.id, s]));
  return ms.filter(m => m.metric.startsWith('Field report: ') && at[m.record_id]).map(m => ({ lat: +at[m.record_id].lat, lon: +at[m.record_id].lon, what: m.metric.slice(14), sev: +m.value, date: m.measured_on }));
}
const planted = b => !b.status || b.status === 'active';
const riskIds = () => Object.keys(RISKS);

/* ---------- words ---------- */
function stageWords(b, s) {
  if (!planted(b)) return '';
  const d = s.dev;
  if (d < .85) return 'the vines are dormant';
  if (d < 1.25) return 'buds are breaking';
  if (d < 1.9) return `shoots are growing, about ${num(s.shootIn)} inches long`;
  if (d < 2.25) return 'the vines are in bloom';
  if (d < 2.9) return `the canopy is ${num(s.canopy * 100)}% full and berries are growing`;
  if (d < 3.3) return s.lbVine > 0 ? 'berries are softening and coloring (veraison)' : 'it is veraison time, with no crop to color';
  if (d < 4) return s.lbVine > 0 ? `fruit is ripening, about ${num(s.brix, 1)} °Brix` : 'the vines are building trunk and roots, with no crop to ripen';
  if (d < 4.6) return s.lbVine > 0 ? 'fruit is ready to pick' : 'shoots have stopped and the wood is hardening';
  return 'leaves are falling and the vines are going dormant';
}
function soilWords(s) { const w = s.soil.water; return w > .85 ? 'soil is full of water' : w > .55 ? 'soil has plenty of water' : w > .3 ? 'soil is drying' : 'soil is dry'; }
function coverWords(s) {
  const c = s.cover; if (!c || c.kind === 'none' || c.frac < .05) return 'the ground is mostly bare';
  if (!c.living || c.greenness < .25) return c.heightIn < 1 ? 'the cover crop is dry or cut down to the ground' : `the cover crop is dry or cut, about ${num(c.heightIn)} inches tall`;
  return `the cover crop is green, about ${num(c.heightIn)} inches tall`;
}
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
function sentence(M, bs, states, date) {
  if (bs.length === 1) {
    const b = bs[0], s = states[b.id], sheep = s.sheep?.count ? ` ${s.sheep.count} sheep are grazing here.` : '';
    const w = [stageWords(b, s), 'the ' + soilWords(s)].filter(Boolean).join(', and ');
    return `${cap(w)}. ${cap(coverWords(s))}.${sheep}`;
  }
  const v = bs.filter(planted), open = bs.filter(b => !planted(b)), parts = [];
  if (v.length) { const w = v.map(b => stageWords(b, states[b.id])); parts.push(new Set(w).size === 1 ? `${cap(w[0])}, and the ${soilWords(states[v[0].id])}.` : v.map((b, i) => `${b.name}: ${w[i]}.`).join(' ')); }
  if (open.length) parts.push(`On the ${open.map(b => b.name).join(' and ')}, ${coverWords(states[open[0].id])}.`);
  const sh = bs.filter(b => states[b.id].sheep?.count); if (sh.length) parts.push(`Sheep are on the ${sh.map(b => b.name).join(' and ')}.`);
  return parts.join(' ');
}
const srcWord = { observed: 'measured weather', forecast: 'the forecast', typical: 'typical weather for the date', replay: 'a past year' };
const lvl = v => `<span class="tag ${riskLevel(v) === 'high' ? 'high' : riskLevel(v) === 'moderate' ? 'watch' : ''}">${LEVEL[riskLevel(v)]}</span>`;
const srcLink = s => { const m = String(s || '').match(/https?:\/\/\S+/); return !s ? '' : m ? `<a href="${esc0(m[0].replace(/[).,;]+$/, ''))}" target="_blank" rel="noopener">${esc0(String(s).replace(m[0], '').replace(/[\s:,(–-]+$/, '').trim() || 'Source: ' + new URL(m[0]).hostname.replace(/^www\./, ''))}</a>` : esc0(s); };

/* ---------- line chart (inline SVG): solid up to today, dashed after ---------- */
function lineChart(box, { series, band, days, today, unit = '', d = 0, max, min = 0, dots = [], label, onDate }) {
  const W = Math.max(260, box.clientWidth || 320), H = 168, L = 40, R = 10, T = 10, B = 24, n = days.length - 1;
  const vals = [...series.flatMap(s => s.vals), ...(band ? band.hi : []), ...dots.map(p => p.v)].filter(Number.isFinite);
  let top = max ?? Math.max(...vals, min + .001) * 1.08; const raw = (top - min) / 3, mag = 10 ** Math.floor(Math.log10(raw)), st = [1, 2, 2.5, 5, 10].map(k => k * mag).find(k => k >= raw) || raw;
  if (max == null) top = min + st * 3; const ticks = max == null ? [0, 1, 2, 3].map(i => min + st * i) : [min, (min + max) / 2, max];
  const x = i => L + (W - L - R) * i / n, y = v => T + (H - T - B) * (1 - (clamp(v, min, top) - min) / (top - min)), ti = clamp(gap(days[0].date, today), 0, n), fi = days.findLastIndex(q => q.src === 'forecast');
  const path = (v, a, b) => { let s = '', on = false; for (let i = a; i <= b; i++) { if (!Number.isFinite(v[i])) { on = false; continue; } s += (on ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v[i]).toFixed(1); on = true; } return s; };
  const months = days.map((q, i) => [q.date, i]).filter(q => q[0].endsWith('-01')), step = Math.ceil(months.length / Math.floor((W - L) / 44));
  const area = band ? 'M' + band.hi.map((v, i) => Number.isFinite(v) ? x(i).toFixed(1) + ' ' + y(v).toFixed(1) : null).filter(Boolean).join('L') + 'L' + band.lo.map((v, i) => Number.isFinite(v) ? x(i).toFixed(1) + ' ' + y(v).toFixed(1) : null).filter(Boolean).reverse().join('L') + 'Z' : '';
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc0(label)}">
    ${fi > ti ? `<rect class="fcw" x="${x(ti)}" y="${T}" width="${x(fi) - x(ti)}" height="${H - T - B}"/>` : ''}
    ${ticks.map(v => `<line class="gl" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${num(v, st < 1 && max == null ? 2 : 0)}</text>`).join('')}
    ${months.filter((_, i) => i % step === 0).map(([s, i]) => `<text x="${x(i)}" y="${H - 6}" text-anchor="${i ? 'middle' : 'start'}">${nice(s, { month: 'short' })}</text>`).join('')}
    ${area ? `<path class="bnd" d="${area}"/>` : ''}
    ${series.map(s => `<path class="ln ${s.c}" d="${path(s.vals, 0, ti)}"/><path class="ln dash ${s.c}" d="${path(s.vals, ti, n)}"/>`).join('')}
    <line class="tdl" x1="${x(ti)}" x2="${x(ti)}" y1="${T}" y2="${H - B}"/>
    ${dots.map(p => { const i = gap(days[0].date, p.date); return i < 0 || i > n ? '' : `<circle class="obs" cx="${x(i)}" cy="${y(p.v)}" r="5"/>`; }).join('')}
    <g class="cur" hidden><line x1="0" x2="0" y1="${T}" y2="${H - B}"/>${series.map(s => `<circle r="4.5" class="${s.c}"/>`).join('')}</g>
    <rect x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" fill="transparent"/></svg><div class="tip" hidden></div>`;
  const svg = box.querySelector('svg'), cur = box.querySelector('.cur'), tip = box.querySelector('.tip');
  const mark = (i, withTip) => {
    cur.removeAttribute('hidden'); const ln = cur.querySelector('line'); ln.setAttribute('x1', x(i)); ln.setAttribute('x2', x(i));
    cur.querySelectorAll('circle').forEach((c, k) => { const v = series[k].vals[i]; c.setAttribute('visibility', Number.isFinite(v) ? 'visible' : 'hidden'); if (Number.isFinite(v)) { c.setAttribute('cx', x(i)); c.setAttribute('cy', y(v)); } });
    tip.hidden = !withTip; if (!withTip) return;
    tip.innerHTML = `<b>${esc0(nice(days[i].date))}</b> <span>${esc0(srcWord[days[i].src] || '')}</span>${series.map(s => `<div>${series.length > 1 ? `<i class="${s.c}"></i>${esc0(s.label)} ` : ''}<b>${num(s.vals[i], d)}${esc0(unit)}</b></div>`).join('')}${band && Number.isFinite(band.lo[i]) ? `<div>Likely ${num(band.lo[i], d)} to ${num(band.hi[i], d)}${esc0(unit)}</div>` : ''}`;
    tip.style.left = clamp(x(i) - tip.offsetWidth / 2, 0, W - tip.offsetWidth) + 'px';
  };
  const idx = e => { const r = svg.getBoundingClientRect(); return clamp(Math.round(((e.clientX - r.left) * W / r.width - L) / (W - L - R) * n), 0, n); };
  let base = null;
  svg.onpointermove = e => mark(idx(e), true); svg.onpointerleave = () => { tip.hidden = true; if (base != null) mark(base, false); };
  svg.onclick = e => onDate?.(days[idx(e)].date);
  return { date(s) { base = clamp(gap(days[0].date, s), 0, n); if (tip.hidden) mark(base, false); } };
}

/* ---------- compact card for Today ---------- */
export async function renderRiskCard(ctx, el) {
  const { esc } = ctx;
  el.innerHTML = '<h2>Risks this week</h2><p class="muted small">Working out this week\u2019s risks…</p>';
  let M; try { M = await model(ctx); } catch (e) { el.innerHTML = `<h2>Risks this week</h2><p class="muted small">Could not work out the risks: ${esc(e.message)}</p>`; return; }
  if (!el.isConnected) return;
  if (!M.blocks.length) { el.hidden = true; return; }
  const today = M.season.today, days = Array.from({ length: 16 }, (_, i) => addDays(today, i)), runs = M.blocks.map(b => ({ b, r: M.run(b) }));
  const at = (r, d) => r.days[gap(r.days[0].date, d)];
  const rows = riskIds().map(id => {
    const strip = days.map(d => runs.reduce((m, { b, r }) => { const v = at(r, d)?.risk?.[id] || 0; return v > m.v ? { v, b } : m; }, { v: 0, b: null })), wk = strip.slice(0, 7), pk = wk.reduce((a, x) => x.v > a.v ? x : a);
    return { id, strip, peak: pk.v, where: runs.filter(({ r }) => days.slice(0, 7).some(d => riskLevel(at(r, d)?.risk?.[id] || 0) !== 'low')).map(x => x.b) };
  }).sort((a, b) => b.peak - a.peak);
  const top = rows.filter(r => riskLevel(r.peak) !== 'low').slice(0, 5), show = top.length ? top : rows.filter(r => r.peak > 5).slice(0, 2);
  const green = runs.some(({ b, r }) => planted(b) && at(r, today)?.dev >= .9 && at(r, today)?.dev < 5);
  el.innerHTML = `<div class="row"><h2 style="flex:1">Risks this week</h2><a class="btn small" href="#simulate/risks">All risks</a></div>
    <p class="small muted" style="margin:4px 0 8px">${top.length ? `${top.length === 1 ? 'One thing' : top.length + ' things'} to keep an eye on over the next 7 days.` : 'Nothing is above low risk for the next 7 days.'}${green ? '' : ' The vines are dormant, so leaf and fruit diseases are off until budbreak.'}</p>
    <div class="sim-cardrisks">${show.map(r => riskRow(r, days, RISKS[r.id])).join('')}</div>
    ${ctx.mildewCardHtml && green ? '<details class="small" style="margin-top:10px"><summary>Powdery mildew index in detail (UC Davis)</summary><div data-pm style="margin-top:8px"></div></details>' : ''}
    <div class="sim-key small"><span><i class="lo"></i>Low</span><span><i class="mo"></i>Moderate</span><span><i class="hi"></i>High</span><span class="muted">Today to ${esc(nice(days[15]))}</span></div>`;
  const pm = el.querySelector('[data-pm]'); if (pm) pm.innerHTML = typeof ctx.mildewCardHtml === 'function' ? ctx.mildewCardHtml() : ctx.mildewCardHtml;
  bindReports(ctx, el);
}
const cell = (v, title) => `<i class="${{ low: 'lo', moderate: 'mo', high: 'hi' }[riskLevel(v)]}" title="${esc0(title)}"></i>`;
function riskRow(r, days, R, extra = '') {
  return `<details class="riskrow"><summary><span class="nm"><b>${esc0(R.name)}</b>${r.where?.length ? `<span class="muted small">${esc0(r.where.map(b => b.name).join(', '))}</span>` : ''}</span>${lvl(r.peak)}
    <span class="cells" role="img" aria-label="${esc0(R.name)}: highest ${Math.round(r.peak)} of 100, ${LEVEL[riskLevel(r.peak)].toLowerCase()}">${r.strip.map((x, i) => cell(x.v, `${x.label || dow(days[i]) + ' ' + nice(days[i])}: ${LEVEL[riskLevel(x.v)]} (${Math.round(x.v)} of 100)`)).join('')}</span></summary>${riskWords(r.id, extra)}</details>`;
}
function riskWords(id, extra = '') {
  const R = RISKS[id];
  return `<div class="rw small">${extra}<p><b>Why:</b> ${esc0(R.why)}</p><p><b>Look for:</b> ${esc0(R.look)}</p><p><b>Where:</b> ${esc0(R.where)}</p><p><b>What to do:</b> ${esc0(R.todo)}</p>${R.source ? `<p class="muted">${srcLink(R.source)}</p>` : ''}<button type="button" class="btn small" data-report="${esc0(id)}">Report what I see</button></div>`;
}
const SIGHT = { mildew: 'Powdery mildew', botrytis: 'Botrytis bunch rot', downy: 'Downy mildew', phomopsis: 'Phomopsis', pierces: "Pierce's disease", leafhopper: 'Leafhoppers', mites: 'Spider mites', mealybug: 'Mealybugs', gophers: 'Gophers or other rodents', birds: 'Birds or wildlife damage', weeds: 'Weeds or unwanted grasses', erosion: 'Other', frost: 'Frost, hail or sunburn damage', heat: 'Frost, hail or sunburn damage' };
function bindReports(ctx, el) {
  el.querySelectorAll('[data-report]').forEach(b => b.onclick = () => { const what = SIGHT[b.dataset.report] || 'Other'; if (!ctx.canEdit()) return ctx.toast('Only editors can add reports');
    ctx.openReport ? ctx.openReport({ what, scout: true }) : ctx.go('#scout'); });
}

/* ---------- the page ---------- */
const TABS = [['vines', 'Each vine'], ['growth', 'Growth'], ['risks', 'Risks'], ['practice', 'Try a practice'], ['sheep', 'Sheep'], ['notes', 'How it works']];
const keep = { view: 'field', block: 'all', scenario: 'expected', layer: null, vine: null, numbers: true, tab: 'growth', risk: 'near', date: null };   // remembered while the app is open

export async function renderSimulate(ctx, el, params) {
  const { esc, toast, store } = ctx, $ = s => el.querySelector(s);
  const want = Array.isArray(params) ? params[0] : typeof params === 'string' ? params : params?.tab; if (TABS.some(t => t[0] === want)) keep.tab = want;
  if (params?.layer) keep.layer = params.layer;
  el.innerHTML = '<div class="card"><p class="muted" role="status" style="margin:0">Loading the season: weather so far, the forecast and past years…</p></div>';
  let M; try { M = await model(ctx); } catch (e) { console.error(e); if (el.isConnected) el.innerHTML = `<div class="card">The simulation could not start: ${esc(e.message)}</div>`; return; }
  if (!el.isConnected) return;
  if (!M.blocks.length) { el.innerHTML = '<div class="card"><h2>Simulate</h2><p>Add your blocks first, then the season can be simulated.</p><a class="btn" href="#blocks">Go to Blocks</a></div>'; return; }
  const mapped = M.blocks.find(b => b.layout?.rows?.length && planted(b)); if (want === 'vine' && params[2]) { const b = M.blocks.find(b => b.id === params[1]); if (b?.layout) { keep.vine = { id: b.id, n: +params[2] }; keep.block = b.id; keep.view = 'field'; } }
  const today = M.season.today, st = keep; let alive = true, playing = 0, frame = 0, field = null, vine = null, charts = [], ens = {}, showWhat = false;
  if (!st.date || st.date < M.from || st.date > M.to) st.date = clamp2(today, M.from, M.to);
  if (st.block !== 'all' && !M.blocks.some(b => b.id === st.block)) st.block = 'all';
  const what = structuredClone(M.plans);   // the "what if" copy
  const sheep = { count: 6, start: `${M.year}-05-25`, winterRows: false, ...(M.saved.sheep || {}) };
  if (ctx.profile?.sheep && !M.saved.sheep) { if (ctx.profile.sheep.count != null) sheep.count = ctx.profile.sheep.count; if (ctx.profile.sheep.arrive) sheep.start = ctx.profile.sheep.arrive; }
  // The flock lives on the open ground. The vine rows only see it in winter, and only if that is switched on.
  const withSheep = (b, p, s = sheep) => { const q = structuredClone(p), open = !planted(b), y = +s.start.slice(0, 4), w0 = s.start.slice(5) > '12-01' ? s.start : `${y}-12-01`;
    q.sheep = open ? { ...q.sheep, count: s.count, start: s.start, end: s.winterRows ? `${y}-11-30` : addDays(s.start, 364), inSeason: false } : { ...q.sheep, count: s.winterRows ? s.count : 0, start: w0, end: `${+w0.slice(0, 4) + 1}-02-20`, inSeason: false }; return q; };
  const planOf = b => { let p = showWhat && st.tab === 'practice' ? what[b.id] : M.plans[b.id]; return st.tab === 'sheep' ? withSheep(b, p) : p; };
  const runOf = b => M.run(b, st.scenario, planOf(b));
  const chosen = () => st.block === 'all' ? M.blocks : M.blocks.filter(b => b.id === st.block);
  const one = () => st.block !== 'all' ? M.blocks.find(b => b.id === st.block) : M.blocks.find(planted) || M.blocks[0];
  const stateAt = (r, d) => r.days[clamp(gap(r.days[0].date, d), 0, r.days.length - 1)];
  const label = b => b.label || b.name, short = b => b.nickname && planted(b) ? `${b.name} (${b.nickname})` : b.name;
  const total = gap(M.from, M.to);

  el.innerHTML = `<div class="sim">
  <div class="row"><h2 class="grow">Vineyard in 3D</h2><div class="seg" role="group" aria-label="What to show"><button type="button" data-view="field">Whole vineyard</button><button type="button" data-view="vine">Close-up vine</button></div></div>
  <div class="chips scrollx" id="s-blocks" role="group" aria-label="Block"></div>
  <div class="sim-top"><div><div class="stage3"><div id="s-field" class="box3"><p class="muted">Loading the 3D view…</p></div><div id="s-vine" class="box3" hidden><p class="muted">Loading the vine…</p></div></div>
    <div id="s-lit" class="small" hidden></div><div id="s-one"></div></div>
  <div class="card sim-side">
    <p class="sim-date"><b id="s-date"></b> <span class="muted small" id="s-src"></span></p>
    <p id="s-say" aria-live="polite"></p>
    <input type="range" id="s-slide" min="0" max="${total}" step="1" aria-label="Date">
    <div class="sim-months" aria-hidden="true">${['Nov', 'Feb', 'May', 'Aug', 'Nov'].map(m => `<span>${m}</span>`).join('')}</div>
    <div class="row jumps"><button type="button" class="btn primary small" id="s-play">Play the season</button><button type="button" class="btn small" data-jump="today">Today</button><button type="button" class="btn small" data-jump="budbreak">Budbreak</button><button type="button" class="btn small" data-jump="bloom">Bloom</button><button type="button" class="btn small" data-jump="veraison">Veraison</button><button type="button" class="btn small" data-jump="harvest">Harvest</button></div>
    <label for="s-sc">Weather after the forecast</label><select id="s-sc">${SCENARIOS.map(s => `<option value="${esc(s.id)}"${s.id === st.scenario ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select><p class="muted small" id="s-scn" style="margin:4px 0 0"></p>
  </div></div>
  <div class="layers"><span class="small lab">Color the ground by</span><div class="chips scrollx" id="s-layers" role="group" aria-label="Color the ground by"></div><div id="s-layer"></div></div>
  <div class="simtabs scrollx" role="tablist" aria-label="Details">${TABS.map(([k, n]) => `<button type="button" role="tab" data-tab="${k}">${n}</button>`).join('')}</div>
  <div id="s-tab" role="tabpanel"></div></div>`;

  /* ---- 3D ---- */
  const sceneBlocks = () => M.blocks;
  const dead = (id, msg) => { const b = $(id); if (b) b.innerHTML = `<p class="muted">${esc(msg)}</p>`; };
  // Real ground heights: from the setup file, or fetched once. Never holds the view up for long.
  const ground = () => Promise.race([import('./terrain.js?v=2027010101').then(m => m.loadTerrain({ store, center: [ctx.S.settings?.lat, ctx.S.settings?.lon], save: ctx.canEdit() })), new Promise(ok => setTimeout(ok, 8000, null))]).catch(() => null);
  let fieldLoad = null, vineLoad = null, vineFor = '';
  function need3d() {
    if (st.view === 'field' && !field && !fieldLoad) fieldLoad = Promise.all([import('./field3d.js?v=2027010101'), ground()]).then(([m, terrain]) => { if (!alive) return; const box = $('#s-field'); box.textContent = '';
      field = m.mountField(box, { blocks: sceneBlocks(), features: M.features, terrain, center: [ctx.S.settings?.lat, ctx.S.settings?.lon], onPick: (kind, id, n) => { if (kind === 'vine') return pickVine(n, { id }); if (kind === 'block' && M.blocks.some(b => b.id === id)) pickBlock(id, true); } }); if (st.block !== 'all') { field.select(st.block); field.view(st.block); } show(); ctx.picture?.('ground').then(p => { if (p && alive) field?.setGround(p); }); toField(true); })
      .catch(e => { console.error(e); dead('#s-field', 'The 3D view could not open on this device. Everything below still works.'); });
    if (st.view === 'vine') { const b = one(), color = /verment|picpoul|blanc|chard|white/i.test(b.variety || '') ? 'white' : 'red', k = (b.variety || '') + color;
      if (vineFor !== k) { vineFor = k; vineLoad = import('./vine3d.js?v=2027010101').then(m => { if (!alive || vineFor !== k) return; const box = $('#s-vine'); vine?.dispose?.(); box.textContent = '';
        vine = m.mountVine(box, { variety: b.variety, color, onPick: id => partWords(m.VINE_PARTS.find(p => p.id === id)) }); vine.parts = m.VINE_PARTS; partWords(null); show(); })
        .catch(e => { console.error(e); vineFor = ''; dead('#s-vine', 'The vine model could not open on this device.'); }); } }
  }
  /* ---- one vine at a time ---- */
  const sets = new Map(); let V = null;   // the block whose vines are on show
  const vineJob = b => { if (!sets.has(b.id)) sets.set(b.id, loadVines(ctx, b, M.reports).catch(e => { console.error(e); return null; })); return sets.get(b.id); };
  function toField(fly) { if (!field || !V) return; field.numbers?.(st.numbers); field.setVines({ [V.block.id]: { numbers: V.numbers, info: V.info() } }); if (st.vine?.id === V.block.id) field.pickVine(V.block.id, st.vine.n, { fly }); }
  function drawVine() {
    const box = $('#s-one'); if (!box) return; if (!V || st.block !== 'all' && st.block !== V.block.id) { box.innerHTML = ''; return; }
    vineCard(ctx, box, V, st.vine?.n ?? null, { numbersOn: st.numbers, onNumbers: on => { st.numbers = on; field?.numbers?.(on); }, onPick: (n, saved) => { if (saved) toField(false); pickVine(n, { fly: !saved }); }, onClose: () => pickVine(null), onPart: () => { st.view = 'vine'; drawChips(); need3d(); show(); } });
  }
  function pickVine(n, { id = V?.block.id, fly = true } = {}) {
    if (!V || id !== V.block.id) return; stop(); const was = st.block; st.vine = n == null || !V.byN.has(n) ? null : { id, n }; if (st.vine && was !== id) { st.block = id; lw = ''; field?.select(id); }
    field?.pickVine(id, st.vine?.n ?? null, { fly }); if (!st.vine) field?.view(id); drawChips(); drawVine(); show(); if (st.tab === 'vines' || st.block !== was) drawTab();
  }
  function tabVines(box) {
    if (!mapped) { box.innerHTML = '<div class="card"><h3>Every vine by its number</h3><p>Load your newest vineyard setup file first. It holds where each vine stands, measured from the drone photos.</p><a class="btn" href="#today">Go to Today to load it</a></div>'; return; }
    if (!V) { box.innerHTML = '<p class="muted">Loading the vines…</p>'; return; } vineMap(ctx, box, V, st.vine?.n, n => { st.view = 'field'; pickVine(n); $('.sim').scrollIntoView({ block: 'start', behavior: 'smooth' }); });
  }
  let lit = null;
  function partWords(p) {
    const box = $('#s-lit'); if (!box) return; box.hidden = st.view !== 'vine'; if (!vine?.parts) return;
    lit = p?.id === lit ? null : p?.id || null; vine.light?.(lit); const q = vine.parts.find(x => x.id === lit), A = { cut: 'Cut', pick: 'Pick', leave: 'Leave it', watch: 'Watch' };
    box.innerHTML = `<div class="chips">${vine.parts.map(x => `<button type="button" class="btn small" data-part="${esc(x.id)}" aria-pressed="${x.id === lit}">${esc(x.name)}</button>`).join('')}</div>${q ? `<p><b>${esc(q.name)}: ${esc((A[q.action] || q.action || '').toLowerCase())}.</b> ${esc(q.where)} ${esc(q.does)} ${esc(q.todo)}</p>` : '<p class="muted">Tap a part of the vine to see what it does and what to do with it.</p>'}`;
    box.querySelectorAll('[data-part]').forEach(b => b.onclick = () => partWords(vine.parts.find(x => x.id === b.dataset.part)));
  }

  /* ---- date and everything that follows it ---- */
  const grids = new Map();
  function gridFor(b, s, date) { const wk = playing ? Math.floor(gap(M.from, date) / 5) : gap(M.from, date), k = [b.id, st.layer, wk, st.scenario, JSON.stringify(planOf(b))].join('|');
    if (!grids.has(k)) { if (grids.size > 120) grids.clear(); grids.set(k, riskGrid({ block: b, state: s, risk: st.layer, features: M.features, reports: M.reports })); } return grids.get(k); }
  function later() { if (!frame) frame = requestAnimationFrame(show); }
  function show() {
    frame = 0; if (!alive || !el.isConnected) return;
    const states = Object.fromEntries(M.blocks.map(b => [b.id, stateAt(runOf(b), st.date)])), s1 = states[one().id];
    $('#s-date').textContent = nice(st.date, { weekday: 'short', month: 'long', day: 'numeric', year: 'numeric' }); $('#s-src').textContent = st.date === today ? 'today' : 'from ' + (srcWord[s1.src] || s1.src);
    $('#s-say').textContent = sentence(M, chosen(), states, st.date);
    const sl = $('#s-slide'); sl.value = gap(M.from, st.date); sl.setAttribute('aria-valuetext', nice(st.date));
    let G = null; if (st.layer) { G = {}; for (const b of M.blocks) if (b.polygon?.length > 2) G[b.id] = gridFor(b, states[b.id], st.date); }
    try { if (st.view === 'field') field?.update({ date: st.date, states, layer: st.layer ? { risk: st.layer, grids: G } : null });
      else vine?.show({ ...s1, ...own() }, { plan: planOf(one()), one: st.vine && V ? { n: st.vine.n, tube: V.byN.get(st.vine.n)?.tube, off: V.byN.get(st.vine.n)?.status === 'dead' } : null, marks: st.layer ? [st.layer] : riskIds().filter(r => riskLevel(s1.risk?.[r] || 0) === 'high').slice(0, 3), cover: s1.cover }); } catch (e) { console.error(e); }
    layerWords(states, G); if (!playing || gap(M.from, st.date) % 4 === 0) charts.forEach(c => c.date(st.date));
  }
  // What was measured on the chosen vine replaces the block's estimate in its close-up
  function own() { const v = st.vine && V?.byN.get(st.vine.n), o = {}; if (!v) return o; const late = l => l?.find(q => q.date <= st.date && gap(q.date, st.date) < 200)?.v; const t = late(v.trunk), h = late(v.height); if (t) o.trunkIn = t; if (h) o.heightIn = h; return o; }
  let lw = '';
  function layerWords(states, G) {
    const box = $('#s-layer'); if (!st.layer) { if (lw) box.innerHTML = lw = ''; return; }
    const R = RISKS[st.layer], bs = chosen(), key = st.layer + bs.map(b => b.id + Math.round((states[b.id].risk?.[st.layer] || 0) / 5)).join() + (playing ? '' : st.date);
    if (key === lw) return; lw = key;
    const open = box.querySelector('details')?.open, why = [...new Set(bs.flatMap(b => G?.[b.id]?.why || []))].slice(0, 5), off = bs.every(b => !(states[b.id].risk?.[st.layer] > 0));
    box.innerHTML = `<div class="card lay"><div class="row"><h3 style="flex:1">${esc(R.name)}</h3>${bs.map(b => `<span class="small">${bs.length > 1 ? esc(b.name) + ' ' : ''}${lvl(states[b.id].risk?.[st.layer] || 0)}</span>`).join('')}</div>
      <p class="small" style="margin:6px 0">${off ? 'Not a concern on this date. Move the date to see when it matters.' : esc(R.why)}</p>
      ${why.length && !off ? `<p class="small" style="margin:6px 0 2px"><b>Why some spots are worse:</b></p><ul class="small">${why.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
      <details class="small"${open ? ' open' : ''}><summary>What to look for and do</summary>${riskWords(st.layer)}</details><div class="sim-ramp small"><span>Lower</span><i></i><span>Higher risk in that spot</span></div></div>`;
    bindReports(ctx, box);
  }
  function drawChips() {
    $('#s-blocks').innerHTML = [['all', 'All blocks'], ...M.blocks.map(b => [b.id, short(b)])].map(([k, n]) => `<button type="button" class="btn small" data-block="${esc(k)}" aria-pressed="${k === st.block}">${esc(n)}</button>`).join('');
    $('#s-layers').innerHTML = [['', 'Growth'], ...riskIds().map(k => [k, RISKS[k].name])].map(([k, n]) => `<button type="button" class="btn small" data-layer="${esc(k)}" aria-pressed="${k === (st.layer || '')}">${esc(n)}</button>`).join('');
    el.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', b.dataset.view === st.view)); $('#s-field').hidden = st.view !== 'field'; $('#s-vine').hidden = st.view !== 'vine'; $('#s-lit').hidden = st.view !== 'vine';
    el.querySelectorAll('[data-tab]').forEach(b => { b.setAttribute('aria-selected', b.dataset.tab === st.tab); }); $('#s-scn').textContent = SCENARIOS.find(s => s.id === st.scenario)?.note || '';
    const has = one(), sm = runOf(has).summary; el.querySelectorAll('[data-jump]').forEach(b => { const k = b.dataset.jump; b.disabled = k !== 'today' && !jumpDate(k); });
  }
  const jumpDate = k => { if (k === 'today') return today; const b = planted(one()) ? one() : M.blocks.find(planted); return b ? runOf(b).summary[k] : null; };
  function pickBlock(id, from3d) { stop(); st.block = id; if (st.vine && st.vine.id !== id) { st.vine = null; field?.pickVine?.(null, null); } if (st.view === 'vine' && !planted(one())) st.view = 'field'; field?.select(id === 'all' ? null : id); if (!from3d) field?.view(id === 'all' ? 'all' : id); drawChips(); need3d(); lw = ''; show(); drawTab(); drawVine(); }
  function stop() { if (playing) { cancelAnimationFrame(playing); playing = 0; } const b = $('#s-play'); if (b) b.textContent = 'Play the season'; }
  function play() {
    if (playing) { stop(); return show(); }
    let i0 = gap(M.from, st.date); if (i0 > total - 10) i0 = 0; $('#s-play').textContent = 'Stop'; const t0 = performance.now(), sec = matchMedia('(prefers-reduced-motion:reduce)').matches ? 40 : 24;
    const tick = t => { if (!alive || !el.isConnected) return; const i = Math.min(total, Math.round(i0 + (t - t0) / 1000 / sec * total)), d = addDays(M.from, i); if (d !== st.date) { st.date = d; show(); } if (i >= total) { stop(); return show(); } playing = requestAnimationFrame(tick); };
    playing = requestAnimationFrame(tick);
  }

  /* ---- tabs ---- */
  function drawTab() { charts = []; const box = $('#s-tab'); box.innerHTML = ''; ({ vines: tabVines, growth: tabGrowth, risks: tabRisks, practice: tabPractice, sheep: tabSheep, notes: tabNotes }[st.tab])(box); }

  // Growth: one small chart per measure, key dates with a range, and how your own readings compare
  const MET = [
    { k: 'canopy', name: 'Canopy', sub: 'percent of the trellis filled', unit: '%', max: 100, f: s => s.canopy * 100, need: planted, metric: null },
    { k: 'brix', name: 'Sugar in the fruit', sub: '°Brix, from veraison', unit: ' °Bx', d: 1, f: s => s.dev >= 2.9 && s.lbVine > 0 && s.brix > 0 ? s.brix : NaN, need: planted, metric: /^Brix$/ },
    { k: 'trunk', name: 'Trunk', sub: 'diameter in inches', unit: ' in', d: 2, f: s => s.trunkIn, need: planted, metric: /^Trunk diameter/i },
    { k: 'water', name: 'Water in the root zone', sub: 'percent of what the soil can hold for plants', unit: '%', max: 100, f: s => s.soil.water * 100, need: () => true, metric: null },
    { k: 'cover', name: 'Cover crop', sub: 'pounds of dry growth per acre', unit: ' lb/ac', f: s => s.cover?.biomass, need: () => true, metric: /^Cover crop biomass/ },
  ];
  async function ensembleFor(b, onDone) {
    const k = b.id + JSON.stringify(planOf(b)); if (ens[k]) return onDone(ens[k]);
    const yrs = ensemble(M.season, { from: M.from, to: M.to }), plan = planOf(b), runs = [];
    for (const y of yrs) { await pause(); if (!alive) return; try { runs.push(simulate({ block: b, days: y.days, plan, features: M.features, reports: M.reports })); } catch (e) { console.error(e); } }
    const q = (a, p) => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length < 3 ? NaN : s[clamp(Math.round((s.length - 1) * p), 0, s.length - 1)]; };
    const n = total + 1, band = {}; for (const m of MET) { band[m.k] = { lo: [], hi: [] }; for (let i = 0; i < n; i++) { const v = runs.map(r => r.days[i] ? m.f(r.days[i]) : NaN); band[m.k].lo.push(q(v, .1)); band[m.k].hi.push(q(v, .9)); } }
    const dates = {}; for (const e of ['budbreak', 'bloom', 'veraison', 'harvest']) { const v = runs.map(r => r.summary[e]).filter(Boolean).map(d => gap(M.from, d)); dates[e] = v.length > 2 ? [addDays(M.from, q(v, .1)), addDays(M.from, q(v, .9))] : null; }
    ens[k] = { band, dates, n: runs.length }; onDone(ens[k]);
  }
  function tabGrowth(box) {
    const b = one(), r = runOf(b), S = r.summary, mets = MET.filter(m => m.need(b)), crop = r.days.some(s => s.lbVine > 0);
    const kd = [['budbreak', 'Budbreak'], ['bloom', 'Bloom'], ['veraison', 'Veraison'], ['harvest', crop ? 'Harvest' : 'Harvest time']];
    box.innerHTML = `<div class="row head"><h3 class="grow">${esc(label(b))}, ${M.year} season</h3>${st.block === 'all' && M.blocks.length > 1 ? '<span class="muted small">Pick a block above to see another</span>' : ''}</div>
    ${planted(b) ? `<div class="keydates">${kd.map(([k, n]) => `<button type="button" class="stat" data-go="${S[k] || ''}"${S[k] ? '' : ' disabled'}><span class="muted small">${n}</span><span class="v">${S[k] ? esc(nice(S[k])) : 'None'}</span><span class="muted small" data-rng="${k}">&nbsp;</span></button>`).join('')}
      <div class="stat"><span class="muted small">Crop</span><span class="v">${crop && S.tons > 0 ? num(S.tons, S.tons < 1 ? 2 : 1) + ' tons' : 'None yet'}</span><span class="muted small">${crop && S.tons > 0 ? `${num(S.tonsPerAc, 1)} tons per acre${S.wineGal ? `, about ${num(S.wineGal)} gal of wine` : ''}` : 'vines are still being trained'}</span></div></div>`
      : `<div class="keydates"><div class="stat"><span class="muted small">Cover crop peak</span><span class="v">${num(S.coverPeakLb)} lb/ac</span><span class="muted small">dry growth</span></div><div class="stat"><span class="muted small">Nitrogen left for the next vines</span><span class="v">${num(S.nToVinesLb)} lb/ac</span><span class="muted small">if the cover is worked in or grazed</span></div></div>`}
    <div class="sim-key small"><span><i class="l now"></i>Worked out from measured weather</span><span><i class="l now ds"></i>Looking ahead</span><span><i class="bd"></i>Likely range from past years</span><span><i class="fw"></i>16-day forecast</span><span><i class="ob"></i>Your own reading</span></div>
    <div class="minis">${mets.map(m => `<figure class="card"><figcaption><b>${m.name}</b><span class="muted small">${m.sub}</span></figcaption><div class="plot" data-c="${m.k}"></div></figure>`).join('')}</div>
    <p class="muted small" id="g-n">Working out the likely range from past years…</p><div id="g-track"></div>
    ${r.events?.length ? `<details class="card"><summary><b>What happens when</b></summary><ul class="ev small">${r.events.map(e => `<li><button type="button" class="linkish" data-go="${esc(e.date)}">${esc(nice(e.date))}</button><span><b>${esc(e.title)}</b> ${esc(e.detail || '')}</span></li>`).join('')}</ul></details>` : ''}
    <details class="card"><summary><b>See the numbers as a table</b></summary><div class="scroll"><table><thead><tr><th>Month start</th>${mets.map(m => `<th class="n">${m.name}</th>`).join('')}</tr></thead><tbody>${r.days.filter(s => s.date.endsWith('-01')).map(s => `<tr><td>${esc(nice(s.date, { month: 'short', year: 'numeric' }))}</td>${mets.map(m => `<td class="n">${num(m.f(s), m.d || 0)}${Number.isFinite(m.f(s)) ? m.unit : ''}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;
    let dots = {};
    const draw = band => { charts = mets.map(m => { const plot = box.querySelector(`[data-c="${m.k}"]`), vals = r.days.map(m.f); if (!vals.some(Number.isFinite)) { plot.innerHTML = '<p class="muted small">No crop this season, so there is nothing to ripen yet.</p>'; return null; }
      return lineChart(plot, { series: [{ label: m.name, vals, c: 'c1' }], band: band?.[m.k], days: r.days, today, unit: m.unit, d: m.d || 0, max: m.max, dots: dots[m.k] || [], label: `${m.name} for ${b.name} over the season`, onDate: goDate }); }).filter(Boolean); charts.forEach(c => c.date(st.date)); };
    let band = null; draw(); box._redraw = () => draw(band);
    if (st.scenario === 'expected') ensembleFor(b, E => { if (!box.isConnected || st.tab !== 'growth' || one().id !== b.id) return; band = E.band; draw(band); $('#g-n').textContent = E.n > 2 ? `The shaded range is where 8 in 10 of the last ${E.n} years would land, starting from this year's weather so far.` : 'There are not enough past years loaded to show a likely range.';
      for (const k in E.dates) { const x = box.querySelector(`[data-rng="${k}"]`); if (x && E.dates[k]) x.textContent = E.dates[k][0] === E.dates[k][1] ? 'very steady' : `likely ${nice(E.dates[k][0])} to ${nice(E.dates[k][1])}`; } });
    else $('#g-n').textContent = `Showing the "${SCENARIOS.find(s => s.id === st.scenario)?.name}" weather. Switch back to expected to see the likely range.`;
    store.measurements().then(ms => { if (!box.isConnected || st.tab !== 'growth') return; const mine = ms.filter(m => m.block_id === b.id && m.measured_on >= M.from && m.measured_on <= today), out = [];
      for (const m of mets) if (m.metric) { const l = mine.filter(x => m.metric.test(x.metric)); if (!l.length) continue; dots[m.k] = l.map(x => ({ date: x.measured_on, v: +x.value })); const z = l.at(-1), sv = m.f(stateAt(r, z.measured_on)); if (Number.isFinite(sv)) out.push(`<li><b>${m.name}:</b> you measured ${num(z.value, 2)}${m.unit} on ${esc(nice(z.measured_on))}. The simulation had ${num(sv, 2)}${m.unit}, ${Math.abs(z.value - sv) <= Math.abs(sv) * .08 ? 'so it is on track.' : z.value > sv ? 'so the vines are ahead of it.' : 'so the vines are behind it.'}</li>`); }
      $('#g-track').innerHTML = `<div class="card small"><b>How it is tracking</b>${out.length ? `<ul>${out.join('')}</ul>` : `<p style="margin:4px 0 0">No readings from this season to compare with yet. ${planted(b) ? 'Trunk diameter now, then Brix from veraison, are the two most useful to log.' : 'A clipped and weighed square of cover crop in spring is the most useful one to log.'} <a href="#measure">Open the measurement sheets</a></p>`}</div>`; if (Object.keys(dots).length) draw(band); }).catch(() => {});
    bindGo(box);
  }
  const bindGo = box => box.querySelectorAll('[data-go]').forEach(b => b.onclick = () => b.dataset.go && goDate(b.dataset.go));
  function goDate(d) { stop(); st.date = clamp2(d, M.from, M.to); show(); }

  // Risks: day by day for the forecast, or month by month for the season
  function tabRisks(box) {
    const bs = chosen(), near = st.risk === 'near', days = Array.from({ length: 16 }, (_, i) => addDays(today, i)), mons = [...new Set(M.daysFor(st.scenario).map(d => d.date.slice(0, 7)))].filter(m => m >= today.slice(0, 7));
    const runs = bs.map(b => ({ b, r: runOf(b) })), val = (r, id, i) => near ? stateAt(r, days[i]).risk?.[id] || 0 : Math.max(0, ...r.days.filter(s => s.date.startsWith(mons[i])).map(s => s.risk?.[id] || 0)), cols = near ? days : mons;
    const ex = !near && runs.map(({ b, r }) => { const by = {}; for (const id of riskIds()) by[id] = mons.map(m => 0); r.days.forEach(s => { const i = mons.indexOf(s.date.slice(0, 7)); if (i >= 0) for (const id of riskIds()) by[id][i] = Math.max(by[id][i], s.risk?.[id] || 0); }); return { b, by }; });
    const v = (k, id, i) => near ? val(runs[k].r, id, i) : ex[k].by[id][i], cn = i => near ? `${dow(days[i])} ${nice(days[i])}` : nice(mons[i] + '-15', { month: 'long' });
    const rows = riskIds().map(id => { const per = runs.map((x, k) => ({ b: x.b, l: cols.map((_, i) => v(k, id, i)) })), strip = cols.map((_, i) => ({ v: Math.max(...per.map(p => p.l[i])), label: cn(i) })), peak = Math.max(...strip.map(x => x.v)); return { id, strip, peak, per, where: bs.length > 1 ? per.filter(p => p.l.some(q => riskLevel(q) !== 'low')).map(p => p.b) : [] }; }).sort((a, b) => b.peak - a.peak);
    const live = rows.filter(r => r.peak >= 10), calm = rows.filter(r => r.peak < 10);
    box.innerHTML = `<div class="row head"><h3 class="grow">${near ? 'The next 16 days' : 'The rest of the season'}${bs.length === 1 ? ', ' + esc(bs[0].name) : ''}</h3><div class="seg" role="group"><button type="button" data-rk="near" aria-pressed="${near}">Next 16 days</button><button type="button" data-rk="season" aria-pressed="${!near}">Whole season</button></div></div>
    <div class="sim-key small"><span><i class="lo"></i>Low</span><span><i class="mo"></i>Moderate</span><span><i class="hi"></i>High</span>${near ? '' : '<span class="muted">Each square is the worst day that month</span>'}</div>
    <div class="card risks"><div class="axis small muted" aria-hidden="true" style="--n:${cols.length}">${cols.map((_, i) => `<span>${near ? (i % 5 === 0 ? esc(nice(days[i], { month: 'numeric', day: 'numeric' })) : '') : esc(nice(mons[i] + '-15', { month: 'narrow' }))}</span>`).join('')}</div>
    ${live.map(r => riskRow(r, days, RISKS[r.id], (r.per.length > 1 ? `<div class="perb">${r.per.map(p => `<div><span>${esc(p.b.name)}</span><span class="cells">${p.l.map((q, i) => cell(q, `${cn(i)}: ${Math.round(q)} of 100`)).join('')}</span></div>`).join('')}</div>` : '') + `<button type="button" class="btn small" data-see="${esc(r.id)}">Show it on the 3D ground</button>`)).join('') || '<p class="small">Nothing above very low risk.</p>'}</div>
    ${calm.length ? `<p class="muted small"><b>Quiet ${near ? 'right now' : 'this season'}:</b> ${calm.map(r => esc(RISKS[r.id].name)).join(', ')}.</p>` : ''}`;
    box.querySelectorAll('[data-rk]').forEach(b => b.onclick = () => { st.risk = b.dataset.rk; drawTab(); });
    box.querySelectorAll('[data-see]').forEach(b => b.onclick = () => { const r = rows.find(x => x.id === b.dataset.see), i = r.strip.reduce((a, x, k) => x.v > r.strip[a].v ? k : a, 0); st.layer = r.id; st.view = 'field'; stop();
      st.date = near ? days[i] : stateMax(r.id, mons[i]); drawChips(); need3d(); lw = ''; show(); $('.sim').scrollIntoView({ block: 'start', behavior: 'smooth' }); });
    const stateMax = (id, m) => { let best = { v: -1, d: st.date }; for (const { r } of runs) for (const s of r.days) if (s.date.startsWith(m) && (s.risk?.[id] || 0) > best.v) best = { v: s.risk[id], d: s.date }; return best.d; };
    bindReports(ctx, box);
  }

  // Practices: your plan against a what-if, same weather
  const meanRisk = (r, id) => { const l = r.days.map(s => s.risk?.[id] || 0).filter(v => v > 0); return l.length ? l.reduce((a, v) => a + v, 0) / r.days.length : 0; }, hiDays = (r, id) => r.days.filter(s => riskLevel(s.risk?.[id] || 0) !== 'low').length;
  const last = r => r.days.at(-1), CMP = b => [
    ...(planted(b) ? [['The vines', [['Trunk at season end', r => last(r).trunkIn, ' in', 2, 1], ['Fullest canopy', r => Math.max(...r.days.map(s => s.canopy)) * 100, '%', 0, 0], ['Days short of water', r => r.summary.stressDays, ' days', 0, -1], ['Crop', r => r.summary.tonsPerAc, ' tons/ac', 1, 0], ['Harvest', r => r.summary.harvest ? gap(M.from, r.summary.harvest) : NaN, '', 0, 0, v => nice(addDays(M.from, v))], ['Sugar at harvest', r => r.summary.brixAtHarvest, ' °Bx', 1, 0]]]] : []),
    ['The soil', [['Organic matter change', r => r.summary.omChange, '%', 3, 1], ['Nitrogen freed for vines', r => r.summary.nToVinesLb, ' lb/ac', 0, 0], ['Cover crop peak', r => r.summary.coverPeakLb, ' lb/ac', 0, 1], ['Days at risk of erosion', r => hiDays(r, 'erosion'), ' days', 0, -1]]],
    ['Water', [['Water used by plants and air', r => r.summary.waterUsedIn, ' in', 1, 0], ['Irrigation', r => r.summary.irrigationGal, ' gal', 0, -1], ['Soil water on July 15', r => (r.days.find(s => s.date.endsWith('-07-15')) || last(r)).soil.water * 100, '%', 0, 1]]],
    ['Disease and pests', [...(planted(b) ? ['mildew', 'botrytis', 'leafhopper', 'mites'] : []), 'gophers', 'weeds'].filter(k => RISKS[k]).map(k => [`Days above low: ${RISKS[k].name.toLowerCase()}`, r => hiDays(r, k), ' days', 0, -1])],
    ['Work', [['Hand and tractor hours', r => r.summary.labourHr, ' hr', 0, -1], ['Mowing passes', r => r.summary.mowPasses, '', 0, -1], ['Tractor passes', r => r.summary.tractorPasses, '', 0, -1], ['Sprays', r => r.summary.sprays, '', 0, -1]]],
  ];
  const yrs = { n: 1, res: null };
  function tabPractice(box) {
    const b = one(), list = PRACTICES.filter(p => !p.onlyFor || (p.onlyFor === 'planted') === planted(b)), groups = [...new Set(list.map(p => p.group))];
    const ctl = p => { const v = get(what[b.id], p.path), id = 'pr-' + p.id; const inp = p.type === 'select' ? `<select id="${id}">${p.options.map(o => `<option value="${esc(o.v)}"${String(o.v) === String(v) ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`
      : p.type === 'date' ? `<input type="date" id="${id}" value="${esc(v || '')}">` : p.type === 'toggle' ? `<input type="checkbox" id="${id}"${v ? ' checked' : ''}>` : `<input type="range" id="${id}" min="${p.min}" max="${p.max}" step="${p.step || 1}" value="${esc(v ?? p.min)}">`;
      return `<div class="ctl${p.type === 'toggle' ? ' tog' : ''}" data-ctl="${esc(p.id)}"><label for="${id}">${esc(p.name)}${p.type === 'range' ? ` <output>${num(v, 1)}${esc(p.unit ? ' ' + p.unit : '')}</output>` : ''}</label>${inp}<details class="small"><summary>What it does</summary><p>${esc(p.help || '')}</p>${p.evidence ? `<p class="muted">${srcLink(p.evidence)}</p>` : ''}</details></div>`; };
    const openG = box._open || new Set([groups[0]]);
    box.innerHTML = `<div class="row head"><h3 class="grow">Try a practice on ${esc(label(b))}</h3></div><p class="small muted" style="margin:0 0 10px">Change anything on the left. The right side runs the same weather twice, once with your plan and once with the change.</p>
    <div class="grid2 prac"><div class="stack">${groups.map(g => `<details class="card grp" data-g="${esc(g)}"${openG.has(g) ? ' open' : ''}><summary><b>${esc(g)}</b><span class="chg small"></span></summary>${list.filter(p => p.group === g).map(ctl).join('')}</details>`).join('')}</div>
    <div class="stack"><div class="card cmp"><div id="p-sum"></div><div id="p-cmp"></div>
      <div class="row" style="margin-top:12px"><button type="button" class="btn primary" id="p-save">Make this my plan</button><button type="button" class="btn" id="p-reset">Start over</button></div>
      <label class="row small" style="font-weight:600"><input type="checkbox" id="p-3d"${showWhat ? ' checked' : ''}> Show the what-if in the 3D view</label></div>
      <div class="card"><div class="row"><h3 style="flex:1">Over the years</h3><button type="button" class="btn small" id="p-yrs">Run 5 years</button></div><p class="small muted" id="p-yn" style="margin:4px 0 0">Repeats both choices each year with typical weather, as the vines get older and the soil changes.</p><div id="p-years"></div></div></div></div>`;
    const run2 = () => [M.run(b, st.scenario, M.plans[b.id]), M.run(b, st.scenario, what[b.id])];
    const changed = () => list.filter(p => JSON.stringify(get(what[b.id], p.path)) !== JSON.stringify(get(M.plans[b.id], p.path)));
    const upd = () => {
      const [A, B] = run2(), ch = changed(), big = [];
      const tb = CMP(b).map(([g, rows]) => { const rr = rows.map(([n, f, u, d, good, fmt]) => { const x = f(A), y = f(B); if (!Number.isFinite(x) && !Number.isFinite(y)) return ''; const df = y - x, t = Math.abs(df) < .5 * 10 ** -d || !Number.isFinite(df), F = v => Number.isFinite(v) ? (fmt ? fmt(v) : num(v, d)) : 'None';
          if (!t) big.push({ n, u, df, d, rel: Math.abs(df) / Math.max(Math.abs(x), Math.abs(y), 10 ** -d * 5), good: good * Math.sign(df), fmt });
          return `<tr class="${t ? 'same' : ''}"><td>${esc(n)}${u && !/^Days/.test(n) ? ` <span class="muted">${esc(u.trim())}</span>` : ''}</td><td class="n">${F(x)}</td><td class="n">${F(y)}</td><td class="n df ${t || !good ? '' : good * df > 0 ? 'good' : 'bad'}">${t ? 'same' : `${df > 0 ? '▲' : '▼'} ${num(Math.abs(df), d)}${fmt ? ' days' : ''}`}</td></tr>`; }).join(''); return rr ? `<tr class="gh"><th colspan="4">${esc(g)}</th></tr>${rr}` : ''; }).join('');
      big.sort((p, q) => q.rel - p.rel); const say = x => /^Days above low: /.test(x.n) ? `${x.n.slice(16)} days ${x.df > 0 ? 'up' : 'down'} ${num(Math.abs(x.df))}` : x.fmt ? `${x.n.toLowerCase()} ${num(Math.abs(x.df))} days ${x.df > 0 ? 'later' : 'earlier'}` : `${x.n.charAt(0).toLowerCase() + x.n.slice(1)} ${x.df > 0 ? 'up' : 'down'} ${num(Math.abs(x.df), x.d)}${x.u}`, g1 = big.filter(x => x.good > 0).slice(0, 3), g2 = big.filter(x => x.good < 0).slice(0, 3), g3 = big.filter(x => !x.good).slice(0, 2);
      box.querySelector('#p-sum').innerHTML = !ch.length ? '<p style="margin:0"><b>No changes yet.</b> Move a control to see what it would do.</p>' : !big.length ? '<p style="margin:0"><b>Hardly any difference</b> in this weather.</p>' : `<p style="margin:0 0 4px"><b>What would change</b></p>${g1.length ? `<p class="small better">Better: ${esc(g1.map(say).join('; '))}.</p>` : ''}${g2.length ? `<p class="small worse">Worse: ${esc(g2.map(say).join('; '))}.</p>` : ''}${g3.length ? `<p class="small">Also: ${esc(g3.map(say).join('; '))}.</p>` : ''}`;
      box.querySelector('#p-cmp').innerHTML = `<table><thead><tr><th></th><th class="n"><i class="sw c1"></i>Your plan</th><th class="n"><i class="sw c2"></i>What if</th><th class="n">Change</th></tr></thead><tbody>${tb}</tbody></table>`;
      box.querySelectorAll('.grp').forEach(d => { const n = ch.filter(p => p.group === d.dataset.g).length; d.querySelector('.chg').textContent = n ? `${n} changed` : ''; });
      box.querySelector('#p-save').disabled = !ch.length || !ctx.canEdit(); box.querySelector('#p-reset').disabled = !ch.length; if (showWhat) { drawChips(); later(); }
    };
    let t; list.forEach(p => { const c = box.querySelector('#pr-' + CSS.escape(p.id)); c.oninput = () => { let v = p.type === 'toggle' ? c.checked : p.type === 'range' ? +c.value : c.value; if (p.type === 'select') v = p.options.find(o => String(o.v) === v)?.v; if (p.type === 'date' && !v) return; set(what[b.id], p.path, v); const o = box.querySelector(`[data-ctl="${CSS.escape(p.id)}"] output`); if (o) o.textContent = num(v, 1) + (p.unit ? ' ' + p.unit : ''); clearTimeout(t); t = setTimeout(() => box.isConnected && upd(), 90); }; });
    box.querySelectorAll('.grp').forEach(d => d.ontoggle = () => { d.open ? openG.add(d.dataset.g) : openG.delete(d.dataset.g); box._open = openG; });
    box.querySelector('#p-3d').onchange = e => { showWhat = e.target.checked; drawChips(); lw = ''; show(); };
    box.querySelector('#p-reset').onclick = () => { what[b.id] = structuredClone(M.plans[b.id]); drawTab(); show(); };
    box.querySelector('#p-save').onclick = async () => { M.plans[b.id] = structuredClone(what[b.id]); if (await savePlan('Saved as your plan for ' + b.name)) { drawTab(); show(); } };
    box.querySelector('#p-yrs').onclick = async e => { e.target.disabled = true; e.target.textContent = 'Working…'; const R = await years(b, M.plans[b.id], what[b.id]); if (!box.isConnected || !R) return; e.target.disabled = false; e.target.textContent = 'Run again'; drawYears(box.querySelector('#p-years'), R, b); };
    upd();
  }
  // One unbroken 5-year run per choice, so soil, roots and trunks carry over from year to year
  async function years(b, p1, p2) {
    const out = []; for (const p of [p1, p2]) { await pause(); if (!alive) return null; const r = M.run(b, st.scenario, p, `${M.year + 4}-11-30`);
      out.push(Array.from({ length: 5 }, (_, k) => { const y = M.year + k, l = stateAt(r, `${y}-11-30`), h = (r.summary.harvests || []).filter(q => q.date.startsWith(y)); return { y, l, om: l.soil.om, t: h.reduce((a, q) => a + (q.tonsPerAc ?? 0), 0), tot: r.summary }; })); }
    return out;
  }
  function drawYears(box, [A, B], b) {
    const M4 = [...(planted(b) ? [['Crop, tons per acre', x => x.t, 1], ['Trunk, inches across', x => x.l.trunkIn, 1]] : []), ['Soil organic matter, %', x => x.om, 2]].filter(m => [...A, ...B].some(x => m[1](x) > 0));
    box.innerHTML = `<div class="sim-key small"><span><i class="sw c1"></i>Your plan</span><span><i class="sw c2"></i>What if</span></div>${M4.map(([n, f, d]) => { const mx = Math.max(...[...A, ...B].map(f)) || 1; return `<div class="yr"><b class="small">${esc(n)}</b><div class="yb">${A.map((x, i) => `<div><span class="bars"><i class="c1" style="height:${Math.max(2, f(x) / mx * 100)}%" title="${x.y}, your plan: ${num(f(x), d)}"></i><i class="c2" style="height:${Math.max(2, f(B[i]) / mx * 100)}%" title="${x.y}, what if: ${num(f(B[i]), d)}"></i></span><span class="small muted">${x.y}</span></div>`).join('')}</div><p class="small muted">By ${A.at(-1).y}: ${num(f(A.at(-1)), d)} with your plan, ${num(f(B.at(-1)), d)} with the change.</p></div>`; }).join('')}<p class="small" style="margin:14px 0 0"><b>All 5 years together:</b> ${num(A[0].tot.labourHr)} hours of work with your plan, ${num(B[0].tot.labourHr)} with the change. Irrigation ${num(A[0].tot.irrigationGal)} gallons against ${num(B[0].tot.irrigationGal)}.</p>`;
  }
  async function savePlan(msg) {
    if (!ctx.canEdit()) { toast('Only editors can save a plan'); return false; }
    try { const doc = { ...(M.saved || {}), year: M.year, blocks: { ...(M.saved?.blocks || {}), ...Object.fromEntries(M.blocks.map(b => [b.id, M.plans[b.id]])) } }; await store.saveDoc('plan', doc); M.saved = doc; toast(msg); return true; } catch (e) { toast('Could not save: ' + e.message); return false; }
  }

  // Sheep
  function tabSheep(box) {
    const breed = ctx.profile?.sheep?.breed || 'Babydoll wethers', barn = M.features.find(f => /barn/i.test(f.name || ''));
    box.innerHTML = `<div class="row head"><h3 class="grow">What sheep would do here</h3></div><div class="grid2"><div class="card"><div class="ctl"><label for="sh-n">${esc(breed)} <output id="sh-o"></output></label><input type="range" id="sh-n" min="0" max="12" step="1" value="${sheep.count}"></div>
      <label for="sh-a">They arrive</label><input type="date" id="sh-a" value="${esc(sheep.start)}">
      <label class="row small" style="font-weight:600;margin-top:14px;flex-wrap:nowrap"><input type="checkbox" id="sh-in"${sheep.winterRows ? ' checked' : ''}> <span>Also graze the vine rows in winter, December to late February, with every trunk protected</span></label>
      <p class="muted small" style="margin-bottom:0">Otherwise they stay on the open ground all year. They are never put in the vines while there are buds or leaves.</p></div><div class="card" id="sh-k"></div></div>
      <div id="sh-b"></div>`;
    const calc = () => {
      const end = addDays(sheep.start, 364), bl = M.blocks.map(b => ({ block: b, run: M.run(b, st.scenario, withSheep(b, M.plans[b.id]), end), base: M.run(b, st.scenario, withSheep(b, M.plans[b.id], { ...sheep, count: 0 }), end) })), opened = bl.filter(x => !planted(x.block)), P = sheepPlan({ count: sheep.count, blocks: sheep.winterRows || !opened.length ? bl : opened, barn, arrive: sheep.start });
      const hay = P.monthly.reduce((a, m) => a + (+m.hayLb || 0), 0), pass = f => bl.reduce((a, x) => a + (x.base.summary[f] || 0) - (x.run.summary[f] || 0), 0), saved = pass('mowPasses'), hrs = pass('labourHr');
      $('#sh-o').textContent = sheep.count;
      $('#sh-k').innerHTML = `<div class="stats">${[[num(P.feedLbDay, 1) + ' lb', 'dry feed they eat a day'], [num(P.waterGalDay, 1) + ' gal', 'water a day in warm weather'], [num(P.acresNeeded, 1) + ' acres', 'of cover crop to feed them'], [num(hay) + ' lb', 'hay to buy in the first year'], [num(P.manureLbDay, 0) + ' lb', 'manure spread a day'], [num(P.nLbSeason, 1) + ' lb', 'nitrogen returned']].map(([v, l]) => `<div class="stat"><div class="v">${v}</div><div class="muted small">${l}</div></div>`).join('')}</div>`;
      const mx = Math.max(1, ...P.monthly.map(m => m.grazeDays || 0), 31);
      $('#sh-b').innerHTML = sheep.count ? `<p>${saved > 0 || Math.abs(hrs) >= 1 ? `Compared with no sheep, the plan has ${saved > 0 ? `${num(saved)} fewer mowing pass${saved === 1 ? '' : 'es'}` : 'the same mowing'}${Math.abs(hrs) >= 1 ? ` and about ${num(Math.abs(hrs))} ${hrs > 0 ? 'fewer' : 'more'} hours of work` : ''}, not counting time to care for them.` : 'They would not save a mowing pass in the first year: spring growth outruns them.'} ${esc(P.note || '')}</p>
        <h3>Where they graze</h3><div class="shcal">${P.monthly.map(m => { const g = m.grazeDays || 0, w = Array.isArray(m.where) ? m.where.join(', ') : m.where || ''; return `<div class="shm${g ? '' : ' off'}"><b>${esc(nice(m.month + '-15', { month: 'short', year: 'numeric' }))}</b><span class="mb"><i style="width:${g / mx * 100}%"></i></span><span class="small">${g ? `${num(g)} days grazing` : 'No grazing'}${m.hayLb > 0 ? `, ${num(m.hayLb)} lb hay` : ''}</span><span class="small wh">${esc(w)}</span>${m.note ? `<span class="small muted">${esc(m.note)}</span>` : ''}</div>`; }).join('')}</div>
        <div class="grid2 imp"><div class="card"><h3>What gets better</h3>${imps(P.impacts, true)}</div><div class="card"><h3>What to watch</h3>${imps(P.impacts, false)}</div></div>
        <div class="card"><h3>Rules to keep them and the vines safe</h3><ul class="rules">${P.rules.map(r => `<li>${esc(r)}</li>`).join('')}</ul></div>
        <div class="row" style="margin-top:14px"><button type="button" class="btn primary" id="sh-note">Save this as a note</button><button type="button" class="btn" id="sh-plan">Put the sheep in my plan</button><button type="button" class="btn" id="sh-see">See them in 3D</button></div>` : '<p>No sheep. Slide to 1 or more to see their impact.</p>';
      $('#sh-note')?.addEventListener('click', () => note(P, hay, saved)); $('#sh-plan')?.addEventListener('click', async () => { M.saved = { ...M.saved, sheep: { ...sheep } }; for (const b of M.blocks) M.plans[b.id] = withSheep(b, M.plans[b.id]); for (const b of M.blocks) what[b.id] = structuredClone(M.plans[b.id]); if (await savePlan('Sheep added to your plan')) show(); });
      $('#sh-see')?.addEventListener('click', () => { const d = bl.flatMap(x => x.run.days).find(s => s.sheep?.count > 0 && s.date >= sheep.start); if (!d) return toast('With these dates they are never out on a block this season', 4000); st.view = 'field'; st.layer = null; st.block = 'all'; field?.select(null); drawChips(); need3d(); stop(); st.date = d.date; show(); field?.view('sheep'); $('.sim').scrollIntoView({ block: 'start', behavior: 'smooth' }); });
      later();
    };
    const good = i => i.good === true || i.type === 'good' || i.kind === 'good' || (i.good && !i.watch);
    const imps = (l, g) => l.filter(i => !!good(i) === g).map(i => `<div class="im small"><b>${esc(i.title)}</b><p>${esc(i.detail)}</p>${i.source ? `<p class="muted">${srcLink(i.source)}</p>` : ''}</div>`).join('');
    const note = async (P, hay, saved) => { if (!ctx.canEdit()) return toast('Only editors can add notes');
      const body = [`${sheep.count} ${breed}, arriving ${nice(sheep.start, { month: 'long', day: 'numeric', year: 'numeric' })}. Simulated with ${SCENARIOS.find(s => s.id === st.scenario)?.name.toLowerCase() || 'expected'} weather.`, `They eat about ${num(P.feedLbDay, 1)} lb of dry feed and drink about ${num(P.waterGalDay, 1)} gal a day. Hay to buy in the first year: about ${num(hay)} lb. Mowing passes saved: ${num(Math.max(0, saved))}.`, 'Where they graze:\n' + P.monthly.map(m => `- ${m.label || m.month}: ${Array.isArray(m.where) ? m.where.join(', ') : m.where}${m.grazeDays ? `, ${num(m.grazeDays)} days` : ''}${m.note ? `. ${m.note}` : ''}`).join('\n'), 'What gets better:\n' + P.impacts.filter(good).map(i => `- ${i.title}: ${i.detail}`).join('\n'), 'What to watch:\n' + P.impacts.filter(i => !good(i)).map(i => `- ${i.title}: ${i.detail}`).join('\n'), 'Rules:\n' + P.rules.map(r => '- ' + r).join('\n')].join('\n\n');
      const btn = $('#sh-note'); btn.disabled = true; try { await store.saveRecord({ kind: 'note', record_date: today, block_id: null, title: `Sheep plan: ${sheep.count} ${breed}`, body, tags: ['sheep', 'simulation'] }); toast('Saved to the log'); } catch (e) { toast('Could not save: ' + e.message); } btn.disabled = false; };
    let t; const on = () => { sheep.count = +$('#sh-n').value; $('#sh-o').textContent = sheep.count; sheep.start = $('#sh-a').value || sheep.start; sheep.winterRows = $('#sh-in').checked; clearTimeout(t); t = setTimeout(() => box.isConnected && st.tab === 'sheep' && calc(), 90); };
    ['#sh-n', '#sh-a', '#sh-in'].forEach(s => $(s).oninput = on); calc();
  }

  // Honest limits and the assumptions behind the numbers
  function tabNotes(box) {
    const src = M.season.days, n = k => src.filter(d => d.src === k).length;
    box.innerHTML = `<div class="grid2"><div class="card"><h3>How this works</h3><ul class="rules">
      <li>Each day adds that day's warmth, rain and drying to every block: soil water, cover crop, shoots, fruit, then disease and pest risk.</li>
      <li>So far it has ${num(n('observed'))} days of measured weather and ${num(n('forecast'))} days of forecast. After that it uses typical weather for the date, from the last ${num(Object.keys(M.season.pastYears || {}).length)} years.${M.season.offline ? ' <b>The weather service could not be reached, so typical North Coast weather is standing in.</b>' : ''}</li>
      <li>Disease and pest numbers are 0 to 100 for how well the weather and the vines suit that problem. They are not proof it is there. Only scouting shows that.</li>
      <li>The colored ground is a guess at which spots are worse, from edges, trees, shade, dust and your own reports.</li></ul></div>
      <div class="card"><h3>Where it can be wrong</h3><ul class="rules"><li>Past about 7 days a forecast is weak. Dates months away can be off by two weeks or more.</li><li>It has not been checked against your vines yet. Each reading you log makes it easier to see how far off it is.</li><li>It does not know about vine virus, rootstock problems, or a spray you did not log.</li><li>Use it to compare choices and plan where to look. Do not use it alone to decide a spray, a pick date or a purchase.</li></ul></div></div>
      <div class="card" style="margin-top:14px"><div class="row"><h3 style="flex:1">What it assumes about your blocks</h3>${ctx.openBlockFacts ? '' : '<a class="btn small" href="#blocks">Edit blocks</a>'}</div>${M.blocks.map(b => { const s = b.soil || {}, c = b.cover || {}; return `<div class="ass"><div class="row"><b style="flex:1">${esc(label(b))}</b>${ctx.openBlockFacts ? `<button type="button" class="btn small" data-facts="${esc(b.id)}">Edit block facts</button>` : ''}</div><ul class="small">
        <li>Soil: ${s.depth_ft ? `${num(s.depth_ft, 1)} ft deep, holds ${num(s.awc_in_per_ft, 1)} in of water per foot, ${num(s.om_pct, 1)}% organic matter` : 'typical North Coast loam'}${s.assumed !== false ? ' <b>(assumed; a soil test would fix this)</b>' : ''}</li>
        ${planted(b) ? `<li>Spacing: ${num(b.row_spacing_ft, 1)} by ${num(b.vine_spacing_ft, 1)} ft${b.vinesEst ? `, about ${num(b.vinesEst)} vines` : ''}${b.spacingAssumed ? ' <b>(assumed; measure one row gap and one vine gap)</b>' : ''}</li>${b.planted_year ? `<li>Planted ${esc(b.planted_year)}${b.rootstock ? ` on ${esc(b.rootstock)}` : ''}${b.plant_source ? `. ${esc(b.plant_source)}` : ''}</li>` : ''}` : '<li>No vines. Only soil, cover crop and ground pests are simulated.</li>'}
        <li>Cover crop: ${esc({ mix: 'a legume and grain mix', legume: 'legumes', grass: 'grasses or grains', brassica: 'mustards', resident: 'whatever grows on its own', none: 'none' }[c.kind] || c.kind || 'a mix')}${c.planted ? `, planted ${esc(nice(c.planted, { month: 'short', year: 'numeric' }))}` : ''}${c.assumed_mix ? ' <b>(assumed; ask what seed was used)</b>' : ''}${c.note ? `. ${esc(c.note)}` : ''}</li></ul></div>`; }).join('')}</div>`;
    box.querySelectorAll('[data-facts]').forEach(x => x.onclick = () => ctx.openBlockFacts(ctx.S.blocks.find(b => b.id === x.dataset.facts)));
  }

  /* ---- wiring ---- */
  el.onclick = e => { const b = e.target.closest('button'); if (!b || !el.contains(b)) return; const d = b.dataset;
    if (d.block) pickBlock(d.block); else if (d.view) { st.view = d.view; drawChips(); need3d(); show(); if (d.view === 'field') field?.resize?.(); else if (st.block === 'all' || !planted(one())) { const v = M.blocks.find(planted); if (v && st.block !== v.id) pickBlock(v.id); } }
    else if (d.layer !== undefined) { st.layer = d.layer || null; lw = ''; if (st.layer && st.view === 'vine') { /* marks show on the vine too */ } drawChips(); show(); }
    else if (d.tab) { stop(); if (st.tab === 'sheep' && d.tab !== 'sheep' && st.block === 'all') field?.view('all'); st.tab = d.tab; drawChips(); drawTab(); show(); }
    else if (d.jump) { const x = jumpDate(d.jump); if (x) goDate(x); } else if (b.id === 's-play') play(); };
  $('#s-slide').oninput = e => { if (playing) stop(); st.date = addDays(M.from, +e.target.value); later(); };
  $('#s-sc').onchange = e => { st.scenario = e.target.value; lw = ''; drawChips(); show(); drawTab(); };
  let rw = el.clientWidth; const ro = new ResizeObserver(() => { const w = el.clientWidth; if (w && Math.abs(w - rw) > 4) { rw = w; field?.resize?.(); if (st.tab === 'growth') $('#s-tab')._redraw?.(); } }); ro.observe(el);
  if (mapped) vineJob(mapped).then(v => { if (!alive || !v) return; V = v; if (st.vine && !V.byN.has(st.vine.n)) st.vine = null; toField(true); drawVine(); if (st.vine && st.view === 'vine') show(); if (st.tab === 'vines') drawTab(); });
  drawChips(); need3d(); show(); drawTab(); charts.forEach(c => c.date(st.date));
  return () => { alive = false; stop(); cancelAnimationFrame(frame); ro.disconnect(); el.onclick = null; field?.dispose?.(); vine?.dispose?.(); };
}
function clamp2(d, a, b) { return d < a ? a : d > b ? b : d; }
