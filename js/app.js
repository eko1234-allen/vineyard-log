import { store } from './data.js?v=2027010101';
import { loadWeather, WMO } from './weather.js?v=2027010101';
import { guidance, STAGES, STAGE_NAME, leafYear, ageLabel, calendarStage, mildewRisk, mildewLevel, MILDEW_LEVELS } from './guide.js?v=2027010101';
import { addBase, mapKeys, rememberKeys } from './basemaps.js?v=2027010101';
import { renderPhotos, photoChecklist, checklistHtml, bindChecklist } from './gallery.js?v=2027010101';
import { loadSeason } from './season.js?v=2027010101';
import { registerApp, watchUpdates, fill as installCard } from './install.js?v=2027010101';
import { readFootage, planFor, blockFor, shrinkPhoto, shrinkVideo, posterFrame, fmtDuration, fmtHeight, isOverview, overviewLayer, photoMetaFromUrl } from './drone.js?v=2027010101';
import { hiddenTag, vineOf } from './vines.js?v=2027010101';
import { CATEGORIES, PROTOCOLS, PROTOCOL, parseReadings, suggestFor, vinesPerAcre, PEST_METRICS, pressure } from './protocols.js?v=2027010101';

// ---------- helpers
const $ = (s, el = document) => el.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const parseDay = s => new Date(s + 'T12:00:00');
const fmtDate = s => s ? parseDay(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
const dow = s => parseDay(s).toLocaleDateString(undefined, { weekday: 'short' });
const fmtSize = b => b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB';
const main = $('#main'), dlg = $('#dlg');
registerApp();
watchUpdates();
function toast(msg, ms = 2600) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.append(t); setTimeout(() => t.remove(), ms); }
const PALETTE = ['#9b2335', '#c9a227', '#3d6b35', '#2d6a9f', '#8a4fa3', '#c2621b'];

const ICON = {
  note: 'M5 3h10l4 4v14H5zM14 3v5h5M8 12h8M8 16h8',
  audio: 'M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
  video: 'M3 6h12v12H3zM15 10l6-3v10l-6-3',
  photo: 'M3 6h4l2-2h6l2 2h4v13H3zM12 16a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  sheet: 'M4 4h16v16H4zM4 10h16M4 15h16M10 4v16',
  doc: 'M6 3h9l4 4v14H6zM9 13h7M9 17h5',
  lab: 'M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3',
  work: 'M14 6l4 4-9 9H5v-4zM13 7l4 4',
  spray: 'M8 8h6v13H8zM11 8V5h4M17 4h2M17 7h3M17 10h2',
  harvest: 'M12 4c0 3-2 4-2 4m2-4c2 0 3 1 3 1M9 11a2.5 2.5 0 1 0 0 .1M15 11a2.5 2.5 0 1 0 0 .1M12 15a2.5 2.5 0 1 0 0 .1M12 19a2 2 0 1 0 0 .1',
};
const KINDS = [
  ['note', 'Note', 'note'], ['audio', 'Voice memo / audio', 'audio'], ['video', 'Video', 'video'], ['photo', 'Photo', 'photo'],
  ['spreadsheet', 'Spreadsheet', 'sheet'], ['document', 'Document / PDF', 'doc'], ['lab', 'Lab result / sample', 'lab'],
  ['work', 'Work done', 'work'], ['spray', 'Spray / application', 'spray'], ['harvest', 'Harvest', 'harvest'],
  ['measure', 'Measurement sheet', 'lab'],
];
const KIND = Object.fromEntries(KINDS.map(k => [k[0], { label: k[1], icon: k[2] }]));
const svg = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICON[name] || ICON.note}"/></svg>`;
const METRICS = [
  ['Brix', '°Bx'], ['pH', ''], ['TA', 'g/L'], ['YAN', 'mg/L'], ['Berry weight', 'g'], ['Cluster count', 'per vine'],
  ['Cluster weight', 'g'], ['Yield', 'tons'], ['Pruning weight', 'lb/vine'], ['Shoot count', 'per vine'],
  ['Stem water potential', 'bars'], ['Soil moisture', '%'], ['Irrigation', 'gal/vine'], ['Rainfall (gauge)', 'in'], ['Vine count', 'vines'],
];
PROTOCOLS.forEach(p => p.fields.forEach(x => { if (!METRICS.some(m => m[0] === x.metric)) METRICS.push([x.metric, x.unit]); }));
const kindFromFile = f => f.type.startsWith('audio') ? 'audio' : f.type.startsWith('video') ? 'video' : f.type.startsWith('image') ? 'photo'
  : /\.(csv|xlsx?|ods|tsv)$/i.test(f.name) ? 'spreadsheet' : 'document';

// ---------- state
const S = { me: null, settings: null, blocks: [], profile: {}, weather: null, weatherErr: null, filters: {}, charts: [] };
const blockName = id => S.blocks.find(b => b.id === id)?.name || '';
const blockColor = (b, i) => b.color || PALETTE[i % PALETTE.length];

async function loadSheetJS() {
  if (window.XLSX) return window.XLSX;
  await new Promise((ok, bad) => { const s = document.createElement('script'); s.src = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js'; s.onload = ok; s.onerror = bad; document.head.append(s); });
  return window.XLSX;
}

// ---------- boot / auth
async function boot() {
  const session = await store.session();
  if (!session) return renderLogin();
  S.me = await store.me();
  if (!S.me?.role) return renderNotMember();
  $('#userBox').textContent = store.mode === 'demo' ? 'Demo mode' : S.me.email;
  $('#userBox').onclick = () => store.mode === 'cloud' && confirmDialog('Sign out?', 'Sign out', async () => { await store.signOut(); location.reload(); });
  [S.settings, S.blocks, S.profile] = await Promise.all([store.settings(), store.blocks(), store.doc('profile').then(p => p || {}).catch(() => ({}))]);
  if (S.settings?.vineyard_name) { $('#vname').textContent = S.settings.vineyard_name; document.title = S.settings.vineyard_name; }
  refreshWeather();
  window.addEventListener('hashchange', route);
  route();
}
store.onAuth(s => { if (s && !S.me) boot(); });

function renderLogin() {
  $('#tabs').hidden = true;
  main.innerHTML = `<div class="card login"><h2>Sign in</h2>
    <p class="muted">Only people on the vineyard's member list can see its records. The first person to create an account becomes the owner.</p>
    <form id="lf"><label for="em">Email</label><input id="em" type="email" required autocomplete="email">
    <label for="pw">Password</label><input id="pw" type="password" required minlength="8" autocomplete="current-password">
    <div class="row" style="margin-top:14px"><button class="btn primary" id="si">Sign in</button><button class="btn" type="button" id="su">Create account</button></div></form>
    <p id="lmsg" class="muted small"></p></div>`;
  const msg = t => $('#lmsg').textContent = t;
  $('#lf').onsubmit = async e => {
    e.preventDefault();
    try { await store.signIn($('#em').value.trim(), $('#pw').value); location.reload(); }
    catch (err) { msg(/confirm/i.test(err.message) ? 'Please click the confirmation link in your email first, then sign in here.' : 'Could not sign in: ' + err.message); }
  };
  $('#su').onclick = async () => {
    if (!$('#lf').reportValidity()) return;
    try {
      const live = await store.signUp($('#em').value.trim(), $('#pw').value);
      if (live) location.reload();
      else msg('Account created. Check your email and click the confirmation link (if the page it opens shows an error, that is fine). Then come back here and press Sign in.');
    } catch (err) { msg('Could not create the account: ' + err.message); }
  };
}
function renderNotMember() {
  main.innerHTML = `<div class="card login"><h2>Not on the member list yet</h2><p>You're signed in as <b>${esc(S.me?.email)}</b>, but this email isn't on the vineyard's member list. Ask the owner to add it in Supabase (members table).</p>
  <button class="btn" id="so">Sign out</button></div>`;
  $('#so').onclick = async () => { await store.signOut(); location.reload(); };
}

async function refreshWeather() {
  if (S.settings?.lat == null || S.settings?.lon == null) { S.weatherErr = 'Set the vineyard location on the Blocks page to get weather.'; return; }
  try {
    S.weather = await loadWeather(S.settings.lat, S.settings.lon, S.settings.timezone);
    S.weatherErr = null;
    if (S.me.role === 'editor') store.saveWeather(S.weather.history.slice(-30)).catch(() => {});
  } catch (e) { S.weatherErr = 'Weather could not load: ' + e.message; }
  if ((location.hash || '#today') === '#today' || location.hash === '#data') route();
}

// Five sections; each holds a few pages, shown as a second row of tabs. Old links (#log, #drone...) keep working.
const SECTIONS = {
  today: [['today', 'Today']],
  simulate: [['simulate', 'Growth and forecast'], ['blocks', 'Block map']],
  scout: [['scout', 'Problem map'], ['photos', 'Photos'], ['drone', 'Drone']],
  cellar: [['cellar/harvest', 'Harvest'], ['cellar/wine', 'Wine']],
  log: [['log', 'Log'], ['measure', 'Measure'], ['data', 'Charts']],
};
const sectionOf = page => Object.keys(SECTIONS).find(k => SECTIONS[k].some(([h]) => h.split('/')[0] === page)) || 'today';
let leave = null, turn = 0;
// The heavier pages load only when opened
const lazy = (file, fn) => async (el, params) => {
  el.innerHTML = '<p class="muted">Loading…</p>';
  let mod; try { mod = await file(); } catch { el.innerHTML = '<div class="card">This page could not load. Check your connection, then open it again.</div>'; return null; }
  return el.isConnected ? mod[fn](ctx, el, params) : null;
};
const simulateMod = () => import('./simulate.js?v=2027010101'), cellarMod = () => import('./cellar.js?v=2027010101');
const PAGES = { today: renderToday, log: renderLog, measure: renderMeasure, scout: renderScout, drone: renderDrone, blocks: renderBlocks, data: renderData,
  simulate: lazy(simulateMod, 'renderSimulate'), cellar: lazy(cellarMod, 'renderCellar'), photos: (el, params) => renderPhotos(ctx, el, params) };
const HOSTED = new Set(['simulate', 'cellar', 'photos']);   // pages that get their own element and may return a clean-up function

async function route() {
  const [name, ...params] = (location.hash || '#today').slice(1).split('/'), page = PAGES[name] ? name : 'today', sec = sectionOf(page), me = ++turn;
  try { leave?.(); } catch (e) { console.warn(e); } leave = null;
  S.charts.forEach(c => c.destroy()); S.charts = [];
  document.querySelectorAll('#tabs a').forEach(a => { if (a.dataset.s === sec) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  const here = params.length ? `${page}/${params[0]}` : page === 'cellar' ? 'cellar/harvest' : page, sub = $('#subtabs'), l = SECTIONS[sec];
  sub.hidden = l.length < 2 || page === 'cellar';   // the cellar page has its own Harvest / Wine switch
  sub.innerHTML = l.map(([h, n]) => `<a href="#${h}"${h === here || h === page ? ' aria-current="page"' : ''}>${esc(n)}</a>`).join('');
  main.dataset.page = page;
  if (!HOSTED.has(page)) return PAGES[page]();
  main.innerHTML = demoBanner() + '<div class="host"></div>';
  const done = await PAGES[page]($('.host', main), page === 'cellar' ? { tab: params[0], lot: params[1] } : params);
  if (typeof done === 'function') { if (me === turn) leave = done; else done(); }
}

// ---------- block facts (private "profile" document: nickname, where the vines came from, soil, cover crop, trees and buildings)
const profBlock = b => ({ ...(S.profile?.blocks?.[b.name] || {}), ...(S.profile?.blocks?.[b.id] || {}) });
function blockInfo(b) {
  const p = profBlock(b), row = Number(b.row_spacing_ft || p.row_spacing_ft) || 7, vine = Number(b.vine_spacing_ft || p.vine_spacing_ft) || 5;
  return { ...b, ...p, id: b.id, name: b.name, variety: b.variety, label: p.nickname ? `${b.name} (${p.nickname})` : b.name, row_spacing_ft: row, vine_spacing_ft: vine,
    spacingAssumed: !(b.row_spacing_ft || p.row_spacing_ft) || !(b.vine_spacing_ft || p.vine_spacing_ft), vinesEst: p.layout?.rows ? p.layout.rows.reduce((s, q) => s + (q.n || 0), 0) : b.area_acres && (b.status || 'active') === 'active' ? Math.round(b.area_acres * 43560 / (row * vine)) : null };
}
let seasonJob = null;
const season = () => seasonJob ||= (S.settings?.lat == null ? Promise.reject(new Error('Set the vineyard location in Vineyard settings first.')) : loadSeason(S.settings.lat, S.settings.lon, S.settings.timezone)).catch(e => { seasonJob = null; throw e; });
const ctx = {
  store, S, main, dlg, $, esc, toast, canEdit: () => canEdit(), confirmDialog, openEditor, openRecord, openReport, fmtDate, fmtNum: v => fmtNum(v), todayStr, blockName, blockColor, svg, recRow: r => recRow(r), bindRecRows,
  get profile() { return S.profile || {}; }, blockInfo, season, go: h => { if (location.hash === h) route(); else location.hash = h; }, rerender: route,
  picture, openBlockFacts: b => openBlock(S.blocks.find(x => x.id === b.id) || b), mildewCardHtml: () => S.weather ? mildewCard(S.weather, guidance(S.weather, S.blocks, S.weather.todayStr)) : '',
};

// Setup file (.json made by Claude for this vineyard): fills in block facts and adds any starter notes, once each.
async function loadSetup(file) {
  loadSetup.found = 0;
  const p = JSON.parse(await file.text());
  if (p._file !== 'vineyard-profile') throw new Error('That is not a vineyard setup file.');
  const { log_entries = [], terrain, pictures = {}, was = {}, outlines = {}, findings = [], ...rest } = p, old = S.profile || {};
  const blocks = { ...rest.blocks };
  for (const [k, v] of Object.entries(old.blocks || {})) { const mine = Object.entries(v).filter(([f, x]) => f !== 'layout' && JSON.stringify(x) !== JSON.stringify(was[k]?.[f])); blocks[k] = { ...blocks[k], ...Object.fromEntries(mine) }; }   // anything you typed in the app wins; facts an older setup file got wrong (`was`) do not
  // Large pictures go to file storage once; the profile keeps where they are and which ground they show
  const pics = { ...old.pictures }; for (const [k, { data, ...meta }] of Object.entries(pictures)) { const had = pics[k], size = data.length; if (had?.path && had.date === meta.date && had.size === size) { pics[k] = { ...had, ...meta }; continue; } pics[k] = { ...meta, size, path: await store.putPicture(k, await (await fetch(data)).blob()) }; if (had?.path) store.dropPicture(had.path).catch(() => {}); } picJobs.clear();
  const next = { ...old, ...rest, pictures: pics, blocks, sheep: { ...rest.sheep, ...old.sheep } };
  await store.saveDoc('profile', next); S.profile = next; if (terrain) await store.saveDoc('terrain', terrain);
  // A better block outline replaces the first rough one, but never one drawn or edited in the app
  for (const b of S.blocks) { const o = outlines[b.name]; if (o && JSON.stringify(b.polygon) === JSON.stringify(o.was)) Object.assign(b, await store.saveBlock({ ...b, polygon: o.now })); }
  let n = 0;
  for (const e of log_entries) {
    const tag = 'setup-' + e.key;
    if ((await store.records({ tag, limit: 1 })).length) continue;
    await store.saveRecord({ kind: e.kind || 'note', record_date: e.date || todayStr(), title: e.title, body: e.body, tags: [...(e.tags || []), tag], block_id: S.blocks.find(b => b.name === e.block)?.id || null }); n++;
  }
  // Problems seen in the photos go on the Scout map, once each
  const have = findings.length ? new Set((await store.records({ tag: 'imported', limit: 2000 })).flatMap(r => r.tags || [])) : null;
  for (const f of findings) { const tag = 'setup-' + f.key; if (have.has(tag)) continue; await saveFinding(findingFrom(f), [tag]); loadSetup.found++; }
  return n;
}
// A picture from the setup file, ready to draw: { image, meta }, or null when there is none
const picJobs = new Map();
function picture(name) {
  const meta = S.profile?.pictures?.[name]; if (!meta?.path) return Promise.resolve(null);
  if (!picJobs.has(name)) picJobs.set(name, store.fileUrl(meta.path).then(u => fetch(u)).then(r => { if (!r.ok) throw new Error('picture ' + r.status); return r.blob(); }).then(b => createImageBitmap(b)).then(image => ({ image, meta })).catch(e => { console.warn('Picture not loaded', name, e); picJobs.delete(name); return null; }));
  return picJobs.get(name);
}
function setupPicker(el) {
  el.querySelectorAll('input[data-setup]').forEach(i => i.onchange = async e => {
    const f = e.target.files[0]; if (!f) return; e.target.value = ''; if (f.size > 1e6) toast('Loading the setup file…', 6000);
    try { const n = await loadSetup(f); if (dlg.open) dlg.close(); toast(`Vineyard setup loaded${n ? `, with ${n} note${n === 1 ? '' : 's'} added to the log` : ''}${loadSetup.found ? `, with ${loadSetup.found} problem${loadSetup.found === 1 ? '' : 's'} added to the Scout map` : ''}`, 5000); route(); }
    catch (err) { toast('Could not load that file: ' + err.message, 5000); }
  });
}
const setupBanner = () => { const first = !S.profile?.blocks; return canEdit() && S.blocks.length && (first || !(S.profile.version >= 4)) ? `<div class="banner row"><span style="flex:1 1 240px"><b>One file to add.</b> ${first ? 'Load your vineyard setup file to fill in block names, plant source, cover crop, trees and buildings, and your 2026 wines.' : 'Load your new vineyard setup file to put your December 31 drone photo on the 3D ground and give every Vermentino vine its number. It is a larger file, so give it up to a minute. What you typed in the app stays.'}</span><label class="btn small filebtn">Choose setup file<input type="file" data-setup accept=".json,application/json"></label></div>` : ''; };

const demoBanner = () => store.mode === 'demo' ? `<div class="banner"><b>Demo mode.</b> Records are saved only in this browser and uploaded files last until you reload. Add your Supabase keys in <code>js/config.js</code> to store everything in the cloud.</div>` : '';
const canEdit = () => S.me?.role === 'editor';

// ---------- TODAY
function renderToday() {
  const W = S.weather;
  const head = `<div class="row head"><h2>${esc(new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }))}</h2></div>`;
  const quick = canEdit() ? `<div class="quick">${[['photo', 'Take a photo', 'photo'], ['report', 'Report a problem', 'spray'], ['weigh', 'Weigh fruit', 'harvest'], ['wine', 'Wine reading', 'lab'], ['note', 'Write a note', 'note']].map(([k, n, i]) => `<button type="button" data-q="${k}">${svg(i)}<span>${n}</span></button>`).join('')}</div>` : '';
  const bindQuick = () => { main.querySelectorAll('[data-q]').forEach(b => b.onclick = () => ({ photo: () => openEditor({ kind: 'photo' }), report: () => openReport(), weigh: () => ctx.go('#cellar/harvest'), wine: () => ctx.go('#cellar/wine'), note: () => openEditor() })[b.dataset.q]()); setupPicker(main); };
  if (!W) {
    main.innerHTML = demoBanner() + setupBanner() + head + quick + `<section class="card" id="install" hidden style="margin-bottom:18px"></section><div class="card">${esc(S.weatherErr || 'Loading weather…')}</div>` + blockStatusCard(null) + '<section class="card" id="droneCard" hidden style="margin-top:18px"></section><section class="card" id="photos" style="margin-top:18px"></section>' + measureNowCard();
    bindQuick(); bindSheetButtons(main); photosCard(); installCard(); droneCard();
    return;
  }
  const G = guidance(W, S.blocks, W.todayStr);
  const alertDays = new Set(G.alerts.filter(a => a.level === 'high' || a.level === 'watch').flatMap(a => a.days));
  const fc = W.daily.filter(d => d.date >= W.todayStr);
  const c = W.current || {};
  main.innerHTML = demoBanner() + setupBanner() + head + quick + `<section class="card" id="install" hidden style="margin-bottom:18px"></section><div class="grid2"><div class="stack">
    <section class="card"><div class="now"><div class="temp">${Math.round(c.temperature_2m ?? fc[0]?.tmax)}°F</div>
      <div><div style="font-weight:650">${esc(WMO[c.weather_code] || '')}</div><div class="muted small">Humidity ${esc(c.relative_humidity_2m ?? '–')}% · Wind ${Math.round(c.wind_speed_10m ?? 0)} mph · Updated ${W.fetchedAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div></div></div>
      <div class="forecast" aria-label="10-day forecast">${fc.map(d => `<div class="day${alertDays.has(d.date) ? ' alert' : ''}">
        <b>${d.date === W.todayStr ? 'Today' : dow(d.date)}</b><span class="muted small">${parseDay(d.date).getMonth() + 1}/${parseDay(d.date).getDate()}</span>
        <div class="hi">${Math.round(d.tmax)}°</div><div class="muted">${Math.round(d.tmin)}°</div>
        <div class="small" title="${esc(WMO[d.code] || '')}">${esc((WMO[d.code] || '').replace('Thunderstorms', 'Storms'))}</div>
        <div class="rain small">${d.precip >= 0.01 ? d.precip.toFixed(2) + '″' : '&nbsp;'}</div>
        <div class="bar" title="Chance of rain ${d.pop ?? 0}%"><i style="width:${d.pop ?? 0}%"></i></div></div>`).join('')}</div>
    </section>
    <section class="card" id="risks"></section>
    <section class="card"><h2 style="margin-bottom:12px">What it means for the vines</h2><div class="alerts">${G.alerts.map(a => `
      <div class="alert-item ${a.level}"><h3>${esc(a.title)}${a.level === 'high' ? '<span class="tag high">Act now</span>' : a.level === 'watch' ? '<span class="tag watch">Watch</span>' : ''}</h3>
      <div class="small" style="margin-top:4px">${esc(a.detail)}</div>${a.days.length ? `<div class="muted small" style="margin-top:4px">${a.days.map(x => dow(x) + ' ' + (parseDay(x).getMonth() + 1) + '/' + parseDay(x).getDate()).join(', ')}</div>` : ''}</div>`).join('')}</div>
      <p class="muted small" style="margin-bottom:0">Guidance is based on the forecast, each block's growth stage and vine age. Set an observed stage on a block when it differs from the calendar.</p></section>
    </div><div class="stack">
    <section class="card"><h3 style="margin-bottom:10px">Season so far</h3><div class="stats">
      <div class="stat"><div class="v">${Math.round(W.seasonGdd).toLocaleString()}</div><div class="muted small">Growing degree days (°F), ${W.inSeason ? 'since Apr 1' : W.gsYear + ' season'}</div></div>
      <div class="stat"><div class="v">${W.waterYearRain.toFixed(1)}″</div><div class="muted small">Rain since ${fmtDate(W.waterYearStart)}</div></div>
      <div class="stat"><div class="v">${esc(STAGE_NAME[G.calendarStage])}</div><div class="muted small">Typical stage for this date</div></div>
    </div></section>
    ${blockStatusCard(G)}
    <section class="card" id="cellarNow" hidden></section>
    <section class="card" id="droneCard" hidden></section>
    <section class="card" id="photos"></section>
    ${measureNowCard(3)}
    <section class="card" id="recent"><h3>Recent log entries</h3><div class="reclist" id="recentList"><p class="muted small">Loading…</p></div></section>
  </div></div>`;
  bindQuick();
  simulateMod().then(m => { const el = $('#risks'); if (el) return m.renderRiskCard(ctx, el); }).catch(() => { const el = $('#risks'); if (el) el.outerHTML = mildewCard(W, G); });
  cellarCard();
  bindSheetButtons(main); photosCard(); installCard();
  droneCard();
  store.records({ limit: 5 }).then(r => { const el = $('#recentList'); if (el) { el.innerHTML = r.length ? r.map(recRow).join('') : '<p class="muted small">Nothing logged yet. Notes, voice memos, photos and spreadsheets all go in the log.</p>'; bindRecRows(el, r); } });
}
// Powdery mildew risk (Gubler-Thomas index): today's number, what it means,
// the spray interval it suggests, the last week and the week ahead, and a
// shortcut to the Scout map filtered to powdery mildew.
function mildewCard(W, G) {
  if (!W.hourly) return '';
  const r = mildewRisk(W.hourly, W.todayStr), L = MILDEW_LEVELS[r.level];
  const past = r.series.filter(x => !x.forecast).slice(-7), next = r.series.filter(x => x.forecast).slice(0, 7);
  const dayCell = x => { const lv = mildewLevel(x.index), d = parseDay(x.date);
    return `<div class="pmday${x.date === W.todayStr ? ' today' : ''}" title="${esc(`${fmtDate(x.date)}: index ${x.index}. ${x.hours} hours in a row at 70-85°F${x.hot ? ', reached 95°F' : ''}`)}">
      <div class="pmbar"><i class="${lv}" style="height:${Math.max(4, x.index)}%"></i></div><b>${x.index}</b>
      <span class="muted">${x.date === W.todayStr ? 'Today' : dow(x.date).slice(0, 2)}</span><span class="muted">${d.getMonth() + 1}/${d.getDate()}</span>${x.mildewDay ? '<span class="pmdot" aria-label="mildew day"></span>' : ''}</div>`; };
  const rising = r.peak && r.peak.index > r.index && mildewLevel(r.peak.index) !== r.level;
  const off = !G.green;
  return `<section class="card pm"><div class="row" style="align-items:flex-start;gap:14px">
      <div class="pmscore ${r.level}"><div class="v">${r.index}</div><div class="small">of 100</div></div>
      <div style="flex:1;min-width:0"><h2 style="margin:0">Powdery mildew risk: ${esc(L.name.toLowerCase())}</h2>
      <p class="small" style="margin:4px 0 0">${off ? 'The vines are dormant, so there are no leaves for mildew to grow on and nothing to spray. This number is from the weather only. It starts to matter at budbreak (around March).' : esc(L.means)}</p></div></div>
    ${off ? '' : `<div class="alert-item ${L.tag === 'info' ? 'ok' : L.tag}" style="margin-top:12px"><h3>What to do</h3><div class="small" style="margin-top:4px">${esc(L.todo)}</div>
      ${rising ? `<div class="small" style="margin-top:6px"><b>Heads up:</b> the forecast pushes the risk to ${r.peak.index} (${esc(MILDEW_LEVELS[mildewLevel(r.peak.index)].name.toLowerCase())}) by ${esc(dow(r.peak.date))} ${parseDay(r.peak.date).getMonth() + 1}/${parseDay(r.peak.date).getDate()}. Plan the next spray for then.</div>` : ''}</div>`}
    <div class="pmstrip" aria-label="Mildew risk by day, last week and next week">${past.map(dayCell).join('')}<div class="pmsep" aria-hidden="true"></div>${next.map(dayCell).join('')}</div>
    <div class="legend small"><span><i style="background:var(--vine)"></i>0-30 low</span><span><i style="background:var(--amber)"></i>40-50 moderate</span><span><i style="background:var(--red)"></i>60-100 high</span><span><i class="pmdot" style="position:static"></i>6+ hours at 70-85°F</span></div>
    <div class="row" style="margin-top:12px;gap:8px;flex-wrap:wrap"><a class="btn${off ? '' : ' primary'}" id="pmScout" href="#scout">Check rows on the Scout map</a></div>
    <details class="small" style="margin-top:10px"><summary>How this is worked out</summary><p style="margin:6px 0 0">This is the UC Davis (Gubler-Thomas) powdery mildew risk index, built from hourly temperatures at your vineyard. A day counts toward mildew when it has at least 6 hours in a row between 70 and 85°F. Three of those days in a row start an outbreak (60). After that, each mildew day adds 20, each other day takes away 10, and a day that reaches 95°F takes away another 10. Bars to the right of the gap use the forecast. The count starts two weeks back, which is enough for it to reach any value. Spray intervals are UC IPM guidelines: always follow the product label.</p></details>
  </section>`;
}

function blockStatusCard(G) {
  const list = G ? G.blocks : S.blocks;
  if (!list.length) return `<section class="card"><h3>Blocks</h3><p class="muted small">No blocks yet. Add them on the <a href="#blocks">Blocks</a> page.</p></section>`;
  return `<section class="card"><h3 style="margin-bottom:10px">Blocks</h3><div class="blockcards">${list.map((b, i) => `
    <a class="bc" href="#blocks" style="color:inherit;text-decoration:none"><span class="swatch" style="background:${esc(blockColor(b, i))}"></span>
    <div style="flex:1"><div style="font-weight:650">${esc(b.name)}</div><div class="muted small">${esc([profBlock(b).nickname, b.variety !== b.name && b.variety, b.area_acres ? Number(b.area_acres).toFixed(2) + ' ac' : ''].filter(Boolean).join(' · '))}</div></div>
    <div class="small" style="text-align:right">${esc(G ? b.age : (b.status === 'fallow' ? 'Fallow' : ageLabel(leafYear(b.planted_year))))}<div class="muted">${esc(G ? (b.stage ? b.stageName + (b.stage_override ? ' (observed)' : '') : '') : '')}</div></div></a>`).join('')}</div></section>`;
}

// ---------- LOG
const recRow = r => `<button class="rec" data-id="${esc(r.id)}"><span class="ico">${svg(KIND[r.kind]?.icon)}</span><span style="flex:1">
  <div class="t">${esc(r.title)}</div><div class="m">${esc([fmtDate(r.record_date), KIND[r.kind]?.label || r.kind, blockName(r.block_id), r.file_name].filter(Boolean).join(' · '))}</div>
  ${r.body ? `<div class="snip">${esc(r.body)}</div>` : ''}${r.tags?.length ? `<div style="margin-top:4px">${r.tags.filter(t => !hiddenTag(t)).map(t => `<span class="tag">${esc(t)}</span>`).join(' ')}</div>` : ''}</span></button>`;
function bindRecRows(el, rows) { el.querySelectorAll('.rec').forEach(b => b.onclick = () => openRecord(rows.find(r => r.id === b.dataset.id))); }

function renderLog() {
  const f = S.filters;
  main.innerHTML = demoBanner() + `<div class="row" style="margin-bottom:14px"><h2>Log</h2><span class="spacer"></span>${canEdit() ? '<button class="btn primary" id="add">Add to log</button>' : ''}</div>
  <div class="card"><form class="filters" id="ff">
    <input type="search" id="fq" placeholder="Search notes, files, tags, spreadsheet contents…" value="${esc(f.q || '')}" aria-label="Search">
    <select id="fk" aria-label="Type"><option value="">All types</option>${KINDS.map(k => `<option value="${k[0]}"${f.kind === k[0] ? ' selected' : ''}>${esc(k[1])}</option>`).join('')}</select>
    <select id="fb" aria-label="Block"><option value="">All blocks</option>${S.blocks.map(b => `<option value="${esc(b.id)}"${f.block === b.id ? ' selected' : ''}>${esc(b.name)}</option>`).join('')}</select>
    <input type="date" id="ffrom" value="${esc(f.from || '')}" aria-label="From date">
    <input type="date" id="fto" value="${esc(f.to || '')}" aria-label="To date">
  </form><div id="tagline" class="small muted" style="margin-top:8px"></div></div>
  <div class="reclist" id="list"><p class="muted">Loading…</p></div>`;
  $('#add')?.addEventListener('click', () => openEditor());
  let t;
  const run = async () => {
    S.filters = { q: $('#fq').value.trim(), kind: $('#fk').value, block: $('#fb').value, from: $('#ffrom').value, to: $('#fto').value, tag: S.filters.tag };
    $('#tagline').innerHTML = S.filters.tag ? `Tag: <span class="tag">${esc(S.filters.tag)}</span> <button class="btn small" id="clrtag" type="button">Clear tag</button>` : '';
    $('#clrtag')?.addEventListener('click', () => { S.filters.tag = ''; run(); });
    try {
      const rows = await store.records(S.filters);
      const el = $('#list'); if (!el) return;
      el.innerHTML = rows.length ? rows.map(recRow).join('') : `<div class="empty">${Object.values(S.filters).some(Boolean) ? 'No entries match.' : 'Nothing logged yet. Tap “Add to log” to save a note, voice memo, photo, video or spreadsheet.'}</div>`;
      bindRecRows(el, rows);
      el.querySelectorAll('.tag').forEach(tg => tg.onclick = e => { e.stopPropagation(); S.filters.tag = tg.textContent; run(); });
    } catch (e) { $('#list').innerHTML = `<div class="empty">Search failed: ${esc(e.message)}</div>`; }
  };
  $('#ff').oninput = () => { clearTimeout(t); t = setTimeout(run, 250); };
  $('#ff').onsubmit = e => { e.preventDefault(); run(); };
  run();
}

async function openRecord(r) {
  const ms = await store.recordMeasurements(r.id);
  let media = '';
  if (r.file_path) {
    const url = await store.fileUrl(r.file_path);
    const ft = r.file_type || '';
    const glb = /\.glb$/i.test(r.file_name || '') || ft === 'model/gltf-binary';
    const splat = /\.(spz|ply|splat|ksplat|sog)$/i.test(r.file_name || ''); if (glb) loadModelViewer();
    media = glb ? `<model-viewer src="${esc(url)}" camera-controls touch-action="pan-y" auto-rotate shadow-intensity="0" exposure="1" alt="${esc(r.title)}" style="width:100%;height:min(60vh,460px);background:#dfe6d8;border-radius:12px"></model-viewer><p class="muted small" style="margin:6px 0 0">Drag to turn it, pinch or scroll to zoom.</p>`
      : splat ? `<iframe src="splat.html?v=2027010101" title="3D scan" data-splat style="width:100%;height:min(60vh,460px);border:0;border-radius:12px;background:#dfe6d8"></iframe>`
      : ft.startsWith('image') ? `<img src="${esc(url)}" alt="">` : ft.startsWith('audio') ? `<audio controls src="${esc(url)}"></audio>`
      : ft.startsWith('video') ? `<video controls playsinline src="${esc(url)}"></video>` : '';
    media = `<div class="media" style="margin-top:12px">${media}<div class="row" style="margin-top:8px"><a class="btn small" href="${esc(url)}" target="_blank" rel="noopener">Open ${esc(r.file_name)}</a><span class="muted small">${fmtSize(r.file_size || 0)}</span></div><div id="pv"></div></div>`;
  }
  dlg.innerHTML = `<div class="dh"><span class="ico" style="color:var(--vine)">${svg(KIND[r.kind]?.icon)}</span><h3 style="flex:1">${esc(r.title)}</h3><button class="btn small" id="x" aria-label="Close">Close</button></div>
  <div class="db"><div class="muted small">${esc([fmtDate(r.record_date), KIND[r.kind]?.label, blockName(r.block_id), r.created_by && r.created_by !== 'demo' ? 'by ' + r.created_by : ''].filter(Boolean).join(' · '))}</div>
  ${r.tags?.length ? `<div style="margin-top:6px">${r.tags.filter(t => !hiddenTag(t)).map(t => `<span class="tag">${esc(t)}</span>`).join(' ')}</div>` : ''}
  ${r.body ? `<p class="pre">${esc(r.body)}</p>` : ''}
  ${ms.length ? `<table style="margin-top:10px"><thead><tr><th>Measurement</th><th class="n">Value</th><th>Unit</th><th class="n">Readings</th></tr></thead><tbody>${ms.map(m => `<tr><td>${esc(m.metric)}</td><td class="n">${esc(fmtNum(m.value))}${m.sd != null ? ` <span class="muted small">± ${esc(fmtNum(m.sd))}</span>` : ''}</td><td>${esc(m.unit)}</td><td class="n muted small">${m.n > 1 ? esc(m.n) : ''}</td></tr>`).join('')}</tbody></table>` : ''}
  ${r.lat != null || ex(r).track?.length ? '<div id="rmap" class="spotmap" style="margin-top:12px"></div>' : ''}
  ${media}</div>
  <div class="df">${canEdit() ? `<button class="btn danger" id="del">Delete</button><span class="spacer"></span>${vineOf(r) ? `<button class="btn" id="tovine">See vine ${vineOf(r).n}</button>` : ''}${r.tags?.includes('drone') && !r.tags.includes('scouting') && r.kind !== 'document' ? '<button class="btn" id="flag">Flag a problem here</button>' : ''}<button class="btn primary" id="ed">Edit</button>` : ''}</div>`;
  dlg.showModal();
  $('#x', dlg).onclick = () => dlg.close();
  $('#tovine', dlg)?.addEventListener('click', () => { const q = vineOf(r); dlg.close(); ctx.go(`#simulate/vine/${q.block}/${q.n}`); });
  const fr = $('[data-splat]', dlg); if (fr) { const url = await store.fileUrl(r.file_path), hear = e => { if (e.source !== fr.contentWindow || e.data?.ready !== 'splat') return; removeEventListener('message', hear); fr.contentWindow.postMessage({ scan: url, name: r.file_name }, location.origin); }; addEventListener('message', hear); fr.src = fr.src; }
  if ($('#rmap', dlg) && window.L) {
    const L = window.L, rm = L.map($('#rmap', dlg)); addBase(L, rm, S.settings, toast);
    S.blocks.forEach((b, i) => b.polygon?.length && L.polygon(b.polygon, { color: blockColor(b, i), weight: 2, fillOpacity: .06, interactive: false }).addTo(rm));
    const pts = ex(r).track?.length ? ex(r).track : [[r.lat, r.lon]];
    if (pts.length > 1) L.polyline(pts, { color: '#2d6a9f', weight: 3 }).addTo(rm);
    if (r.lat != null) L.circleMarker([r.lat, r.lon], { radius: 8, color: '#fff', weight: 2, fillColor: '#c2621b', fillOpacity: 1 }).addTo(rm);
    pts.length > 1 ? rm.fitBounds(pts, { padding: [20, 20], maxZoom: 20 }) : rm.setView(pts[0], 19);
    setTimeout(() => rm.invalidateSize(), 50);
  }
  $('#flag', dlg)?.addEventListener('click', () => openReport({ lat: r.lat, lon: r.lon, block_id: r.block_id, date: r.record_date, from: `From “${r.title}”, ${fmtDate(r.record_date)}`, note: `Seen in drone ${r.kind === 'video' ? 'video' : 'photo'} ${r.file_name || r.title}` }));
  const sheet = r.kind === 'measure' && PROTOCOLS.find(p => p.name === r.title);
  $('#ed', dlg)?.addEventListener('click', () => sheet ? openSheet(sheet, r.block_id, { ...r, measurements: ms }) : openEditor({ ...r, measurements: ms }));
  $('#del', dlg)?.addEventListener('click', () => confirmDialog(`Delete “${r.title}”${r.file_name ? ' and its file' : ''}? This can't be undone.`, 'Delete', async () => { await store.deleteRecord(r); toast('Deleted'); route(); }));
  if (r.kind === 'spreadsheet' && r.file_path) previewSheet(await store.fileUrl(r.file_path), $('#pv', dlg));
  else if (r.extracted_text && !r.file_type?.match(/^(image|audio|video)/)) $('#pv', dlg) && ($('#pv', dlg).innerHTML = `<div class="preview pre small" style="padding:10px">${esc(r.extracted_text.slice(0, 20000))}</div>`);
}
let mvLoading;
const loadModelViewer = () => mvLoading ||= import('https://cdn.jsdelivr.net/npm/@google/model-viewer@4.4.0/dist/model-viewer.min.js').catch(() => { mvLoading = null; });
async function previewSheet(url, el) {
  if (!el || !url) return;
  try {
    const X = await loadSheetJS(); const buf = await (await fetch(url)).arrayBuffer();
    const wb = X.read(buf); const ws = wb.Sheets[wb.SheetNames[0]];
    const rows = X.utils.sheet_to_json(ws, { header: 1, blankrows: false }).slice(0, 300);
    el.innerHTML = `<div class="preview"><table>${rows.map((r, i) => `<tr>${r.map(c => i ? `<td${typeof c === 'number' ? ' class="n"' : ''}>${esc(c)}</td>` : `<th>${esc(c)}</th>`).join('')}</tr>`).join('')}</table></div>
      <div class="muted small">${esc(wb.SheetNames.length > 1 ? `Showing sheet “${wb.SheetNames[0]}” of ${wb.SheetNames.length}` : '')}</div>`;
  } catch { el.innerHTML = '<p class="muted small">Preview not available for this file.</p>'; }
}
async function extractText(file) {
  if (/\.(csv|tsv|txt|md|json)$/i.test(file.name) || file.type.startsWith('text')) return (await file.text()).slice(0, 200000);
  if (/\.(xlsx?|ods)$/i.test(file.name)) {
    const X = await loadSheetJS(); const wb = X.read(await file.arrayBuffer());
    return wb.SheetNames.map(n => n + '\n' + X.utils.sheet_to_csv(wb.Sheets[n])).join('\n\n').slice(0, 200000);
  }
  return null;
}

function openEditor(r = {}) {
  const isNew = !r.id;
  r = { kind: 'note', record_date: todayStr(), tags: [], measurements: [], ...r };
  const mrow = (m = {}) => `<div class="mrow"><input list="metrics" placeholder="Measurement" value="${esc(m.metric || '')}" class="mm" aria-label="Measurement">
    <input type="number" step="any" placeholder="Value" value="${esc(m.value ?? '')}" class="mv" aria-label="Value"><input placeholder="Unit" value="${esc(m.unit || '')}" class="mu unit" aria-label="Unit">
    <button type="button" class="btn small mx" aria-label="Remove row">✕</button></div>`;
  dlg.innerHTML = `<form id="ef" method="dialog"><div class="dh"><h3 style="flex:1">${isNew ? 'Add to log' : 'Edit entry'}</h3><button type="button" class="btn small" id="x">Cancel</button></div><div class="db">
    <label for="efile">File (optional): voice memo, video, photo, spreadsheet, PDF</label>
    <input type="file" id="efile" accept="audio/*,video/*,image/*,.csv,.tsv,.xls,.xlsx,.ods,.pdf,.doc,.docx,.txt,.md">
    ${r.file_name ? `<div class="muted small">Current file: ${esc(r.file_name)} (choosing a new one replaces it)</div>` : ''}
    <div class="f2"><div><label for="ek">Type</label><select id="ek">${KINDS.map(k => `<option value="${k[0]}"${r.kind === k[0] ? ' selected' : ''}>${esc(k[1])}</option>`).join('')}</select></div>
    <div><label for="ed">Date</label><input type="date" id="ed" value="${esc(r.record_date)}" required></div></div>
    <label for="eb">Block</label><select id="eb"><option value="">Whole vineyard / none</option>${S.blocks.map(b => `<option value="${esc(b.id)}"${r.block_id === b.id ? ' selected' : ''}>${esc(b.name)}</option>`).join('')}</select>
    <label for="et">Title</label><input id="et" required value="${esc(r.title || '')}" placeholder="e.g. Walked Sangiovese after the storm">
    <label for="eby">Notes</label><textarea id="eby" placeholder="What you saw, did, or decided">${esc(r.body || '')}</textarea>
    <label for="etg">Tags (comma separated)</label><input id="etg" value="${esc((r.tags || []).join(', '))}" placeholder="e.g. irrigation, mildew, crew">
    <label>Measurements (charted on the Data page)</label><div id="mrows">${(r.measurements.length ? r.measurements : []).map(mrow).join('')}</div>
    <button type="button" class="btn small" id="addm" style="margin-top:8px">Add measurement</button>
    <datalist id="metrics">${METRICS.map(m => `<option value="${esc(m[0])}">`).join('')}</datalist>
    <p id="emsg" class="muted small"></p></div>
    <div class="df"><button class="btn primary" id="save">Save</button></div></form>`;
  dlg.showModal();
  $('#x', dlg).onclick = () => dlg.close();
  const bindRows = () => dlg.querySelectorAll('.mrow').forEach(row => {
    row.querySelector('.mx').onclick = () => row.remove();
    row.querySelector('.mm').onchange = e => { const m = METRICS.find(x => x[0] === e.target.value); if (m && !row.querySelector('.mu').value) row.querySelector('.mu').value = m[1]; };
  });
  bindRows();
  $('#addm', dlg).onclick = () => { $('#mrows', dlg).insertAdjacentHTML('beforeend', mrow()); bindRows(); };
  $('#efile', dlg).onchange = e => {
    const f = e.target.files[0]; if (!f) return;
    $('#ek', dlg).value = kindFromFile(f);
    if (!$('#et', dlg).value) $('#et', dlg).value = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
    if (f.size > 50e6 && store.mode === 'cloud') $('#emsg', dlg).textContent = 'This file is over 50 MB, the limit on Supabase\'s free plan. Trim or compress it first.';
  };
  $('#ef', dlg).onsubmit = async e => {
    e.preventDefault();
    const file = $('#efile', dlg).files[0];
    const rec = {
      ...(r.id ? { id: r.id } : {}), kind: $('#ek', dlg).value, record_date: $('#ed', dlg).value, block_id: $('#eb', dlg).value || null,
      title: $('#et', dlg).value.trim(), body: $('#eby', dlg).value.trim() || null,
      tags: $('#etg', dlg).value.split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
      measurements: [...dlg.querySelectorAll('.mrow')].map(row => ({ metric: row.querySelector('.mm').value.trim(), value: parseFloat(row.querySelector('.mv').value), unit: row.querySelector('.mu').value.trim() || null })).filter(m => m.metric && Number.isFinite(m.value)),
    };
    if (r.file_path && !file) Object.assign(rec, { file_path: r.file_path, file_name: r.file_name, file_type: r.file_type, file_size: r.file_size, extracted_text: r.extracted_text });
    $('#save', dlg).disabled = true;
    try {
      if (file) { $('#emsg', dlg).textContent = 'Reading file…'; rec.extracted_text = await extractText(file).catch(() => null); }
      await store.saveRecord(rec, file, m => $('#emsg', dlg).textContent = m);
      dlg.close(); toast('Saved'); route();
    } catch (err) { $('#emsg', dlg).textContent = 'Could not save: ' + err.message; $('#save', dlg).disabled = false; }
  };
}

function confirmDialog(msg, action, fn) {
  dlg.innerHTML = `<div class="db" style="padding-top:18px"><p>${esc(msg)}</p></div><div class="df"><button class="btn" id="cn">Cancel</button><button class="btn primary" id="ok">${esc(action)}</button></div>`;
  dlg.showModal(); $('#cn', dlg).onclick = () => dlg.close();
  $('#ok', dlg).onclick = async () => { try { await fn(); } finally { dlg.close(); } };
}

// ---------- MEASURE (measurement sheets from coursework, see js/protocols.js)
const fmtNum = v => v == null || v === '' ? '' : Number(v).toLocaleString(undefined, { maximumFractionDigits: 3 });
const blockStageNow = b => b.stage_override || calendarStage();
const sheetBtn = (p, bid) => `<button type="button" class="btn small sheetbtn" data-p="${esc(p.id)}" data-b="${esc(bid || '')}">${esc(p.name)}</button>`;
function bindSheetButtons(el) { el.querySelectorAll('.sheetbtn').forEach(b => b.onclick = () => canEdit() ? openSheet(PROTOCOL[b.dataset.p], b.dataset.b || null) : toast('Only editors can add measurements')); }

async function photosCard() {
  const el = $('#photos'); if (!el) return;
  const list = await photoChecklist(ctx), todo = list.filter(p => !p.done), top = todo.slice(0, 3);
  if (!$('#photos')) return;
  el.innerHTML = `<div class="row" style="margin-bottom:8px"><h3 style="flex:1">Photos to take</h3><span class="muted small">${list.length ? `${list.length - todo.length} of ${list.length} done` : ''}</span></div>
    ${top.length ? checklistHtml(ctx, top) : '<p class="muted small" style="margin:0">All caught up for this time of year.</p>'}
    <div class="row" style="margin-top:10px">${todo.length > 3 ? `<a class="btn small" href="#photos/take">See all ${todo.length}</a>` : ''}<a class="btn small" href="#photos/all">All photos</a></div>`;
  bindChecklist(ctx, el, top);
}
// Wines that need something, from the readings and actions logged for each
async function cellarCard() {
  const el = $('#cellarNow'); if (!el) return;
  try {
    const lots = Object.values(await store.docs('lot-')).filter(l => l && !/bottled|sold|finished|merged/i.test(l.stage || l.status || '')); if (!lots.length) return;
    const [m, recs, ms] = await Promise.all([cellarMod(), store.records({ tag: 'cellar', limit: 500 }), store.measurements()]);
    const byRec = {}; ms.forEach(x => (byRec[x.record_id] ||= []).push(x));
    const rows = lots.map(l => { const mine = recs.filter(r => r.tags?.includes('lot-' + l.id) || (l.tags || []).some(t => r.tags?.includes(t))); return { l, a: m.lotAlerts(l, m.lotReadings(mine, byRec), mine).find(x => x.tag === 'high' || x.tag === 'watch') }; });
    if (!$('#cellarNow')) return;
    el.innerHTML = `<h3 style="margin-bottom:10px">In the cellar</h3><div class="blockcards">${rows.map(({ l, a }) => `<a class="bc" href="#cellar/wine/${esc(l.id)}" style="color:inherit;text-decoration:none"><span class="swatch" style="border-radius:50%;background:${l.color === 'white' ? '#c9a227' : '#9b2335'}"></span><div style="flex:1"><div style="font-weight:650">${esc(l.name)}</div><div class="muted small">${esc(a ? a.title : 'Nothing needed right now')}</div></div>${a ? `<span class="tag ${a.tag}">${a.tag === 'high' ? 'Act now' : 'Watch'}</span>` : ''}</a>`).join('')}</div>`;
    el.hidden = false;
  } catch (e) { console.warn('cellar card', e); }
}

function measureNowCard(limit = 5) {
  const rows = S.blocks.map(b => ({ b, list: suggestFor(b, blockStageNow(b), leafYear(b.planted_year)) })).filter(x => x.list.length);
  if (!rows.length) return '';
  return `<section class="card"><h3 style="margin-bottom:4px">Measure now</h3><p class="muted small" style="margin-top:0">Sheets that fit each block's growth stage and vine age. <a href="#measure">All sheets</a></p>
    ${rows.map(({ b, list }) => `<div style="margin-top:10px"><div style="font-weight:650">${esc(b.name)} <span class="muted small">${esc(b.status === 'active' || !b.status ? STAGE_NAME[blockStageNow(b)] + ' · ' + ageLabel(leafYear(b.planted_year)) : 'Fallow')}</span></div>
    <div class="chips">${list.slice(0, limit).map(p => sheetBtn(p, b.id)).join('')}${list.length > limit ? `<a class="btn small" href="#measure">+${list.length - limit} more</a>` : ''}</div></div>`).join('')}</section>`;
}

function renderMeasure() {
  main.innerHTML = demoBanner() + `<div class="row" style="margin-bottom:6px"><h2>Measure</h2></div>
  <p class="muted" style="margin-top:0">Field and lab measurements from viticulture coursework. Pick a sheet, choose the block, type the numbers. Everything charts on the Data page by block and year.</p>
  <div class="grid2"><div class="stack">${CATEGORIES.map(([c, label]) => `<section class="card"><h3 style="margin-bottom:8px">${esc(label)}</h3><div class="sheets">${PROTOCOLS.filter(p => p.cat === c).map(p => `
    <button type="button" class="sheet sheetbtn" data-p="${esc(p.id)}"><b>${esc(p.name)}</b><span class="muted small">${esc(p.every || '')}${p.minLeaf ? ` · from leaf ${p.minLeaf}` : ''}${p.maxLeaf ? ` · while young` : ''}</span><span class="muted small">${esc(p.fields.slice(0, 5).map(x => x.metric).join(', '))}${p.fields.length > 5 ? '…' : ''}</span></button>`).join('')}</div></section>`).join('')}</div>
  <div class="stack">${measureNowCard(99) || ''}<section class="card"><h3>Latest readings</h3><div id="latest" class="scroll"><p class="muted small">Loading…</p></div></section></div></div>`;
  bindSheetButtons(main);
  store.measurements().then(ms => {
    const el = $('#latest'); if (!el) return;
    if (!ms.length) { el.innerHTML = '<p class="muted small">Nothing measured yet. The latest value of each measurement for each block will show here.</p>'; return; }
    const blocks = [...new Set(ms.map(m => m.block_id || ''))];
    const latest = {}; ms.forEach(m => { const k = m.metric + '|' + (m.block_id || ''); if (!latest[k] || latest[k].measured_on <= m.measured_on) latest[k] = m; });
    const metrics = [...new Set(ms.map(m => m.metric))].sort();
    el.innerHTML = `<table><thead><tr><th>Measurement</th>${blocks.map(b => `<th class="n">${esc(blockName(b) || 'Whole vineyard')}</th>`).join('')}</tr></thead><tbody>${metrics.map(mt => `<tr><td>${esc(mt)}</td>${blocks.map(b => { const m = latest[mt + '|' + b];
      return `<td class="n">${m ? `${esc(fmtNum(m.value))} ${esc(m.unit || '')}<div class="muted small">${esc(fmtDate(m.measured_on))}</div>` : '–'}</td>`; }).join('')}</tr>`).join('')}</tbody></table>`;
  });
}

function openSheet(p, blockId, r = null) {
  const prev = {}; (r?.measurements || []).forEach(m => prev[m.metric] = m.note?.startsWith('readings: ') ? m.note.slice(10) : String(m.value));
  const bid = r?.block_id ?? blockId ?? '';
  dlg.innerHTML = `<form id="sf" method="dialog"><div class="dh"><h3 style="flex:1">${esc(p.name)}</h3><button type="button" class="btn small" id="x">Cancel</button></div><div class="db">
    <p class="muted small" style="margin-top:0">${esc(p.method)}${p.every ? ` <b>When:</b> ${esc(p.every)}.` : ''}</p>
    <div class="f2"><div><label for="sb">Block</label><select id="sb"><option value="">Whole vineyard</option>${S.blocks.map(b => `<option value="${esc(b.id)}"${bid === b.id ? ' selected' : ''}>${esc(b.name)}</option>`).join('')}</select></div>
    <div><label for="sd">Date</label><input type="date" id="sd" value="${esc(r?.record_date || todayStr())}" required></div></div>
    <p class="muted small">Fill in only what you measured. Several readings? Type them all with spaces between (e.g. <code>21.5 22 22.4</code>) and the average is saved.</p>
    <div class="sheetfields">${p.fields.map((x, i) => `<div class="sfield"><label for="v${i}">${esc(x.metric)}${x.unit ? ` <span class="muted">(${esc(x.unit)})</span>` : ''}</label>
      <input id="v${i}" data-i="${i}" inputmode="decimal" autocomplete="off" value="${esc(prev[x.metric] || '')}" placeholder="${x.multi ? 'one or more readings' : ''}">
      ${x.hint ? `<div class="muted small">${esc(x.hint)}</div>` : ''}<div class="muted small stat-out" id="o${i}"></div></div>`).join('')}</div>
    <div id="derived" class="muted small"></div>
    ${p.spot ? `<label>Where (for the disease and pest map)</label><p class="muted small" style="margin:0 0 6px">Tap the map where you scouted, or use your phone's location. Leave it empty to count the whole block.</p>
      <div id="spotmap" class="spotmap"></div><div class="row" style="margin-top:6px"><button type="button" class="btn small" id="gps">Use my location</button><button type="button" class="btn small" id="clrspot">Clear spot</button><span class="muted small" id="spottxt"></span></div>` : ''}
    <label for="sn">Notes (sample spots, method, lab name, depth)</label><textarea id="sn">${esc(r?.body || '')}</textarea>
    <p id="smsg" class="muted small"></p></div>
    <div class="df"><button class="btn primary" id="ssave">Save</button></div></form>`;
  dlg.showModal();
  $('#x', dlg).onclick = () => dlg.close();
  const collect = () => {
    const out = [], vals = {};
    p.fields.forEach((x, i) => {
      const raw = $('#v' + i, dlg).value.trim(), st = parseReadings(raw);
      $('#o' + i, dlg).textContent = st && st.n > 1 ? `Average ${fmtNum(st.value)} ± ${fmtNum(st.sd)} from ${st.n} readings` : '';
      if (!st) return;
      vals[x.metric] = st.value;
      out.push({ metric: x.metric, value: st.value, unit: x.unit || null, n: st.n, sd: st.sd, category: p.cat, note: st.n > 1 ? 'readings: ' + raw : null });
    });
    const block = S.blocks.find(b => b.id === $('#sb', dlg).value);
    const der = (p.derive?.(vals, block) || []).map(d => ({ ...d, n: null, sd: null, category: p.cat, note: 'calculated' }));
    $('#derived', dlg).innerHTML = der.length ? '<b>Calculated:</b> ' + der.map(d => `${esc(d.metric)} ${esc(fmtNum(d.value))} ${esc(d.unit)}`).join(' · ')
      : (p.id === 'crop_estimate' && block && !vinesPerAcre(block) ? 'Add row and vine spacing to this block (Blocks page) to get tons per acre.' : '');
    return [...out, ...der];
  };
  $('#sf', dlg).oninput = collect; collect();
  let spot = r?.lat != null ? [r.lat, r.lon] : null;
  if (p.spot && window.L) {
    const L = window.L, b0 = S.blocks.find(b => b.id === bid);
    const center = b0?.polygon?.length ? polyCenter(b0.polygon) : S.settings?.lat != null ? [S.settings.lat, S.settings.lon] : [38.5, -122.8];
    const sm = L.map($('#spotmap', dlg)).setView(spot || center, 18);
    addBase(L, sm, S.settings, toast);
    S.blocks.forEach((b, i) => b.polygon?.length && L.polygon(b.polygon, { color: blockColor(b, i), weight: 2, fillOpacity: .1, interactive: false }).addTo(sm));
    let mk = null;
    const setSpot = ll => {
      spot = ll; mk?.remove(); mk = ll ? L.circleMarker(ll, { radius: 9, color: '#fff', weight: 2, fillColor: '#c2621b', fillOpacity: 1 }).addTo(sm) : null;
      $('#spottxt', dlg).textContent = ll ? 'Spot set' : 'No spot: counts for the whole block';
      if (ll) { const inB = S.blocks.find(b => b.polygon?.length > 2 && inPoly(ll, b.polygon)); if (inB) $('#sb', dlg).value = inB.id; }
    };
    setSpot(spot);
    sm.on('click', e => setSpot([+e.latlng.lat.toFixed(7), +e.latlng.lng.toFixed(7)]));
    $('#clrspot', dlg).onclick = () => setSpot(null);
    $('#gps', dlg).onclick = () => navigator.geolocation ? navigator.geolocation.getCurrentPosition(
      pos => { const ll = [+pos.coords.latitude.toFixed(7), +pos.coords.longitude.toFixed(7)]; setSpot(ll); sm.setView(ll, 19); },
      () => toast('Could not get your location. Tap the map instead.'), { enableHighAccuracy: true, timeout: 15000 }) : toast('This browser has no location. Tap the map instead.');
    setTimeout(() => sm.invalidateSize(), 50);
  }
  $('#sf', dlg).onsubmit = async e => {
    e.preventDefault();
    const measurements = collect();
    if (!measurements.length) { $('#smsg', dlg).textContent = 'Type at least one number.'; return; }
    const rec = { ...(r?.id ? { id: r.id } : {}), kind: 'measure', title: p.name, record_date: $('#sd', dlg).value, block_id: $('#sb', dlg).value || null,
      body: $('#sn', dlg).value.trim() || null, tags: r?.tags?.length ? r.tags : [p.cat], measurements, ...(p.spot ? { lat: spot?.[0] ?? null, lon: spot?.[1] ?? null } : {}) };
    $('#ssave', dlg).disabled = true;
    try { const sv = await store.saveRecord(rec, null); dlg.close(); toast(sv?._noSpot ? 'Saved, but the map spot needs the database update first' : 'Saved ' + measurements.length + ' measurement' + (measurements.length > 1 ? 's' : ''), sv?._noSpot ? 5000 : 2600); route(); }
    catch (err) { $('#smsg', dlg).textContent = 'Could not save: ' + err.message; $('#ssave', dlg).disabled = false; }
  };
}

const polyCenter = pts => [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
function inPoly([y, x], pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [yi, xi] = pts[i], [yj, xj] = pts[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// ---------- BLOCKS
function polyAcres(pts) {
  if (!pts || pts.length < 3) return 0;
  const R = 6378137, rad = Math.PI / 180; let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const [la1, lo1] = pts[i], [la2, lo2] = pts[(i + 1) % pts.length];
    s += (lo2 - lo1) * rad * (2 + Math.sin(la1 * rad) + Math.sin(la2 * rad));
  }
  return Math.abs(s * R * R / 2) / 4046.856;
}
let map, layers = [], drawing = null;
function renderBlocks() {
  main.innerHTML = demoBanner() + `<div class="row" style="margin-bottom:14px"><h2>Blocks</h2><span class="spacer"></span>
    ${canEdit() ? '<button class="btn" id="sett">Vineyard settings</button><button class="btn primary" id="newb">Draw a new block</button>' : ''}</div>
    <div class="grid2"><div><div id="dh"></div><div id="map"></div><p class="muted small">Switch to sharper imagery with the layers button at the top right of the map (add keys in Vineyard settings). Acreage is measured from each block's outline; redraw an outline to correct it.</p></div>
    <div class="blockcards" id="bl"></div></div>`;
  const L = window.L;
  const center = S.settings?.lat != null ? [S.settings.lat, S.settings.lon] : [38.5, -122.8];
  map = L.map('map', { zoomControl: true }).setView(center, S.settings?.lat != null ? 18 : 9);
  addBase(L, map, S.settings, toast);
  layers = [];
  const all = [];
  S.blocks.forEach((b, i) => {
    if (!b.polygon?.length) return;
    const p = L.polygon(b.polygon, { color: blockColor(b, i), weight: 3, fillOpacity: b.status === 'fallow' ? .08 : .25, dashArray: b.status === 'fallow' ? '6 6' : null }).addTo(map);
    p.bindTooltip(b.name, { permanent: true, direction: 'center', className: '' }); p.on('click', () => !drawing && openBlock(b));
    layers.push(p); all.push(...b.polygon);
  });
  if (all.length) map.fitBounds(all, { padding: [30, 30], maxZoom: 20 });
  const bmap = map;
  store.records({ tag: 'drone', kind: 'photo', limit: 60 }).then(recs => { if (map === bmap) addOverviews(window.L, bmap, recs, null, 6); }).catch(() => {});
  $('#bl').innerHTML = S.blocks.length ? S.blocks.map((b, i) => `<button class="rec" data-id="${esc(b.id)}"><span class="swatch" style="background:${esc(blockColor(b, i))};margin-top:5px"></span><span style="flex:1">
    <div class="t">${esc(b.name)}</div><div class="m">${esc([profBlock(b).nickname, b.variety, profBlock(b).plant_source, b.area_acres ? Number(b.area_acres).toFixed(2) + ' acres' : 'no outline', b.status === 'fallow' ? 'Fallow' : ageLabel(leafYear(b.planted_year)), b.stage_override ? 'Observed: ' + STAGE_NAME[b.stage_override] : ''].filter(Boolean).join(' · '))}</div>
    ${b.notes ? `<div class="snip">${esc(b.notes)}</div>` : ''}</span></button>`).join('') : '<div class="card muted">No blocks yet. Use “Draw a new block” and click the corners of a block on the map.</div>';
  $('#bl').querySelectorAll('.rec').forEach(el => el.onclick = () => openBlock(S.blocks.find(b => b.id === el.dataset.id)));
  $('#newb')?.addEventListener('click', () => startDraw({}));
  $('#sett')?.addEventListener('click', openSettings);
}

// ---------- SCOUT MAP: photo reports from the field build a disease and pest pressure heatmap
const SIGHTINGS = [
  ['Powdery mildew', 'disease'], ['Botrytis bunch rot', 'disease'], ['Sour rot', 'disease'], ['Downy mildew', 'disease'], ['Phomopsis', 'disease'],
  ['Leafroll or red blotch symptoms', 'disease'], ["Pierce's disease", 'disease'], ['Trunk disease or dieback', 'disease'],
  ['Leafhoppers', 'pest'], ['Spider mites', 'pest'], ['Mealybugs', 'pest'], ['Moths or larvae', 'pest'], ['Sharpshooters', 'pest'],
  ['Birds or wildlife damage', 'pest'], ['Weeds or unwanted grasses', 'weed'], ['Missing or dead vines', 'damage'], ['Gophers or other rodents', 'pest'], ['Grow tube, trellis or irrigation damage', 'damage'], ['Pruning or vine work due', 'other'], ['Frost, hail or sunburn damage', 'damage'], ['Water stress (wilting)', 'damage'], ['Nutrient symptoms (yellowing)', 'damage'], ['Other', 'other'],
];
const SEVERITY = [['Light', 15, 'A few leaves or clusters'], ['Moderate', 45, 'Easy to find on many vines'], ['Heavy', 85, 'On most vines here']];
const REPORT = 'Field report: ';
const homeView = () => { const all = S.blocks.flatMap(b => b.polygon || []); return all.length ? { bounds: all } : { center: S.settings?.lat != null ? [S.settings.lat, S.settings.lon] : [38.5, -122.8] }; };

async function loadHeat() {
  if (window.L?.heatLayer) return;
  await new Promise((ok, bad) => { const s = document.createElement('script'); s.src = 'https://unpkg.com/leaflet.heat@0.2.0/dist/leaflet-heat.js'; s.onload = ok; s.onerror = bad; document.head.append(s); });
}

function renderScout() {
  main.innerHTML = demoBanner() + `<div class="row" style="margin-bottom:6px"><h2>Scout map</h2><span class="spacer"></span>${canEdit() ? '<button class="btn" id="fimp">Import findings</button><button class="btn primary" id="rep">Report what I see</button>' : ''}</div>
  <p class="muted" style="margin-top:0">Walking the rows and see mildew, rot, mites or damage? Tap <b>Report what I see</b>, take a photo, and it lands on this map where you're standing. Over time the heat shows where pressure keeps showing up.</p>
  <div class="grid2"><div><div id="smap" class="smap"></div></div><div class="stack">
    <section class="card"><div class="f2"><div><label for="hm" style="margin-top:0">What</label><select id="hm"><option value="">Everything</option></select></div>
      <div><label for="hp" style="margin-top:0">When</label><select id="hp"><option value="30">Last 30 days</option><option value="season">This year</option><option value="365" selected>Last 12 months</option><option value="all">All years</option></select></div></div>
      <div class="legend small"><span><i style="background:#3d6b35"></i>Light</span><span><i style="background:#c2621b"></i>Moderate</span><span><i style="background:#9b2335"></i>Heavy</span></div>
      <p class="muted small" id="hmsg" style="margin-bottom:0">Loading…</p></section>
    <section class="card"><h3>Latest reports</h3><div class="reclist" id="slist"><p class="muted small">Loading…</p></div></section>
  </div></div>`;
  $('#rep')?.addEventListener('click', () => openReport());
  $('#fimp')?.addEventListener('click', openFindingsImport);
  const L = window.L; if (!L) { $('#smap').innerHTML = '<p class="muted" style="padding:16px">The map could not load. Check your connection.</p>'; return; }
  const m = L.map('smap'); addBase(L, m, S.settings, toast);
  const hv = homeView(); hv.bounds ? m.fitBounds(hv.bounds, { padding: [30, 30], maxZoom: 19 }) : m.setView(hv.center, 17);
  S.blocks.forEach((b, i) => b.polygon?.length && L.polygon(b.polygon, { color: blockColor(b, i), weight: 2, fill: false, interactive: false }).addTo(m));
  setupHeat(m);
}

async function setupHeat(m) {
  const [ms, spots, recs] = await Promise.all([store.measurements(), store.spots(), store.records({ kind: 'photo', tag: 'scouting', limit: 500 }).catch(() => [])]);
  const isPest = x => x.metric.startsWith(REPORT) || (PEST_METRICS.includes(x.metric) && !/^Powdery mildew risk/.test(x.metric));
  const pest = ms.filter(isPest);
  const label = x => x.startsWith(REPORT) ? x.slice(REPORT.length) : x;
  const sel = $('#hm'); if (!sel) return;
  sel.innerHTML += [...new Set(pest.map(x => label(x.metric)))].sort().map(x => `<option>${esc(x)}</option>`).join('');
  if (S.scoutWhat) { if (![...sel.options].some(o => o.value === S.scoutWhat)) sel.add(new Option(S.scoutWhat)); sel.value = S.scoutWhat; S.scoutWhat = null; }
  const where = Object.fromEntries(spots.map(x => [x.id, [x.lat, x.lon]]));
  const recById = Object.fromEntries(recs.map(r => [r.id, r]));
  const sl = $('#slist');
  if (sl) { const top = recs.slice(0, 6); sl.innerHTML = top.length ? top.map(recRow).join('') : '<p class="muted small">No photo reports yet.</p>'; bindRecRows(sl, top); }
  let heat = null, dots = null;
  // Each report warms about 20 ft around it at any zoom, so one block with many small notes doesn't turn solid red
  const spread = () => { const px = 6 / (156543 * Math.cos(m.getCenter().lat * Math.PI / 180) / 2 ** m.getZoom()), radius = Math.round(Math.min(60, Math.max(12, px))); return { radius, blur: Math.round(radius * .8) }; };
  m.on('zoomend', () => heat?.setOptions(spread()));
  const draw = async () => {
    heat?.remove(); dots?.remove(); heat = dots = null;
    const period = $('#hp').value, today = todayStr();
    const from = period === 'all' ? '0000' : period === 'season' ? today.slice(0, 4) + '-01-01' : new Date(Date.now() - Number(period) * 864e5).toISOString().slice(0, 10);
    const rows = pest.filter(x => (!sel.value || label(x.metric) === sel.value) && x.measured_on >= from);
    const pts = {};
    rows.forEach(x => {
      const b = S.blocks.find(y => y.id === x.block_id);
      const ll = where[x.record_id] || (b?.polygon?.length ? polyCenter(b.polygon) : null); if (!ll) return;
      const p = (pts[x.record_id] ||= { id: x.record_id, ll, w: 0, items: [], date: x.measured_on, spot: !!where[x.record_id] });
      p.w = Math.max(p.w, pressure(x)); if (Number(x.value) > 0) p.items.push(`${label(x.metric)}: ${fmtNum(x.value)} ${x.unit || ''}`);
    });
    const list = Object.values(pts);
    $('#hmsg').textContent = list.length ? `${list.length} ${list.length === 1 ? 'report' : 'reports'} on the map. Tap a dot to see it.${list.some(p => !p.spot) ? ' Dashed dots had no location, so they sit in the middle of their block.' : ''}`
      : 'Nothing reported for this choice yet. Tap “Report what I see” in the field, or fill in a scouting sheet on the Measure page.';
    if (!list.length) return;
    const L = window.L;
    try { await loadHeat(); heat = L.heatLayer(list.map(p => [...p.ll, Math.max(.08, p.w)]), { ...spread(), maxZoom: 18, max: 1, minOpacity: .3, gradient: { .15: '#3d6b35', .45: '#c9a227', .7: '#c2621b', .95: '#9b2335' } }).addTo(m); } catch {}
    dots = L.layerGroup(list.map(p => {
      const d = L.circleMarker(p.ll, { radius: 7, color: '#fff', weight: 2, fillColor: p.w >= .6 ? '#9b2335' : p.w >= .3 ? '#c2621b' : '#3d6b35', fillOpacity: .95, dashArray: p.spot ? null : '2 3' });
      const r = recById[p.id];
      const el = document.createElement('div');
      el.innerHTML = `<b>${esc(fmtDate(p.date))}</b><br>${p.items.length ? p.items.map(esc).join('<br>') : 'Nothing found'}${r ? '<br><button class="btn small" style="margin-top:6px">Open photo</button>' : ''}`;
      el.querySelector('button')?.addEventListener('click', () => openRecord(r));
      return d.bindPopup(el);
    })).addTo(m);
  };
  ['#hm', '#hp'].forEach(x => $(x).onchange = draw);
  draw();
}

// Findings file (for example from Claude's review of drone photos) -> Scout map points.
// CSV columns: date, lat, lon, block, problem, severity (light/moderate/heavy), species (for weeds), note, photo. A JSON list with the same keys works too.
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = (rows.shift() || []).map(h => h.trim().toLowerCase());
  return rows.filter(r => r.some(c => c.trim())).map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}
function findingFrom(o) {
  const lat = parseFloat(o.lat ?? o.latitude), lon = parseFloat(o.lon ?? o.lng ?? o.longitude);
  const raw = String(o.problem ?? o.what ?? '').trim(), low = raw.toLowerCase();
  const hay = low === 'other' ? low + ' ' + String(o.note || '').toLowerCase() : low;   // "Other" rows: guess the type from the note
  const byWord = (re, pick) => re.test(hay) && SIGHTINGS.find(pick);
  const match = (low !== 'other' && SIGHTINGS.find(([n]) => n.toLowerCase() === low))
    || byWord(/gopher|rodent|vole|squirrel|mound/, x => x[0].startsWith('Gophers')) || byWord(/grow ?tube|carton|trellis|stake|drip|irrigation/, x => x[0].startsWith('Grow tube'))
    || byWord(/prun|unpruned|canes|suckering/, x => x[0].startsWith('Pruning'))
    || SIGHTINGS.find(([n]) => n.toLowerCase() === low) || (/weed|grass|thistle|bindweed|nutsedge|mare'?s ?tail|ryegrass/.test(low) && SIGHTINGS.find(x => x[1] === 'weed'))
    || (/missing|dead vine|gap/.test(low) && SIGHTINGS.find(x => x[0].startsWith('Missing'))) || SIGHTINGS.find(([n]) => low && (n.toLowerCase().includes(low) || low.includes(n.toLowerCase().split(' ')[0])));
  const sv = String(o.severity ?? '').toLowerCase();
  const sev = SEVERITY.find(([n]) => n.toLowerCase() === sv) || (Number.isFinite(parseFloat(sv)) ? SEVERITY.reduce((a, b) => Math.abs(b[1] - parseFloat(sv)) < Math.abs(a[1] - parseFloat(sv)) ? b : a) : SEVERITY[0]);
  const ll = Number.isFinite(lat) && Number.isFinite(lon) ? [lat, lon] : null;
  const block = S.blocks.find(b => b.name.toLowerCase() === String(o.block || '').trim().toLowerCase()) || (ll && S.blocks.find(b => b.polygon?.length > 2 && inPoly(ll, b.polygon))) || null;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(o.date || '') ? o.date : todayStr();
  const what = match ? match[0] : 'Other';
  return { ll, block, date, what, kind: match ? match[1] : 'other', sev, note: [match && match[0].toLowerCase() === low ? '' : raw, o.species ? 'Species: ' + o.species : '', o.note, o.photo ? 'Photo: ' + o.photo : ''].filter(Boolean).join('\n'), ok: !!(ll || block) && !!raw };
}
async function readFindings(f) {
  const text = await f.text();
  const raw = /^\s*[[{]/.test(text) ? [].concat(JSON.parse(text).findings || JSON.parse(text)) : parseCsv(text);
  return raw.map(findingFrom);
}
const saveFinding = (x, more = []) => store.saveRecord({ kind: 'photo', record_date: x.date, block_id: x.block?.id || null, title: `Scouting: ${x.what} (${x.sev[0].toLowerCase()})`,
  body: x.note || null, tags: ['scouting', x.kind, 'imported', ...more], lat: x.ll?.[0] ?? null, lon: x.ll?.[1] ?? null,
  measurements: [{ metric: REPORT + x.what, value: x.sev[1], unit: '% (estimated)', category: 'pests', note: x.sev[0] }] }, null);
function openFindingsImport() {
  let list = [];
  dlg.innerHTML = `<form id="ff2" method="dialog"><div class="dh"><h3 style="flex:1">Import findings</h3><button type="button" class="btn small" id="x">Cancel</button></div><div class="db">
    <p class="muted small" style="margin-top:0">Pick a findings file (CSV or JSON), such as the one Claude makes after reviewing your drone photos. Each finding becomes a point on the Scout map.
    Columns: date, lat, lon, block, problem, severity, species, note, photo.</p>
    <input type="file" id="ffile" accept=".csv,.json,text/csv,application/json">
    <div id="flist" class="reclist" style="margin-top:10px"></div><p id="fmsg" class="muted small"></p></div>
    <div class="df"><button class="btn primary" id="fsave" disabled>Add to map</button></div></form>`;
  dlg.showModal();
  $('#x', dlg).onclick = () => dlg.close();
  $('#ffile', dlg).onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      list = await readFindings(f);
    } catch (err) { $('#fmsg', dlg).textContent = 'Could not read that file: ' + err.message; return; }
    const good = list.filter(x => x.ok);
    $('#flist', dlg).innerHTML = list.map(x => `<div class="card" style="padding:8px 12px;margin:0${x.ok ? '' : ';opacity:.55'}"><b>${esc(x.what)}</b> <span class="muted small">(${esc(x.sev[0].toLowerCase())})</span>
      <div class="muted small">${esc([fmtDate(x.date), x.block?.name, x.ll ? 'map spot' : 'block only', x.ok ? '' : 'skipped: needs a problem and a spot or block'].filter(Boolean).join(' · '))}</div>${x.note ? `<div class="small">${esc(x.note)}</div>` : ''}</div>`).join('');
    $('#fmsg', dlg).textContent = `${good.length} of ${list.length} finding${list.length === 1 ? '' : 's'} ready.`;
    $('#fsave', dlg).disabled = !good.length;
  };
  $('#ff2', dlg).onsubmit = async e => {
    e.preventDefault(); $('#fsave', dlg).disabled = true;
    let n = 0;
    try {
      for (const x of list.filter(x => x.ok)) {
        $('#fmsg', dlg).textContent = `Saving ${++n}…`;
        await saveFinding(x);
      }
      dlg.close(); toast(`Added ${n} finding${n === 1 ? '' : 's'} to the map`); route();
    } catch (err) { $('#fmsg', dlg).textContent = `Saved ${n - 1}; then: ${err.message}`; $('#fsave', dlg).disabled = false; }
  };
}

// preset (from a drone photo): { lat, lon, block_id, note, date } puts the report at the photo's spot instead of where you're standing
function openReport(preset = null) {
  let spot = null;
  const pick = preset?.what || $('#hm')?.value; if (preset?.scout) preset = null; // Scout map filter, e.g. Powdery mildew from the Today page
  dlg.innerHTML = `<form id="rf" method="dialog"><div class="dh"><h3 style="flex:1">Report what I see</h3><button type="button" class="btn small" id="x">Cancel</button></div><div class="db">
    ${preset ? `<p class="muted small" style="margin-top:0">${esc(preset.from || 'From a drone photo')}. The photo is already saved; this adds the problem to the Scout map.</p><input type="file" id="rph" hidden>`
      : '<label for="rph" style="margin-top:0">1. Take a photo</label><input type="file" id="rph" accept="image/*" capture="environment">'}
    <label for="rw">2. What is it?</label><select id="rw" required><option value="">Choose…</option>${SIGHTINGS.map(([n]) => `<option${n === pick ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>
    <label>3. How bad?</label><div class="sev">${SEVERITY.map(([n, v, d], i) => `<label class="sevopt"><input type="radio" name="sev" value="${v}"${i === 0 ? ' checked' : ''}><b>${esc(n)}</b><span class="muted small">${esc(d)}</span></label>`).join('')}</div>
    <label>4. Where</label><div class="muted small" id="spottxt">Finding your location…</div><div id="spotmap" class="spotmap" style="margin-top:6px"></div>
    <p class="muted small" style="margin:4px 0 0">Tap the map to move the spot if it's off.</p>
    <label for="rb">Block</label><select id="rb"><option value="">Not in a block</option>${S.blocks.map(b => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('')}</select>
    <label for="rn">Notes (optional)</label><textarea id="rn" rows="2" placeholder="e.g. row 12, on the west side of the clusters">${esc(preset?.note || '')}</textarea>
    <p id="rmsg" class="muted small"></p></div>
    <div class="df"><button class="btn primary" id="rsave">Save report</button></div></form>`;
  dlg.showModal();
  $('#x', dlg).onclick = () => dlg.close();
  const L = window.L;
  let sm = null, mk = null;
  const setSpot = (ll, how) => {
    spot = ll; mk?.remove(); if (!sm || !ll) return;
    mk = L.circleMarker(ll, { radius: 9, color: '#fff', weight: 2, fillColor: '#c2621b', fillOpacity: 1 }).addTo(sm);
    $('#spottxt', dlg).textContent = how;
    const inB = S.blocks.find(b => b.polygon?.length > 2 && inPoly(ll, b.polygon)); $('#rb', dlg).value = inB ? inB.id : '';
  };
  if (L) {
    sm = L.map($('#spotmap', dlg)); addBase(L, sm, S.settings, toast);
    const hv = homeView(); hv.bounds ? sm.fitBounds(hv.bounds, { padding: [10, 10], maxZoom: 19 }) : sm.setView(hv.center, 17);
    S.blocks.forEach((b, i) => b.polygon?.length && L.polygon(b.polygon, { color: blockColor(b, i), weight: 2, fillOpacity: .08, interactive: false }).addTo(sm));
    sm.on('click', e => setSpot([+e.latlng.lat.toFixed(7), +e.latlng.lng.toFixed(7)], 'Spot set on the map.'));
    setTimeout(() => sm.invalidateSize(), 50);
  }
  if (preset?.lat != null) { setSpot([preset.lat, preset.lon], 'Using where the drone photo was taken. Tap the map to move it onto the problem.'); sm?.setView([preset.lat, preset.lon], 19); if (preset.block_id) $('#rb', dlg).value = preset.block_id; }
  else if (preset) { $('#spottxt', dlg).textContent = 'This photo has no map spot. Tap the map where the problem is.'; if (preset.block_id) $('#rb', dlg).value = preset.block_id; }
  else if (navigator.geolocation) navigator.geolocation.getCurrentPosition(pos => {
    const ll = [+pos.coords.latitude.toFixed(7), +pos.coords.longitude.toFixed(7)];
    setSpot(ll, `Using your location (within about ${Math.round(pos.coords.accuracy * 3.28)} ft).`); sm?.setView(ll, 19);
  }, () => $('#spottxt', dlg).textContent = 'Could not get your location. Tap the map where you are.', { enableHighAccuracy: true, timeout: 20000 });
  else $('#spottxt', dlg).textContent = 'Tap the map where you are.';
  $('#rf', dlg).onsubmit = async e => {
    e.preventDefault();
    const what = $('#rw', dlg).value; if (!what) { $('#rmsg', dlg).textContent = 'Choose what you saw.'; return; }
    const sev = Number(dlg.querySelector('input[name=sev]:checked').value), sevName = SEVERITY.find(x => x[1] === sev)[0];
    const file = $('#rph', dlg).files[0];
    const kind = SIGHTINGS.find(x => x[0] === what)[1];
    const rec = { kind: 'photo', record_date: preset?.date || todayStr(), block_id: $('#rb', dlg).value || null, title: `Scouting: ${what} (${sevName.toLowerCase()})`,
      body: $('#rn', dlg).value.trim() || null, tags: ['scouting', kind, ...(preset ? ['drone'] : [])], lat: spot?.[0] ?? null, lon: spot?.[1] ?? null,
      measurements: [{ metric: REPORT + what, value: sev, unit: '% (estimated)', category: 'pests', note: sevName }] };
    $('#rsave', dlg).disabled = true;
    try {
      const sv = await store.saveRecord(rec, file || null, x => $('#rmsg', dlg).textContent = x);
      dlg.close(); toast(sv?._noSpot ? 'Saved, but the map spot needs the database update first' : 'Report saved', sv?._noSpot ? 5000 : 2600); route();
    } catch (err) { $('#rmsg', dlg).textContent = 'Could not save: ' + err.message; $('#rsave', dlg).disabled = false; }
  };
}

// Today: the latest drone flight at a glance (photo, what it found), so a flight shows up without going looking
async function droneCard() {
  const el = $('#droneCard'); if (!el) return;
  const recs = await store.records({ tag: 'drone', limit: 300 }).catch(() => []);
  if (!recs.length || !$('#droneCard')) return;
  const day = recs[0].record_date, flight = recs.filter(r => r.record_date === day);
  const photos = flight.filter(r => r.kind === 'photo' && r.file_type?.startsWith('image') && !r.tags?.includes('scouting'));
  const found = await store.records({ tag: 'scouting', from: day, to: day, limit: 200 }).catch(() => []);
  let pick = photos[0];
  for (const r of photos.slice(0, 8)) if (isOverview(await droneMeta(r))) { pick = r; break; }
  const url = pick?.file_path ? await store.fileUrl(pick.file_path).catch(() => '') : '';
  const kinds = [...new Set(found.map(r => r.title.replace(/^Scouting: /, '').replace(/ \(.*\)$/, '')))];
  el.innerHTML = `<div class="row" style="margin-bottom:8px"><h3 style="flex:1;margin:0">Latest drone flight</h3><span class="muted small">${esc(fmtDate(day))}</span></div>
    ${url ? `<button class="dthumb" id="dthumb" aria-label="Open this photo"><img src="${esc(url)}" alt="Drone photo from ${esc(fmtDate(day))}"></button>` : ''}
    <p class="small" style="margin:8px 0 0">${photos.length} photo${photos.length === 1 ? '' : 's'}${flight.length > photos.length ? ` and ${flight.length - photos.length} other item${flight.length - photos.length === 1 ? '' : 's'}` : ''}${[...new Set(flight.map(r => blockName(r.block_id)).filter(Boolean))].map(n => ' · ' + esc(n)).join('')}.</p>
    ${found.length ? `<p class="small" style="margin:4px 0 0"><b>${found.length} problem${found.length === 1 ? '' : 's'} flagged:</b> ${esc(kinds.join(', ').toLowerCase())}.</p>` : '<p class="muted small" style="margin:4px 0 0">No problems flagged from this flight yet. Open a photo and tap Flag a problem here.</p>'}
    <div class="row" style="margin-top:10px"><a class="btn small" href="#drone">Drone map</a>${found.length ? '<a class="btn small" href="#scout">See them on the Scout map</a>' : ''}</div>`;
  el.hidden = false;
  $('#dthumb', el)?.addEventListener('click', () => openRecord(pick));
}

// ---------- DRONE: photos and video from the DJI drone, pinned where they were taken (see js/drone.js)
const DRONE_TAG = 'drone';
const ex = r => r.extra || {};   // drone details and flight path live in records.extra
// Camera details for a drone photo: saved with the entry, or read from the photo itself (cached per entry)
const metaCache = new Map();
async function droneMeta(r) {
  const shot = S.profile?.shots?.find(s => (r.file_name || '').includes(s.file)); if (shot) return shot;   // details a shared copy lost, worked out from the picture
  const saved = ex(r).drone?.pitch != null ? ex(r).drone : null, redo = saved && saved.pitch <= -80 && !saved.by;   // older entries of straight-down photos hold an unreliable heading: read it again
  if (saved && !redo) return saved;
  if (!r.file_path || !r.file_type?.startsWith('image')) return saved;
  if (!metaCache.has(r.id)) metaCache.set(r.id, store.fileUrl(r.file_path).then(photoMetaFromUrl).then(m => m?.pitch != null ? m : saved).catch(() => saved));
  return metaCache.get(r.id);
}
// Lays the newest straight-down drone photos onto a map, under everything else; returns the layer group
function addOverviews(L, m, recs, onClick, max = 12) {
  const g = L.featureGroup().addTo(m);
  recs.filter(r => r.file_path && r.lat != null && r.file_type?.startsWith('image')).slice(0, 40).forEach(async r => {
    const meta = await droneMeta(r);
    if (!isOverview(meta) || g._shown >= max || !m.hasLayer(g)) return;
    g._shown = (g._shown || 0) + 1;
    try { const lyr = await overviewLayer(L, await store.fileUrl(r.file_path), r.lat, r.lon, meta); if (!m.hasLayer(g)) return; if (onClick) lyr.on('click', () => onClick(r)); lyr.addTo(g); lyr.bringToBack(); }
    catch { /* could not draw this photo; its pin still shows */ }
  });
  return g;
}
async function renderDrone() {
  main.innerHTML = demoBanner() + `<div class="row" style="margin-bottom:6px"><h2>Drone</h2><span class="spacer"></span>${canEdit() ? '<button class="btn primary" id="dimp">Add drone photos or video</button>' : ''}</div>
  <p class="muted" style="margin-top:0">After a flight, download the photos from DJI Fly (or copy them off the SD card) and tap <b>Add drone photos or video</b>. Each photo is pinned where it was taken and filed under the block it shows.</p>
  <div class="grid2"><div><div id="dmap" class="smap"></div></div><div class="stack">
    <section class="card"><label for="dfl" style="margin-top:0">Flight</label><select id="dfl"><option value="">All flights</option></select>
      <label class="small" style="display:flex;gap:8px;align-items:center;font-weight:600"><input type="checkbox" id="dov" checked style="width:auto;min-height:0;margin:0">Lay straight-down photos on the map</label>
      <p class="muted small" id="dmsg" style="margin-bottom:0">Loading…</p></section>
    <section class="card"><h3>Photos and video</h3><div class="reclist" id="dlist"><p class="muted small">Loading…</p></div></section>
    <section class="card small muted"><h3 style="color:var(--ink)">Flight settings that work well</h3>
      <ul style="margin:0;padding-left:18px"><li>Photos in <b>JPEG</b>, 12 MP (RAW files are too big to store).</li>
      <li>Flyovers: just above the vines (about 10–20 ft over the canopy), camera tilted 30–45° down toward the row. Keep obstacle avoidance on.</li>
      <li>Whole-block overview: 150–200 ft up, camera straight down (90°). These photos are laid onto the map so you can see the actual rows, give or take about 10 ft.</li>
      <li>Open a photo and tap its file name to zoom in on the full-size picture.</li>
      <li>Mildew, mites and rot hide under the canopy: use the drone to spot where to look, then check on foot with <b>Scout</b>.</li>
      <li>Video: turn on <b>Video Subtitles</b> in DJI Fly camera settings, then add the .SRT file with the video to save its flight path.</li>
      <li>No map spot? Pick the files through <b>Choose File</b> (Files app) rather than the photo library, which can remove the location.</li></ul></section>
  </div></div>`;
  $('#dimp')?.addEventListener('click', openDroneImport);
  // One-time database update for drone details (flight paths, camera angles). Shown until it's done.
  if (canEdit() && !(await store.hasColumn('extra'))) {
    const sql = 'alter table public.records add column if not exists extra jsonb;';
    main.querySelector('p.muted').insertAdjacentHTML('afterend', `<div class="banner"><b>One-time setup:</b> so the app can save flight paths and camera angles, open Supabase, go to <b>SQL Editor</b>, paste this line and press <b>Run</b>. Photos still save without it.
      <div class="row" style="margin-top:8px"><code style="flex:1;word-break:break-all">${esc(sql)}</code><button class="btn small" id="cpsql">Copy</button>
      <a class="btn small" href="https://supabase.com/dashboard/project/remzestcxxyxrwiummtz/sql/new" target="_blank" rel="noopener">Open SQL Editor</a></div></div>`);
    $('#cpsql').onclick = () => navigator.clipboard?.writeText(sql).then(() => toast('Copied'), () => toast('Select the line and copy it'));
  }
  const recs = await store.records({ tag: DRONE_TAG, limit: 2000 }).catch(() => []);
  if (!$('#dlist')) return;
  const days = [...new Set(recs.map(r => r.record_date))];
  $('#dfl').innerHTML += days.map(d => `<option value="${esc(d)}">${esc(fmtDate(d))} (${recs.filter(r => r.record_date === d).length})</option>`).join('');
  const L = window.L, m = L && L.map('dmap');
  let group = null, overGroup = null;
  if (m) {
    addBase(L, m, S.settings, toast);
    const hv = homeView(); hv.bounds ? m.fitBounds(hv.bounds, { padding: [30, 30], maxZoom: 19 }) : m.setView(hv.center, 17);
    S.blocks.forEach((b, i) => b.polygon?.length && L.polygon(b.polygon, { color: blockColor(b, i), weight: 2, fill: false, interactive: false }).addTo(m));
  } else $('#dmap').innerHTML = '<p class="muted" style="padding:16px">The map could not load. Check your connection.</p>';
  const draw = () => {
    const day = $('#dfl').value, rows = day ? recs.filter(r => r.record_date === day) : recs;
    const placed = rows.filter(r => r.lat != null || ex(r).track?.length);
    $('#dmsg').textContent = !recs.length ? 'No drone photos yet.' : `${rows.length} item${rows.length === 1 ? '' : 's'}, ${placed.length} on the map.`;
    const el = $('#dlist'), top = rows.slice(0, 60);
    el.innerHTML = top.length ? top.map(recRow).join('') + (rows.length > 60 ? `<p class="muted small">Showing 60 of ${rows.length}. Pick a flight above, or tap a pin.</p>` : '') : '<p class="muted small">Nothing here yet.</p>';
    bindRecRows(el, top);
    if (!m) return;
    group?.remove(); group = L.featureGroup().addTo(m);
    overGroup?.remove(); overGroup = $('#dov').checked ? addOverviews(L, m, rows, openRecord) : null;   // straight-down photos under the pins
    placed.forEach(r => {
      if (ex(r).track?.length > 1) L.polyline(ex(r).track, { color: '#2d6a9f', weight: 3, opacity: .8 }).on('click', () => openRecord(r)).addTo(group);
      if (r.lat != null) L.circleMarker([r.lat, r.lon], { radius: 7, color: '#fff', weight: 2, fillColor: r.kind === 'video' ? '#2d6a9f' : '#c9a227', fillOpacity: 1 })
        .bindTooltip(esc(r.title)).on('click', () => openRecord(r)).addTo(group);
    });
    if (day && placed.length) m.fitBounds(group.getBounds(), { padding: [30, 30], maxZoom: 20 });
  };
  $('#dfl').onchange = draw; $('#dov').onchange = draw;
  draw();
}

function openDroneImport() {
  let items = [], findings = [];
  const cloud = store.mode === 'cloud';
  dlg.innerHTML = `<form id="df" method="dialog"><div class="dh"><h3 style="flex:1">Add drone photos or video</h3><button type="button" class="btn small" id="x">Cancel</button></div><div class="db">
    <label for="dfiles" style="margin-top:0">Pick the photos, videos (and .SRT files) from one or more flights. You can add Claude's findings file and a 3D model (.glb) in the same pick.</label>
    <input type="file" id="dfiles" multiple accept="image/*,video/*,.srt,.SRT,.dng,.DNG,.csv,.json,.glb">
    <div id="dfind" class="small" style="margin-top:8px"></div>
    <fieldset id="dps" style="border:0;padding:0;margin:10px 0 0"><legend class="small" style="font-weight:600">Photo size</legend><div class="sev" style="grid-template-columns:repeat(2,minmax(0,1fr))">
      <label class="sevopt"><input type="radio" name="dps" value="full" checked><b>Full resolution</b><span class="muted small">Best for zooming in on problems. About 50 photos per GB at 50 MP.</span></label>
      <label class="sevopt"><input type="radio" name="dps" value="small"><b>Smaller</b><span class="muted small">For overviews. About 250 photos per GB.</span></label></div></fieldset>
    <div id="ditems" style="margin-top:10px;display:flex;flex-direction:column;gap:8px"></div>
    <label for="dnote">Notes for all of these (optional)</label><textarea id="dnote" rows="2" placeholder="e.g. after the storm, checking for washouts"></textarea>
    <label for="dtags">Extra tags (comma separated)</label><input id="dtags" placeholder="e.g. canopy, frost">
    <p id="dmsg2" class="muted small"></p></div>
    <div class="df"><button class="btn primary" id="dsave" disabled>Save</button></div></form>`;
  dlg.showModal();
  let busy = false, pick = 0;
  $('#x', dlg).onclick = () => { if (!busy || confirm('Stop saving? Items already saved stay saved.')) { busy = false; dlg.close(); } };
  const blockOpts = id => `<option value="">Not in a block</option>${S.blocks.map(b => `<option value="${esc(b.id)}"${id === b.id ? ' selected' : ''}>${esc(b.name)}</option>`).join('')}`;
  const show = () => {
    const ok = items.filter(it => it.plan.ok);
    $('#ditems', dlg).innerHTML = items.map((it, i) => `<div class="card" style="padding:10px 12px;margin:0" data-i="${i}">
      <div class="row" style="gap:8px"><b style="flex:1;word-break:break-all">${esc(it.name)}</b><span class="muted small">${fmtSize(it.size)}</span></div>
      <div class="muted small">${esc([it.kind === 'path' ? 'Flight path' : it.kind === 'video' ? 'Video' : it.kind === 'photo' ? 'Photo' : it.kind === 'model' ? '3D model' : '', fmtDate(it.date),
        it.lat != null ? (it.track?.length > 1 ? `flight path, ${it.track.length} points` : 'map spot found') : 'no map spot in this file', fmtHeight(it.height_m), it.kind !== 'photo' ? fmtDuration(it.seconds) : '', it.srt ? 'with ' + it.srt : ''].filter(Boolean).join(' · '))}</div>
      ${it.plan.ok ? `<div class="f2"><div><label class="small" style="margin-top:6px">Block</label><select class="dib">${blockOpts(it.block_id)}</select></div>
        <div><label class="small" style="margin-top:6px">Date</label><input type="date" class="did" value="${esc(it.date || todayStr())}"></div></div>` : ''}
      <div class="small" style="margin-top:6px;color:${it.plan.ok ? 'var(--muted)' : 'var(--red)'}">${esc(it.plan.text)}</div>
      <div class="small dist" style="margin-top:4px;font-weight:600"></div></div>`).join('');
    dlg.querySelectorAll('[data-i]').forEach(card => {
      const it = items[card.dataset.i];
      card.querySelector('.dib')?.addEventListener('change', e => it.block_id = e.target.value || null);
      card.querySelector('.did')?.addEventListener('change', e => it.date = e.target.value);
    });
    const nf = findings.filter(x => x.ok && !x.saved).length;
    $('#dfind', dlg).innerHTML = findings.length ? `<b>Findings file:</b> ${nf} finding${nf === 1 ? '' : 's'} will go on the Scout map (${esc([...new Set(findings.filter(x => x.ok).map(x => x.what))].join(', '))}).` : '';
    $('#dsave', dlg).disabled = !ok.length && !nf;
    $('#dsave', dlg).textContent = ok.length || nf ? 'Save ' + [ok.length ? `${ok.length} item${ok.length === 1 ? '' : 's'}` : '', nf ? `${nf} finding${nf === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ') : 'Save';
  };
  const photoSize = () => dlg.querySelector('input[name=dps]:checked')?.value || 'full';
  dlg.querySelectorAll('input[name=dps]').forEach(r => r.onchange = () => { items.forEach(it => { if (!it.saved) it.plan = planFor(it, cloud, photoSize()); }); show(); });
  $('#dfiles', dlg).onchange = async e => {
    const input = e.target, msg = $('#dmsg2', dlg), all = [...input.files], isFind = f => /\.(csv|json)$/i.test(f.name);
    const mine = ++pick, stale = () => mine !== pick || !input.isConnected;   // picked again, or the window was closed
    items = []; findings = []; show();
    if (!all.length) { msg.textContent = 'No files picked.'; return; }
    msg.textContent = 'Reading the files…';
    const found = [], notes = [];
    for (const f of all.filter(isFind)) { try { found.push(...await readFindings(f)); } catch (err) { notes.push(`Could not read ${f.name}: ${err.message}.`); } }
    let read = [];
    try {
      read = await readFootage(all.filter(f => !isFind(f)), (i, n) => { if (!stale()) msg.textContent = `Reading file ${i} of ${n}…`; });
      read.forEach(it => { it.plan = planFor(it, cloud, photoSize()); it.block_id = blockFor(S.blocks, it)?.id || null; });
    } catch (err) { read = []; notes.push(`Could not read the files: ${err.message}. Pick them again.`); }
    if (stale()) return;
    items = read; findings = found; show();
    const bad = items.filter(it => it.error).length, ready = items.filter(it => it.plan.ok).length + findings.filter(x => x.ok).length;
    if (bad) notes.push(`${bad} file${bad === 1 ? '' : 's'} could not be opened; see the red note${bad === 1 ? '' : 's'} above.`);
    if (ready) notes.push('Ready. Tap Save to add them to your vineyard.');
    msg.textContent = notes.join(' ');
    if (bad || !items.length && !findings.length) input.value = '';   // so picking the same file again is noticed
  };
  $('#df', dlg).onsubmit = async e => {
    e.preventDefault();
    const todo = items.filter(it => it.plan.ok && !it.saved);
    const note = $('#dnote', dlg).value.trim(), extra = $('#dtags', dlg).value.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    busy = true; $('#dsave', dlg).disabled = true; $('#dfiles', dlg).disabled = true;
    let lock = null; try { lock = await navigator.wakeLock?.request('screen'); } catch {}
    let saved = 0, failed = 0, noTrack = false, noSpot = false;
    for (const it of todo) {
      if (!busy) break;
      $('#dmsg2', dlg).textContent = `Saving ${todo.indexOf(it) + 1} of ${todo.length}. Keep this window open…`;
      const st = dlg.querySelector(`[data-i="${items.indexOf(it)}"] .dist`);
      const say = t => { if (st) st.textContent = t; };
      try {
        let file = it.file, body = [note];
        if (it.plan.shrink && it.kind === 'photo') { say('Making a smaller copy…'); file = await shrinkPhoto(it.file, it.plan.full); }
        if (it.plan.shrink && it.kind === 'video') {
          try {
            const r = await shrinkVideo(it.file, p => say(`Shrinking… ${Math.round(p * 100)}%`));
            file = r.file; it.seconds ??= r.seconds;
          } catch (err) {
            say('Could not shrink here; saving a still frame instead…');
            file = await posterFrame(it.file).catch(() => null);
            body.push(`Video not stored (${err.message}). A still frame was saved instead.`);
          }
        }
        const bname = blockName(it.block_id);
        if (it.kind === 'model') file = new File([it.file], it.name, { type: 'model/gltf-binary' });
        const what = it.kind === 'video' ? 'Drone video' : it.kind === 'path' ? 'Drone flight path' : it.kind === 'model' ? '3D model' : 'Drone photo';
        body.push(`Original file: ${it.name} (${fmtSize(it.size)})${file && it.plan.shrink && file !== it.file ? ', kept on the SD card or phone; this is a smaller copy' : ''}.`);
        if (it.height_m != null) body.push(`Height above takeoff: ${Math.round(it.height_m * 3.281)} ft.`);
        if (it.pitch != null) body.push(`Camera angle: ${Math.round(Math.abs(it.pitch))}° down${it.heading != null ? `, facing ${Math.round((it.heading + 360) % 360)}°` : ''}.`);
        if (it.kind !== 'photo' && it.seconds) body.push(`Length: ${fmtDuration(it.seconds).replace(' long', '')}.`);
        const rec = { kind: it.kind === 'video' ? 'video' : it.kind === 'path' || it.kind === 'model' ? 'document' : 'photo', record_date: it.date || todayStr(), block_id: it.block_id,
          title: `${what}${bname ? ' – ' + bname : ''}`, body: body.filter(Boolean).join('\n'),
          tags: [...new Set([DRONE_TAG, 'flight-' + (it.date || todayStr()), ...(it.kind === 'model' ? ['3d'] : []), ...extra])],
          lat: it.lat != null ? +(+it.lat).toFixed(7) : null, lon: it.lon != null ? +(+it.lon).toFixed(7) : null, extra: { ...(it.track?.length ? { track: it.track } : {}),
            ...(it.height_m != null || it.pitch != null ? { drone: { height_m: it.height_m ?? null, pitch: it.pitch ?? null, heading: it.heading ?? null, ...(it.by ? { by: it.by } : {}) } } : {}) } };
        say(file ? 'Uploading…' : 'Saving…');
        const sv = await store.saveRecord(rec, file, () => say('Uploading…'));
        noTrack ||= !!sv?._noTrack; noSpot ||= !!sv?._noSpot;
        it.saved = true; saved++; say('Saved ✓');
      } catch (err) { failed++; say('Could not save: ' + err.message); }
    }
    let fsaved = 0;
    for (const x of findings.filter(x => x.ok && !x.saved)) {
      if (!busy) break;
      try { $('#dfind', dlg).textContent = `Adding findings to the Scout map… ${fsaved + 1}`; await saveFinding(x); x.saved = true; fsaved++; }
      catch (err) { failed++; $('#dfind', dlg).textContent = 'Could not add a finding: ' + err.message; }
    }
    try { await lock?.release(); } catch {}
    busy = false;
    const msg = (todo.length ? `Saved ${saved} of ${todo.length}.` : '') + (fsaved ? ` Added ${fsaved} finding${fsaved === 1 ? '' : 's'} to the Scout map.` : '') + (failed ? ` ${failed} could not be saved; see the notes above.` : '')
      + (noSpot ? ' Map spots need the database update first.' : noTrack ? ' Flight paths and camera angles need the one-time database update (see the Drone page).' : '');
    if (!failed) { dlg.close(); toast(msg, noSpot || noTrack ? 6000 : 3000); route(); }
    else { $('#dmsg2', dlg).textContent = msg; $('#dsave', dlg).disabled = false; $('#dsave', dlg).textContent = 'Try the rest again'; }
  };
}

function startDraw(block) {
  const L = window.L; dlg.open && dlg.close();
  drawing = { pts: [], line: L.polyline([], { color: '#e1b75a', weight: 3 }).addTo(map), marks: [] };
  $('#dh').innerHTML = `<div class="drawhint">Click each corner of the block on the map, then Finish. <span class="row" style="margin-top:6px"><button class="btn small" id="du">Undo point</button><button class="btn small" id="dc">Cancel</button><button class="btn small primary" id="df">Finish</button></span></div>`;
  const onClick = e => { drawing.pts.push([e.latlng.lat, e.latlng.lng]); drawing.line.setLatLngs([...drawing.pts, drawing.pts[0]]); drawing.marks.push(L.circleMarker(e.latlng, { radius: 4, color: '#e1b75a' }).addTo(map)); };
  map.on('click', onClick);
  const stop = () => { map.off('click', onClick); drawing.line.remove(); drawing.marks.forEach(m => m.remove()); const pts = drawing.pts; drawing = null; $('#dh').innerHTML = ''; return pts; };
  $('#du').onclick = () => { drawing.pts.pop(); drawing.marks.pop()?.remove(); drawing.line.setLatLngs(drawing.pts.length ? [...drawing.pts, drawing.pts[0]] : []); };
  $('#dc').onclick = () => { stop(); if (block.id) openBlock(block); };
  $('#df').onclick = () => {
    if (drawing.pts.length < 3) return toast('Click at least 3 corners first');
    const pts = stop().map(([a, b]) => [+a.toFixed(6), +b.toFixed(6)]);
    openBlock({ ...block, polygon: pts, area_acres: +polyAcres(pts).toFixed(3) });
  };
}
function openBlock(b) {
  const ed = canEdit(), dis = ed ? '' : ' disabled';
  const vines = b.area_acres && b.row_spacing_ft && b.vine_spacing_ft ? Math.round(b.area_acres * 43560 / (b.row_spacing_ft * b.vine_spacing_ft)) : null;
  const P = profBlock(b), so = P.soil || {}, cv = P.cover || {}, num = (id, label, v, ph = '') => `<div><label for="${id}">${label}</label><input id="${id}" type="number" step="any" value="${esc(v ?? '')}" placeholder="${esc(ph)}"${dis}></div>`;
  dlg.innerHTML = `<form id="bf"><div class="dh"><h3 style="flex:1">${b.id ? esc(b.name) : 'New block'}</h3><button type="button" class="btn small" id="x">Close</button></div><div class="db">
    <div class="f2"><div><label for="bn">Name</label><input id="bn" required value="${esc(b.name || '')}"${dis}></div>
    <div><label for="bv">Variety</label><input id="bv" value="${esc(b.variety || '')}"${dis}></div>
    <div><label for="bcl">Clone</label><input id="bcl" value="${esc(b.clone || '')}"${dis}></div>
    <div><label for="brs">Rootstock</label><input id="brs" value="${esc(b.rootstock || '')}"${dis}></div>
    <div><label for="bpy">Year planted</label><input id="bpy" type="number" min="1900" max="2100" value="${esc(b.planted_year || '')}"${dis}></div>
    <div><label for="bst">Status</label><select id="bst"${dis}>${[['active', 'Planted'], ['fallow', 'Fallow / replanting'], ['removed', 'Removed']].map(([v, l]) => `<option value="${v}"${(b.status || 'active') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
    <div><label for="bso">Growth stage</label><select id="bso"${dis}><option value="">Use calendar estimate</option>${STAGES.map(s => `<option value="${s[0]}"${b.stage_override === s[0] ? ' selected' : ''}>${esc(s[1])} (observed)</option>`).join('')}</select></div>
    <div><label for="bco">Map colour</label><input id="bco" type="color" value="${esc(b.color || PALETTE[S.blocks.indexOf(b) % PALETTE.length] || PALETTE[0])}"${dis}></div>
    <div><label for="brw">Row spacing (ft)</label><input id="brw" type="number" step="any" value="${esc(b.row_spacing_ft || '')}"${dis}></div>
    <div><label for="bvs">Vine spacing (ft)</label><input id="bvs" type="number" step="any" value="${esc(b.vine_spacing_ft || '')}"${dis}></div></div>
    <p><b>${b.area_acres ? Number(b.area_acres).toFixed(2) + ' acres' : 'No outline yet'}</b>${vines ? ` · about ${vines.toLocaleString()} vines at this spacing` : ''}</p>
    <details class="facts"><summary>Vines, soil and cover crop <span class="muted small">(used by the simulation)</span></summary>
      <div class="f2"><div><label for="pnk">Block nickname</label><input id="pnk" value="${esc(P.nickname || '')}"${dis}></div>
      <div><label for="psr">Where the vines came from</label><input id="psr" value="${esc(P.plant_source || '')}" placeholder="Nursery or vineyard"${dis}></div>
      ${num('phd', 'Row direction (degrees from north)', P.row_heading_deg, 'e.g. -25')}${num('prc', 'Number of rows', P.rows_counted)}
      ${num('psd', 'Soil depth for roots (ft)', so.depth_ft, 'assumed 4')}${num('paw', 'Water the soil holds (in per ft)', so.awc_in_per_ft, 'assumed 1.8')}
      ${num('pom', 'Organic matter (%)', so.om_pct, 'from a soil test')}
      <div><label for="pck">Cover crop</label><select id="pck"${dis}>${[['mix', 'Mix of grasses and legumes'], ['legume', 'Mostly legumes'], ['grass', 'Mostly grasses or grains'], ['brassica', 'Mustards or radish'], ['resident', 'Whatever grows on its own'], ['none', 'None']].map(([v, l]) => `<option value="${v}"${(cv.kind || 'mix') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
      <div><label for="pcp">Cover crop planted</label><input id="pcp" type="date" value="${esc(cv.planted || '')}"${dis}></div>
      <div><label for="pcn">What is in the mix</label><input id="pcn" value="${esc(cv.note || '')}"${dis}></div></div>
      <label class="tick"><input type="checkbox" id="pci"${cv.irrigated ? ' checked' : ''}${dis}>This cover crop gets irrigated</label></details>
    <label for="bno">Notes</label><textarea id="bno"${dis}>${esc(b.notes || '')}</textarea>
    ${b.id ? `<p><a href="#log" id="blog">See this block's log entries</a></p>` : ''}<p id="bmsg" class="muted small"></p></div>
    ${ed ? `<div class="df">${b.id ? '<button type="button" class="btn danger" id="bdel">Delete</button>' : ''}<button type="button" class="btn" id="bdraw">${b.polygon ? 'Redraw outline' : 'Draw outline'}</button><span class="spacer"></span><button class="btn primary">Save</button></div>` : ''}</form>`;
  dlg.showModal();
  $('#x', dlg).onclick = () => dlg.close();
  $('#blog', dlg)?.addEventListener('click', () => { S.filters = { block: b.id }; dlg.close(); });
  const read = () => ({ ...b, name: $('#bn', dlg).value.trim(), variety: $('#bv', dlg).value.trim() || null, clone: $('#bcl', dlg).value.trim() || null, rootstock: $('#brs', dlg).value.trim() || null,
    planted_year: parseInt($('#bpy', dlg).value) || null, status: $('#bst', dlg).value, stage_override: $('#bso', dlg).value || null, color: $('#bco', dlg).value,
    row_spacing_ft: parseFloat($('#brw', dlg).value) || null, vine_spacing_ft: parseFloat($('#bvs', dlg).value) || null, notes: $('#bno', dlg).value.trim() || null });
  $('#bdraw', dlg)?.addEventListener('click', () => { const cur = read(); dlg.close(); if (location.hash !== '#blocks') { location.hash = '#blocks'; setTimeout(() => startDraw(cur), 300); } else startDraw(cur); });
  $('#bdel', dlg)?.addEventListener('click', () => confirmDialog(`Delete block “${b.name}”? Its log entries stay, without a block.`, 'Delete', async () => { await store.deleteBlock(b.id); S.blocks = await store.blocks(); route(); }));
  $('#bf', dlg).onsubmit = async e => {
    e.preventDefault();
    const v = id => $(id, dlg).value.trim(), n = id => v(id) === '' ? null : parseFloat(v(id));
    const soil = { ...so, depth_ft: n('#psd'), awc_in_per_ft: n('#paw'), om_pct: n('#pom') }; if (['depth_ft', 'awc_in_per_ft', 'om_pct'].some(k => soil[k] !== (so[k] ?? null))) soil.assumed = false;
    const facts = { ...P, nickname: v('#pnk'), plant_source: v('#psr'), row_heading_deg: n('#phd'), rows_counted: n('#prc'), soil, cover: { ...cv, kind: v('#pck'), planted: v('#pcp') || null, note: v('#pcn'), irrigated: $('#pci', dlg).checked, ...(v('#pck') !== (cv.kind || 'mix') || v('#pcn') !== (cv.note || '') ? { assumed_mix: false } : {}) } };
    for (const o of [facts, facts.soil, facts.cover]) for (const k of Object.keys(o)) if (o[k] == null || o[k] === '') delete o[k];   // empty means "use the usual value"
    try {
      const sv = await store.saveBlock(read());
      if ($('.facts', dlg)?.open) { S.profile = { ...S.profile, blocks: { ...S.profile?.blocks, [sv.id]: facts } }; await store.saveDoc('profile', S.profile); }
      S.blocks = await store.blocks(); dlg.close(); toast('Block saved'); route(); }
    catch (err) { $('#bmsg', dlg).textContent = 'Could not save: ' + err.message; }
  };
}
function openSettings() {
  const s = S.settings || {}, mk = mapKeys(s);
  dlg.innerHTML = `<form id="sf"><div class="dh"><h3 style="flex:1">Vineyard settings</h3><button type="button" class="btn small" id="x">Close</button></div><div class="db">
    <label for="sn">Vineyard name</label><input id="sn" value="${esc(s.vineyard_name || '')}">
    <div class="f2"><div><label for="sla">Latitude</label><input id="sla" type="number" step="any" value="${esc(s.lat ?? '')}"></div>
    <div><label for="slo">Longitude</label><input id="slo" type="number" step="any" value="${esc(s.lon ?? '')}"></div></div>
    <button type="button" class="btn small" id="smc" style="margin-top:8px">Use the map's center</button>
    <p class="muted small">The location is used for weather. It is stored in your database behind the login, not in the app's code.</p>
    <h3 style="margin-top:18px">Vineyard setup file</h3>
    <p class="muted small" style="margin:4px 0 8px">A file Claude makes for your vineyard: block names, plant source, cover crop, trees, buildings and wines. Loading it again updates the facts and keeps what you typed.</p>
    <label class="btn small filebtn" style="display:inline-flex">Choose setup file<input type="file" data-setup accept=".json,application/json"></label>
    <h3 style="margin-top:18px">Map imagery</h3>
    <p class="muted small" style="margin:4px 0 0">Add a key to get sharper satellite photos. Switch imagery with the layers button at the top right of any map.</p>
    <label for="kmb">Mapbox public token <span class="muted">(starts with pk.)</span></label><input id="kmb" autocomplete="off" spellcheck="false" value="${esc(mk.mapbox || '')}">
    <label for="kgg">Google Map Tiles API key</label><input id="kgg" autocomplete="off" spellcheck="false" value="${esc(mk.google || '')}">
    <label for="kdr">Drone map tile URL <span class="muted">(later; with {z}/{x}/{y})</span></label><input id="kdr" autocomplete="off" spellcheck="false" value="${esc(mk.drone || '')}" placeholder="https://…/{z}/{x}/{y}.png"></div>
    <div class="df"><button class="btn primary">Save</button></div></form>`;
  dlg.showModal(); $('#x', dlg).onclick = () => dlg.close();
  setupPicker(dlg);
  $('#smc', dlg).onclick = () => { const c = map.getCenter(); $('#sla', dlg).value = c.lat.toFixed(6); $('#slo', dlg).value = c.lng.toFixed(6); };
  $('#sf', dlg).onsubmit = async e => {
    e.preventDefault();
    const keys = Object.fromEntries([['mapbox', '#kmb'], ['google', '#kgg'], ['drone', '#kdr']].map(([k, id]) => [k, $(id, dlg).value.trim()]).filter(x => x[1]));
    const ns = { ...s, vineyard_name: $('#sn', dlg).value.trim() || 'Vineyard', lat: parseFloat($('#sla', dlg).value), lon: parseFloat($('#slo', dlg).value), timezone: s.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone, map: keys };
    rememberKeys(keys);
    if (keys.mapbox || keys.google || keys.drone) localStorage.setItem('vineyard-basemap', keys.drone ? 'drone' : keys.google ? 'google' : 'mapbox');
    try { await store.saveSettings(ns); }
    catch (err) { if (!/column|schema cache/i.test(err.message)) throw err; const { map: _m, ...rest } = ns; await store.saveSettings(rest); toast('Map keys saved on this device only until the database update is run', 5000); } S.settings = ns; seasonJob = null; $('#vname').textContent = ns.vineyard_name; dlg.close(); toast('Saved'); refreshWeather(); route();
  };
}

// ---------- DATA
function renderData() {
  const W = S.weather;
  main.innerHTML = demoBanner() + `<div class="row" style="margin-bottom:14px"><h2>Data</h2></div><div class="charts">
    <section class="card"><h3>Growing degree days, ${W ? W.gsYear : ''} season</h3><p class="muted small">Cumulative °F above 50, Apr 1 to Oct 31. Compare years to see if the season is running early or late.</p><div class="fig"><canvas id="c1"></canvas></div></section>
    <section class="card"><h3>Temperature</h3><p class="muted small">Daily highs and lows, recent months and the 10-day forecast.</p><div class="fig"><canvas id="c2"></canvas></div></section>
    <section class="card"><h3>Rainfall by month</h3><p class="muted small">Water year from October 1.</p><div class="fig"><canvas id="c3"></canvas></div></section>
    <section class="card"><div class="row"><h3 style="flex:1">Measurements</h3><select id="mm" style="width:auto"></select></div><p class="muted small" id="mmh">Logged values by block over time.</p><div class="fig"><canvas id="c4"></canvas></div></section>
  </div><section class="card" style="margin-top:18px"><h3>Yield by block</h3><div id="yt" class="scroll"></div></section>`;
  const C = window.Chart; if (!C) return;
  const resolve = v => { const el = document.createElement('i'); el.style.color = `var(${v})`; document.body.append(el); const c = getComputedStyle(el).color; el.remove(); return c; };
  C.defaults.color = resolve('--muted'); C.defaults.borderColor = resolve('--line'); C.defaults.animation = false; C.defaults.font.family = 'Figtree, system-ui, sans-serif';
  const opts = (y) => ({ responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { position: 'bottom' } }, scales: { x: { ticks: { maxTicksLimit: 8 } }, y: { title: { display: !!y, text: y } } } });
  if (W) {
    S.charts.push(new C($('#c1'), { type: 'line', data: { labels: W.gddSeries.map(d => d.date.slice(5)), datasets: [{ label: 'GDD', data: W.gddSeries.map(d => Math.round(d.gdd)), borderColor: '#9b2335', pointRadius: 0, fill: false }] }, options: opts('°F days') }));
    const hist = W.history.slice(-120), fc = W.daily.filter(d => d.date >= W.todayStr), all = [...hist, ...fc];
    S.charts.push(new C($('#c2'), { type: 'line', data: { labels: all.map(d => d.date.slice(5)), datasets: [
      { label: 'High', data: all.map(d => d.tmax), borderColor: '#c2621b', pointRadius: 0, segment: { borderDash: c => c.p0DataIndex >= hist.length - 1 ? [5, 4] : undefined } },
      { label: 'Low', data: all.map(d => d.tmin), borderColor: '#2d6a9f', pointRadius: 0, segment: { borderDash: c => c.p0DataIndex >= hist.length - 1 ? [5, 4] : undefined } }] }, options: opts('°F') }));
    const months = {}; W.history.filter(d => d.date >= W.waterYearStart).forEach(d => { const k = d.date.slice(0, 7); months[k] = (months[k] || 0) + (d.precip || 0); });
    const mk = Object.keys(months).sort();
    S.charts.push(new C($('#c3'), { type: 'bar', data: { labels: mk.map(k => new Date(k + '-15T12:00').toLocaleDateString(undefined, { month: 'short' })), datasets: [{ label: 'Rain (in)', data: mk.map(k => +months[k].toFixed(2)), backgroundColor: '#2d6a9f', borderRadius: 4 }] }, options: { ...opts('inches'), plugins: { legend: { display: false } } } }));
  } else ['#c1', '#c2', '#c3'].forEach(s => $(s).parentElement.innerHTML = `<p class="muted">${esc(S.weatherErr || 'Loading weather…')}</p>`);

  store.measurements().then(ms => {
    const metrics = [...new Set(ms.map(m => m.metric))].sort();
    const sel = $('#mm'); if (!sel) return;
    if (!metrics.length) { sel.hidden = true; $('#c4').parentElement.innerHTML = '<p class="muted">No measurements yet. Add them to a log entry (brix, pH, TA, pruning weight, yield…) and they chart here.</p>'; }
    else {
      sel.innerHTML = metrics.map(m => `<option>${esc(m)}</option>`).join('');
      let ch;
      const draw = () => {
        ch?.destroy(); const rows = ms.filter(m => m.metric === sel.value);
        const groups = {}; rows.forEach(m => (groups[m.block_id || ''] ||= []).push({ x: m.measured_on, y: +m.value }));
        const labels = [...new Set(rows.map(m => m.measured_on))].sort();
        ch = new C($('#c4'), { type: 'line', data: { labels, datasets: Object.entries(groups).map(([bid, pts], i) => {
          const bi = S.blocks.findIndex(b => b.id === bid);
          return { label: blockName(bid) || 'Whole vineyard', data: labels.map(l => pts.find(p => p.x === l)?.y ?? null), spanGaps: true, borderColor: bi >= 0 ? blockColor(S.blocks[bi], bi) : '#666', backgroundColor: bi >= 0 ? blockColor(S.blocks[bi], bi) : '#666' };
        }) }, options: opts(rows[0]?.unit || '') });
        S.charts.push(ch);
      };
      sel.onchange = draw; draw();
    }
    const y = ms.filter(m => /^yield$/i.test(m.metric));
    const byKey = {}; y.forEach(m => { const k = m.block_id + '|' + m.measured_on.slice(0, 4); byKey[k] = (byKey[k] || 0) + Number(m.value); });
    const keys = Object.keys(byKey).sort((a, b) => b.split('|')[1] - a.split('|')[1]);
    $('#yt').innerHTML = keys.length ? `<table><thead><tr><th>Year</th><th>Block</th><th class="n">Tons</th><th class="n">Acres</th><th class="n">Tons / acre</th></tr></thead><tbody>${keys.map(k => {
      const [bid, yr] = k.split('|'), b = S.blocks.find(x => x.id === bid), ac = b?.area_acres ? Number(b.area_acres) : null;
      return `<tr><td>${esc(yr)}</td><td>${esc(b?.name || 'Whole vineyard')}</td><td class="n">${byKey[k].toFixed(2)}</td><td class="n">${ac ? ac.toFixed(2) : '–'}</td><td class="n">${ac ? (byKey[k] / ac).toFixed(2) : '–'}</td></tr>`; }).join('')}</tbody></table>`
      : '<p class="muted small">Log a “Yield” measurement in tons on a Harvest entry for each block, and yield per acre appears here by year.</p>';
  });
}

boot().catch(e => { main.innerHTML = `<div class="card">Something went wrong starting the app: ${esc(e.message)}</div>`; });
