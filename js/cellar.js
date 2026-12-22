// Cellar page: harvest weigh-in, and wine lots from crush to bottle.
//
// Storage: each wine lot is a small document (lot-<id>); every reading, action and pick is a normal
// log entry tagged with its lot, so it also shows in the Log and on the Data page. Details that have
// no column of their own are written as "Label: value" lines in the entry's notes and read back.
const V = '?v=2026122204';
const GAL = 3.78541, TABLET_G = 0.44, KMBS = 0.57, PKA = 1.81, GAL_PER_TON = 150;
const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
const rd = (v, d = 1) => +Number(v).toFixed(d);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const DAY = 864e5;
const at = (date, time) => new Date(`${date}T${/^\d\d:\d\d$/.test(time || '') ? time : '12:00'}:00`).getTime();
const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const ls = { get(k, d = null) { try { return JSON.parse(localStorage.getItem('vl-cellar-' + k)) ?? d; } catch { return d; } }, set(k, v) { try { v == null ? localStorage.removeItem('vl-cellar-' + k) : localStorage.setItem('vl-cellar-' + k, JSON.stringify(v)); } catch {} } };

// ---------- the math (pure; tested in node)
export const calc = {
  // Sugar and density at 68°F
  sgToBrix: sg => ((182.4601 * sg - 775.6821) * sg + 1262.7794) * sg - 669.5622,
  brixToSg: b => 1 + b / (258.6 - (b / 258.2) * 227.1),
  // Hydrometer read away from its calibration temperature (°F)
  correctSg(sg, tempF, calF = 60) { const w = t => 1.00130346 - 0.000134722124 * t + 0.00000204052596 * t * t - 0.00000000232820948 * t ** 3; return sg * w(tempF) / w(calF); },
  abvFromSg: (start, now) => (start - now) * 131.25,
  abvFromBrix: b => b * 0.59,
  // SO2: share of free SO2 that is in the protective molecular form at this pH
  molecularShare: pH => 1 / (1 + 10 ** (pH - PKA)),
  freeNeeded: (pH, target) => target * (1 + 10 ** (pH - PKA)),
  so2: (ppm, gal) => { const g = ppm * gal * GAL / 1000 / KMBS; return { grams: g, tablets: g / TABLET_G }; },
  ppmFromGrams: (g, gal) => g * KMBS * 1000 / (gal * GAL),
  acidGrams: (raiseGL, gal) => raiseGL * gal * GAL,
  // Cane sugar to lift `from` °Brix to `to` in `gal` of juice (mass balance)
  sugarGrams: (from, to, gal) => gal * GAL * calc.brixToSg(from) * 1000 * (to - from) / (100 - to),
  // Yeast nitrogen target, mg N/L: about 7.5, 9 or 12.5 per °Brix for low, medium and high need strains
  yanTarget: (brix, need = 'medium') => brix * ({ low: 7.5, medium: 9, high: 12.5 }[need] || 9),
  dapGrams: (mgN, gal) => mgN / 0.21 * gal * GAL / 1000,
};

// Strain facts from the maker's handbook: nitrogen need and working temperature, °F
const YEAST = { DV10: ['low', 50, 95], D254: ['medium', 54, 82] };
const yeastInfo = s => Object.entries(YEAST).filter(([k]) => String(s || '').toUpperCase().includes(k)).map(x => x[1]);
const needOf = s => { const r = { low: 0, medium: 1, high: 2 }, l = yeastInfo(s).map(x => x[0]); return l.length ? l.reduce((a, b) => r[b] > r[a] ? b : a) : 'medium'; };

const STAGES = { crush: 'Crush', soak: 'Cold soak', settle: 'Settle', ferment: 'Ferment', press: 'Press', mlf: 'Malolactic', aging: 'Aging', bottled: 'Bottled' };
const stagesFor = c => c === 'red' ? ['crush', 'soak', 'ferment', 'press', 'mlf', 'aging', 'bottled'] : ['crush', 'press', 'settle', 'ferment', 'mlf', 'aging', 'bottled'];
const COLORS = [['red', 'Red'], ['white', 'White'], ['rose', 'Rosé']];
const WHITES = /vermentino|picpoul|chardonnay|sauvignon blanc|riesling|pinot gri|viognier|roussanne|marsanne|grenache blanc|fiano|chenin|semillon|white/i;

const READ = [ // key, label, unit, metric saved, step
  ['brix', 'Brix', '°Bx', 'Ferment Brix'], ['sg', 'Specific gravity', '', 'Specific gravity', '0.0005'], ['temp', 'Temperature', '°F', 'Must temperature'], ['cap', 'Cap temperature', '°F', 'Cap temperature'],
  ['ph', 'pH', '', 'Wine pH'], ['ta', 'TA', 'g/L', 'Wine TA'], ['yan', 'YAN', 'mg/L', 'YAN'], ['fso2', 'Free SO2', 'ppm', 'Free SO2'], ['tso2', 'Total SO2', 'ppm', 'Total SO2'],
  ['va', 'Volatile acidity', 'g/L', 'Volatile acidity'], ['malic', 'Malic acid', 'g/L', 'Malic acid'], ['lactic', 'Lactic acid', 'g/L', 'Lactic acid'], ['rs', 'Residual sugar', 'g/L', 'Residual sugar'],
  ['abv', 'Alcohol', '%', 'Alcohol (measured)'], ['ntu', 'Turbidity', 'NTU', 'Turbidity'],
].map(([k, label, unit, metric, step]) => ({ k, label, unit, metric, step }));
const ALIAS = { Brix: 'brix', 'Ferment Brix': 'brix', 'Specific gravity': 'sg', 'Must temperature': 'temp', 'Cap temperature': 'cap', pH: 'ph', 'Wine pH': 'ph', TA: 'ta', 'Wine TA': 'ta', YAN: 'yan', 'Free SO2': 'fso2', 'Total SO2': 'tso2', 'Volatile acidity': 'va',
  'Malic acid': 'malic', 'Lactic acid': 'lactic', 'Residual sugar': 'rs', 'Alcohol (measured)': 'abv', 'ABV (estimated)': 'abv', Turbidity: 'ntu' };

// Actions. Field: [label, type, options or unit list]. `m` = measurements to save, `lot` = what changes on the lot.
const VOL = ['Volume after', 'num', 'gal'];
const ACTIONS = {
  punch: ['Punch-down', [['Times', 'num', ''], ['Minutes', 'num', 'min']]],
  pump: ['Pump-over', [['Minutes', 'num', 'min'], ['Volume moved', 'num', 'gal']]],
  yeast: ['Yeast', [['Product', 'text', ['ICV D254', 'DV10', 'EC-1118', 'RC212', '71B', 'QA23']], ['Amount', 'amt', ['g', 'packets', 'g/hL']]], { lot: (l, v, d) => { l.yeast = [...new Set([l.yeast, v.Product].filter(Boolean))].join(' + ').slice(0, 80); stageTo(l, 'ferment', d); } }],
  nutrient: ['Nutrient', [['Product', 'text', ['Fermaid K', 'Fermaid O', 'DAP', 'Go-Ferm']], ['Amount', 'amt', ['g', 'g/hL', 'lb/1000 gal']]]],
  so2: ['SO2', [['Amount', 'amt', ['Campden tablets', 'g KMBS', 'ppm']]], { m: (v, l) => { const p = so2Ppm(v, l); return p ? [['SO2 added', rd(p, 0), 'ppm']] : []; } }],
  rack: ['Rack', [['New vessel', 'text'], VOL], { lot: moved }],
  top: ['Top up', [['Topped with', 'text'], ['Amount', 'amt', ['mL', 'gal', 'L']], VOL], { lot: moved }],
  press: ['Press', [['Free run', 'num', 'gal'], ['Press wine', 'num', 'gal'], ['New vessel', 'text']], { m: v => { const t = (num(v['Free run']) || 0) + (num(v['Press wine']) || 0); return t ? [['Wine volume', rd(t, 2), 'gal']] : []; },
    lot: (l, v, d) => { const t = (num(v['Free run']) || 0) + (num(v['Press wine']) || 0); if (t) l.volume_gal = rd(t, 2); if (v['New vessel']) l.vessel = v['New vessel']; stageTo(l, 'press', d); } }],
  mlb: ['Malolactic culture', [['Product', 'text', ['CH16', 'VP41', 'MBR 31', 'Acti-ML nutrient']], ['Amount', 'amt', ['g', 'packets']]], { lot: (l, v, d) => { if (/acti-?ml|nutrient/i.test(v.Product || '')) return; l.mlf = 'going'; stageTo(l, 'mlf', d); } }],
  acid: ['Acid', [['Product', 'select', ['Tartaric', 'Malic', 'Citric', 'Acid blend']], ['Amount', 'amt', ['g', 'g/L']]]],
  water: ['Water', [['Amount', 'amt', ['gal', 'L']], VOL], { lot: moved }],
  sugar: ['Sugar', [['Amount', 'amt', ['g', 'lb', 'kg']]]],
  enzyme: ['Enzyme', [['Product', 'text', ['Lallzyme EX', 'Lallzyme Cuvée Blanc', 'Pectic enzyme']], ['Amount', 'amt', ['g', 'mL', 'g/hL']]]],
  tannin: ['Tannin', [['Product', 'text', ['FT Rouge', 'Riche']], ['Amount', 'amt', ['g', 'g/hL']]]],
  oak: ['Oak', [['Product', 'text', ['Cubes', 'Staves', 'Chips', 'Barrel']], ['Amount', 'amt', ['g', 'oz', 'g/L']], ['Weeks to leave in', 'num', '']]],
  fining: ['Fining', [['Product', 'text', ['Bentonite', 'Egg white', 'Isinglass', 'Gelatin', 'PVPP']], ['Amount', 'amt', ['g', 'g/hL', 'mL']]]],
  filter: ['Filter', [['Pore size', 'num', 'micron'], VOL], { lot: moved }],
  temp: ['Change temperature', [['New temperature', 'num', '°F'], ['How', 'text', ['Moved it', 'Heat wrap', 'Ice bottles', 'Glycol']]]],
  bottle: ['Bottle', [['Bottles', 'num', ''], ['Bottle size', 'select', ['750 mL', '375 mL', '1.5 L']], ['Closure', 'text', ['Cork', 'Screw cap']]], { m: v => num(v.Bottles) ? [['Bottles filled', num(v.Bottles), 'bottles']] : [],
    lot: (l, v, d) => { l.bottles = num(v.Bottles); stageTo(l, 'bottled', d); } }],
  other: ['Something else', [['What', 'text']]],
};
const ACT = Object.fromEntries(Object.entries(ACTIONS).map(([id, [label, fields, x = {}]]) => [id, { id, label, fields, ...x }]));
function moved(l, v) { if (v['New vessel']) { if (v['New vessel'] !== l.vessel) l.capacity_gal = null; l.vessel = v['New vessel']; } const g = num(v['Volume after']); if (g != null) l.volume_gal = g; }
function so2Ppm(v, l) { const [n, u] = splitAmt(v.Amount); if (n == null) return null; if (u === 'ppm') return n; const gal = l.volume_gal || l.must_gal; return gal ? calc.ppmFromGrams(u === 'g KMBS' ? n : n * TABLET_G, gal) : null; }
const splitAmt = s => { const m = String(s || '').match(/^(-?[\d.]+)\s*(.*)$/); return m ? [parseFloat(m[1]), m[2]] : [null, '']; };
function stageTo(l, s, date) { const o = stagesFor(l.color); l.dates ||= {}; l.dates[s] ||= date; if (o.indexOf(s) >= o.indexOf(l.stage)) l.stage = s; }

// "Label: value" lines <-> fields
const pack = (o, notes) => [...Object.entries(o).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}: ${String(v).replace(/\s*\n\s*/g, ' ')}`), notes?.trim()].filter(Boolean).join('\n') || null;
export function unpack(body, labels) {
  const out = { _notes: [] };
  for (const line of String(body || '').split('\n')) { const m = line.match(/^([^:]{2,30}): (.*)$/); if (m && labels.includes(m[1]) && !(m[1] in out)) out[m[1]] = m[2]; else out._notes.push(line); }
  out._notes = out._notes.join('\n').trim(); return out;
}

// One lot's entries turned into readings: [{t,date,time,rec,brix,sg,temp,...}] with Brix filled from SG
export function lotReadings(recs, byRec) {
  const out = [];
  for (const r of recs) {
    const ms = byRec[r.id] || [], x = { rec: r, date: r.record_date, time: (String(r.body || '').match(/^Time: (\d\d:\d\d)$/m) || [])[1] || '' };
    for (const m of ms) { const k = ALIAS[m.metric]; if (k && x[k] == null && Number.isFinite(+m.value)) x[k] = +m.value; }
    if (!Object.values(ALIAS).some(k => x[k] != null)) continue;
    if (x.brix == null && x.sg != null) x.brix = rd(calc.sgToBrix(x.sg), 1); else if (x.sg == null && x.brix != null) x.sg = rd(calc.brixToSg(x.brix), 4);
    x.t = at(x.date, x.time); out.push(x);
  }
  return out.sort((a, b) => a.t - b.t);
}
const latest = (rs, k) => rs.filter(r => r[k] != null).at(-1);

// What needs attention for this lot, in plain words: [{tag:'high'|'watch'|'info', title, detail}]
export function lotAlerts(lot, rs, recs, now = Date.now()) {
  const out = [], add = (tag, title, detail) => out.push({ tag, title, detail }), red = lot.color === 'red';
  if (lot.stage === 'bottled' || lot.closed) return out;
  const days = t => Math.floor((now - t) / DAY), acted = id => recs.filter(r => r.tags?.includes('act-' + id)).map(r => r.record_date).sort().at(-1);
  const text = recs.map(r => ({ d: r.record_date, s: [r.title, r.body].join(' ').toLowerCase() }));
  const b = rs.filter(r => r.brix != null), last = b.at(-1), dry = !!last && last.brix <= 0, tm = latest(rs, 'temp');
  if (lot.stage === 'ferment' || (lot.stage === 'press' && !dry && red)) {
    if (last && last.brix > 2) {
      const pitched = lot.dates?.ferment ? at(lot.dates.ferment) : null, old = b.filter(r => last.t - r.t >= 36 * 36e5).at(-1);
      if (old && (!pitched || last.t - pitched > 48 * 36e5)) {
        const rate = (old.brix - last.brix) / ((last.t - old.t) / (2 * DAY));
        if (rate < 1) add('high', 'The ferment looks stuck', `It dropped only ${rd(Math.max(0, rate), 1)} Brix per two days and still has ${rd(last.brix)} Brix. ${tm && tm.temp > 85 ? 'It has been hot, so cool it below 85°F first' : 'Check the temperature first and warm it gently if it is cool'}, then stir the yeast back up. If nothing moves in a day, plan a restart with a fresh, strong yeast.`);
      }
    }
    if (tm && now - tm.t < 3 * DAY) {
      const lim = yeastInfo(lot.yeast), top = lim.length ? Math.min(...lim.map(x => x[2])) : 99, v = Math.max(tm.temp, tm.cap || 0);
      if (red ? v > 90 : v > 65) add(red || v > 75 ? 'high' : 'watch', `Running hot: ${rd(v, 0)}°F`, red ? 'Above 90°F the yeast can die and the ferment can stick. Cool it now: punch down more often, move it somewhere cool or add frozen water bottles.' : 'Whites lose fresh aroma above about 65°F. Move the vessel somewhere cooler or stand it in a cool water bath.');
      else if (v > top) add('watch', `Warm for this yeast: ${rd(v, 0)}°F`, `The mildest-tempered strain in this lot is rated to about ${top}°F. Cool it a little.`);
      if (tm.temp < (red ? 60 : 50)) add('watch', `Cool ferment: ${rd(tm.temp, 0)}°F`, `Below about ${red ? 60 : 50}°F the yeast slows down and may stop. Warm it slowly.`);
    }
    const seen = b.at(-1)?.t ?? 0, since = lot.dates?.ferment && now - Math.max(seen, at(lot.dates.ferment));
    if (since > 2 * DAY) add('info', 'Time for a reading', `No Brix or gravity has been logged for ${Math.floor(since / DAY)} days. Once or twice a day during the ferment is enough to catch trouble early.`);
    if (red && lot.stage === 'ferment') { const p = [acted('punch'), acted('pump')].filter(Boolean).sort().at(-1); if (!p || days(at(p)) >= 1) add('info', 'Work the cap', 'No punch-down or pump-over logged since ' + (p ? 'yesterday' : 'the start') + '. Twice a day keeps the skins wet and cool.'); }
    if (dry) add('info', 'It reads dry', `${red && lot.stage === 'ferment' ? 'Press when you like the taste of the tannin, then' : 'Confirm with the same reading two days apart, then'} ${lot.mlf === 'skip' ? 'rack off the heavy lees and add SO2.' : 'decide on malolactic before adding any SO2.'}`);
  }
  const yan = latest(rs, 'yan'), b0 = b[0];
  if (yan && b0 && ['crush', 'soak', 'settle', 'ferment'].includes(lot.stage)) { const t = calc.yanTarget(b0.brix, needOf(lot.yeast)); if (yan.yan < t * .9 && !acted('nutrient')) add('watch', `Yeast food is low: YAN ${rd(yan.yan, 0)}`, `This lot wants about ${rd(t, 0)} mg/L. Feed in two steps, the first about a day after pitching and the second by one third sugar gone.`); }
  const va = latest(rs, 'va'); if (va && va.va >= .7) add(va.va >= 1 ? 'high' : 'watch', `Volatile acidity ${va.va} g/L`, `Vinegar bacteria need air. Top up, check free SO2 and keep it cool. The legal limit for sale in the US is ${red ? 1.4 : 1.2} g/L.`);
  const smell = text.filter(x => /rotten egg|struck match|smells? like egg|h2s|reductive/.test(x.s) && !/\b(no|not any|without)\b[^.\n]{0,16}(rotten|egg|h2s|reductive|struck)/.test(x.s)).at(-1); if (smell && days(at(smell.d)) < 14) add('watch', 'Rotten-egg smell noted', 'Give it air soon with a splashing pump-over or rack. If it is still fermenting early, a little nutrient helps too.');
  const rested = ['mlf', 'aging'].includes(lot.stage) || (lot.stage === 'press' && dry && red);
  if (rested) {
    const so2Dates = [acted('so2'), ...text.filter(x => /campden|sulfit|kmbs|so2 add/.test(x.s) && !/no campden|no so2|no sulfit/.test(x.s) && (!last || !dry || x.d >= (lot.dates?.press || lot.dates?.ferment || ''))).map(x => x.d)].filter(Boolean).filter(d => !red || !lot.dates?.ferment || d > lot.dates.ferment).sort(), so2 = so2Dates.at(-1);
    const mlfOpen = !['done', 'skip'].includes(lot.mlf) && red, going = lot.mlf === 'going';
    if (mlfOpen && !going && !so2) add('high', 'No SO2 and malolactic has not started', 'The wine has nothing protecting it right now. Pick one soon: add a malolactic culture at 64 to 72°F, or skip malolactic and add SO2. Keep it topped up until then.');
    if (going) {
      const mal = latest(rs, 'malic'), tot = latest(rs, 'tso2');
      if (mal && mal.malic <= .2) add('watch', 'Malolactic is finished', `Malic acid is down to ${mal.malic} g/L. Rack it and add SO2 now.`);
      else add('info', 'Malolactic under way', 'Keep it at 64 to 72°F and topped up, with no SO2, until malic acid reads 0.2 g/L or less.');
      if (tm && tm.temp < 62) add('watch', `Cool for malolactic: ${rd(tm.temp, 0)}°F`, 'The bacteria slow down a lot below about 60°F. Move it somewhere warmer.');
      if (tot && tot.tso2 > 50) add('watch', `Total SO2 is ${rd(tot.tso2, 0)} ppm`, 'More than about 50 ppm usually holds malolactic bacteria back.');
    }
    const ph = latest(rs, 'ph'), fs = latest(rs, 'fso2');
    if (!going && !(mlfOpen && !so2)) {
      if (ph && fs) { const need = calc.freeNeeded(ph.ph, red ? .5 : .8); if (fs.fso2 < need * .8) add('watch', `Free SO2 is low for this pH`, `It reads ${rd(fs.fso2, 0)} ppm. At pH ${ph.ph} this wine wants about ${rd(need, 0)} ppm.`); }
      else add('info', ph ? 'Free SO2 has not been tested' : 'pH and free SO2 have not been tested', `${ph ? `At pH ${ph.ph} this wine wants about ${rd(calc.freeNeeded(ph.ph, red ? .5 : .8), 0)} ppm free SO2.` : 'The right SO2 level depends on pH, so test both.'} A winery lab or a home kit can do it, and testing first avoids adding too much.`);
    }
    const topped = [acted('top'), acted('rack')].filter(Boolean).sort().at(-1) || '', hs = text.filter(x => /headspace/.test(x.s) && x.d >= topped).at(-1);
    if ((lot.capacity_gal && lot.volume_gal && lot.capacity_gal - lot.volume_gal > Math.max(.03 * lot.capacity_gal, .05)) || hs) add('watch', 'Air above the wine', 'Fill the headspace. Top up with a similar wine, move it to a smaller vessel, or drop in clean glass marbles.');
    if (text.some(x => /heavy lees/.test(x.s)) && !recs.some(r => /rack/i.test(r.title) && r.record_date > (text.filter(x => /heavy lees/.test(x.s)).at(-1).d))) add('watch', 'Still on heavy lees', 'Rack it off so it does not pick up a rotten-egg smell.');
    const lastAny = rs.at(-1); if (lastAny && days(lastAny.t) > 45) add('info', 'Time for a check', `The last reading was ${days(lastAny.t)} days ago. Taste it, check the airlock and the level, and log what you find.`);
  }
  const o = { high: 0, watch: 1, info: 2 }; return out.sort((x, y) => o[x.tag] - o[y.tag]);
}

const HF = ['Bins (gross/tare lb)', 'Pick number', 'Crew', 'Started', 'Finished', 'Fruit temperature', 'Rot', 'Sunburn', 'Bird damage', 'Destination', 'Buyer', 'Price per ton'];
const parseBins = s => String(s || '').split(',').map(x => x.trim().split('/').map(Number)).filter(([g]) => g > 0).map(([g, t]) => ({ g, t: t || 0 }));
const netOf = bins => bins.reduce((a, b) => a + b.g - b.t, 0);

const view = { tab: ls.get('tab', 'harvest'), lot: null, year: null, unit: ls.get('unit', 'brix'), range: null };

export async function renderCellar(ctx, el, params) {
  const { store, S, esc, toast, dlg, fmtDate, todayStr } = ctx, info = ctx.blockInfo || (b => b), today = todayStr();
  const P = typeof params === 'string' ? Object.fromEntries(new URLSearchParams(params)) : params || {};
  if (P.tab) view.tab = P.tab; if (P.lot) { view.lot = P.lot; view.tab = 'wine'; }
  const canEdit = () => ctx.canEdit() || (toast('Only editors can change the cellar log'), false);
  const q = (s, r = el) => r.querySelector(s), all = (s, r = el) => [...r.querySelectorAll(s)];
  const bLabel = b => info(b).label || b.name, blockById = id => S.blocks.find(b => b.id === id);
  let D = null, gone = false, sim = null, fc = null;
  el.classList.add('cl');

  async function load() {
    const [lots, cellar, harvest, ms] = await Promise.all([store.docs('lot-'), store.records({ tag: 'cellar', limit: 2000 }), store.records({ tag: 'harvest', limit: 2000 }), store.measurements()]);
    const byRec = {}; ms.forEach(m => (byRec[m.record_id] ||= []).push(m));
    D = { lots: Object.entries(lots).filter(([, l]) => l).map(([k, l]) => ({ dates: {}, tags: [], ...l, id: l.id || k.slice(4) })).sort((a, b) => (a.stage === 'bottled') - (b.stage === 'bottled') || ((b.dates?.crush || '') < (a.dates?.crush || '') ? -1 : 1)), recs: [...new Map([...cellar, ...harvest].map(r => [r.id, r])).values()], byRec, ms };
  }
  // Entries of a lot: its own tag, or older cellar and harvest entries that carry the lot's extra tags
  const recsOf = lot => D.recs.filter(r => r.tags?.includes('lot-' + lot.id) || (lot.tags?.length && lot.dates.crush && !r.tags?.some(t => t.startsWith('lot-')) && !/^Pick number: /m.test(r.body || '') && lot.tags.every(t => r.tags?.includes(t)) && at(r.record_date) >= at(lot.dates.crush) - 10 * DAY && at(r.record_date) < at(lot.dates.crush) + 330 * DAY))
    .sort((a, b) => a.record_date < b.record_date ? 1 : a.record_date > b.record_date ? -1 : (tOf(b) || b.created_at || '').localeCompare(tOf(a) || a.created_at || ''));
  const tOf = r => (String(r.body || '').match(/^Time: (\d\d:\d\d)$/m) || [])[1] || '';
  const saveLot = async l => { await store.saveDoc('lot-' + l.id, l); const i = D.lots.findIndex(x => x.id === l.id); i < 0 ? D.lots.unshift(l) : D.lots[i] = l; };
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

  function draw() {
    if (gone) return;
    const lot = view.tab === 'wine' && view.lot && D.lots.find(l => l.id === view.lot); if (!lot) view.lot = null;
    el.innerHTML = `<div class="cl-top"><h2 style="flex:1 1 auto">${lot ? '' : 'Cellar'}${lot ? '<button class="btn small" data-back>‹ All wines</button>' : ''}</h2><div class="cl-seg big" role="group" aria-label="Harvest or wine"><button data-tab="harvest" aria-pressed="${view.tab === 'harvest'}">Harvest</button><button data-tab="wine" aria-pressed="${view.tab === 'wine'}">Wine</button></div></div><div id="clb"></div>`;
    all('[data-tab]').forEach(b => b.onclick = () => { view.tab = b.dataset.tab; view.lot = null; ls.set('tab', view.tab); draw(); });
    const bk = q('[data-back]'); if (bk) bk.onclick = () => { view.lot = null; draw(); };
    const body = q('#clb'); view.tab === 'harvest' ? drawHarvest(body) : lot ? drawLot(body, lot) : drawLots(body);
  }
  const reload = async () => { await load(); draw(); };

  // ---------- Harvest
  const blank = () => ({ id: null, block: S.blocks.find(b => b.status !== 'fallow')?.id || '', date: today, pick: '', bins: [], v: {}, notes: '' });
  let H = ls.get('draft') || blank();
  const keep = () => ls.set('draft', H.id || H.bins.length || Object.keys(H.v).length || H.notes ? H : null);
  function drawHarvest(body) {
    const ed = ctx.canEdit(), v = H.v, f = (k, label, type = 'number', extra = '') => `<div><label for="h-${k}">${label}</label><input id="h-${k}" data-h="${k}" type="${type}" ${type === 'number' ? 'inputmode="decimal" step="any" min="0"' : ''} value="${esc(v[k] ?? '')}" ${extra}></div>`;
    const lots = D.lots.filter(l => l.stage !== 'bottled'), picks = picksList();
    body.innerHTML = `<div class="grid2"><div class="stack">${ed ? `<section class="card"><div class="row"><h3 style="flex:1">${H.id ? 'Edit this pick' : 'Weigh in fruit'}</h3>${H.id ? '<button class="btn small" data-new>Cancel</button>' : ''}</div>
      <div class="cl-fields"><div><label for="h-block">Block</label><select id="h-block"><option value="">Not one of our blocks</option>${S.blocks.map(b => `<option value="${esc(b.id)}"${H.block === b.id ? ' selected' : ''}>${esc(bLabel(b))}</option>`).join('')}</select></div>
        <div><label for="h-date">Pick date</label><input type="date" id="h-date" value="${esc(H.date)}"></div><div><label for="h-pick">Pick number</label><input id="h-pick" type="number" inputmode="numeric" min="1" value="${esc(H.pick)}" placeholder="${nextPick()}"></div></div>
      <form class="cl-bin" id="h-add" style="margin-top:6px"><div><label for="h-g">Full weight, lb</label><input id="h-g" type="number" inputmode="decimal" step="any" min="0" autocomplete="off"></div><div><label for="h-t">Empty bin, lb</label><input id="h-t" type="number" inputmode="decimal" step="any" min="0" value="${esc(ls.get('tare', ''))}"></div><button class="btn primary">Add bin</button></form>
      <div id="h-list"></div>
      <details ${Object.keys(v).length ? 'open' : ''}><summary>Fruit quality, crew and where it went</summary><div class="cl-fields">${f('brix', 'Brix')}${f('ph', 'pH')}${f('ta', 'TA, g/L')}${f('temp', 'Fruit temperature, °F')}${f('rot', 'Rot, %')}${f('sun', 'Sunburn, %')}${f('birds', 'Bird damage, %')}${f('start', 'Started', 'time')}${f('end', 'Finished', 'time')}<div class="wide">${f('crew', 'Crew', 'text', 'placeholder="Names or how many"')}</div>
        <div class="wide"><label for="h-dest">Where the fruit went</label><select id="h-dest" data-h="dest"><option value="">Not set</option><option value="new"${v.dest === 'new' ? ' selected' : ''}>Start a new wine lot</option>${lots.map(l => `<option value="lot:${esc(l.id)}"${v.dest === 'lot:' + l.id ? ' selected' : ''}>Our wine: ${esc(l.name)}</option>`).join('')}<option value="sold"${v.dest === 'sold' ? ' selected' : ''}>Sold</option><option value="other"${v.dest === 'other' ? ' selected' : ''}>Other (home, gift, compost)</option></select></div></div>
        <div class="cl-fields" id="h-sold" ${v.dest === 'sold' ? '' : 'hidden'}>${f('buyer', 'Buyer', 'text')}${f('price', 'Price per ton, $')}</div></details>
      <label for="h-notes">Notes</label><textarea id="h-notes" style="min-height:70px">${esc(H.notes)}</textarea><p class="muted small" id="h-msg" role="status"></p>
      <button class="btn primary" id="h-save" style="width:100%;min-height:52px">${H.id ? 'Save changes' : 'Save this pick'}</button></section>` : ''}</div>
      <div class="stack"><section class="card" id="h-sum"></section><section class="card"><h3>Picks</h3><ul class="cl-hist">${picks.slice(0, 40).map(p => `<li><button data-pick="${esc(p.rec.id)}"><time>${esc(short(p.rec.record_date))}</time><span class="x"><b>${esc(p.rec.title)}</b><br><span class="muted small">${esc([p.lb ? lbs(p.lb) : 'No weight logged', p.f.Destination, p.f.Buyer].filter(Boolean).join(' · '))}</span></span></button></li>`).join('') || '<li class="muted small" style="padding:12px 0">No picks yet. Weigh each bin as it comes in, and the total adds itself up.</li>'}</ul></section></div></div>`;
    drawSummary();
    all('[data-pick]').forEach(b => b.onclick = () => openPick(b.dataset.pick));
    if (!ed) return;
    drawBins();
    q('#h-add').onsubmit = e => { e.preventDefault(); const g = num(q('#h-g').value), t = num(q('#h-t').value) || 0; if (!g || g <= t) { toast('The full weight has to be more than the empty bin'); return; } H.bins.push({ g, t }); ls.set('tare', t || ''); q('#h-g').value = ''; q('#h-g').focus(); keep(); drawBins(); };
    q('#h-block').onchange = e => { H.block = e.target.value; q('#h-pick').placeholder = nextPick(); keep(); }; q('#h-date').onchange = e => { H.date = e.target.value || today; q('#h-pick').placeholder = nextPick(); keep(); }; q('#h-pick').oninput = e => { H.pick = e.target.value; keep(); }; q('#h-notes').oninput = e => { H.notes = e.target.value; keep(); };
    all('[data-h]').forEach(i => i.oninput = () => { i.value === '' ? delete H.v[i.dataset.h] : H.v[i.dataset.h] = i.value; q('#h-sold').hidden = H.v.dest !== 'sold'; keep(); });
    q('[data-new]')?.addEventListener('click', () => { H = blank(); keep(); draw(); });
    q('#h-save').onclick = savePick;
  }
  const short = d => new Date(d + 'T12:00:00').toLocaleDateString(undefined, d.slice(0, 4) === today.slice(0, 4) ? { month: 'short', day: 'numeric' } : { month: 'short', year: '2-digit' });
  const lbs = n => Math.round(n).toLocaleString() + ' lb';
  function picksList() {
    return D.recs.filter(r => r.kind === 'harvest').map(rec => { const m = D.byRec[rec.id] || [], g = k => m.find(x => x.metric === k)?.value; return { rec, f: unpack(rec.body, HF), lb: +(g('Harvest weight') ?? (g('Yield') != null ? g('Yield') * 2000 : 0)) }; }).sort((a, b) => a.rec.record_date < b.rec.record_date ? 1 : -1);
  }
  function nextPick() { return picksList().filter(p => p.rec.id !== H.id && p.rec.block_id === (H.block || null) && p.rec.record_date.slice(0, 4) === H.date.slice(0, 4) && p.f['Pick number']).length + 1; }
  function drawBins() {
    const net = netOf(H.bins), box = q('#h-list'); if (!box) return;
    box.innerHTML = `<div class="cl-total"><b>${Math.round(net).toLocaleString()}</b><span>lb of fruit in ${H.bins.length} ${H.bins.length === 1 ? 'bin' : 'bins'}${net >= 200 ? `, ${(net / 2000).toFixed(2)} tons` : ''}</span></div>${net ? `<p class="muted small">Enough for about ${rd(net / 2000 * GAL_PER_TON, net > 2000 ? 0 : 1)} gallons of finished wine.</p>` : ''}
      <ul class="cl-bins">${H.bins.map((b, i) => `<li><span class="muted small">Bin ${i + 1}</span><span><b>${rd(b.g - b.t)} lb</b> <span class="muted small">${b.t ? `${rd(b.g)} less ${rd(b.t)}` : 'no empty weight'}</span></span><button data-rm="${i}" aria-label="Remove bin ${i + 1}">✕</button></li>`).reverse().join('')}</ul>`;
    all('[data-rm]', box).forEach(b => b.onclick = () => { H.bins.splice(+b.dataset.rm, 1); keep(); drawBins(); });
  }
  async function savePick() {
    if (!canEdit()) return;
    const v = H.v, net = netOf(H.bins), b = blockById(H.block), btn = q('#h-save'), say = t => { const m = q('#h-msg'); if (m) m.textContent = t; };
    if (!H.bins.length && !v.brix && !H.notes) return say('Add at least one bin first.');
    if (num(q('#h-g').value)) return say('There is a weight typed in that has not been added. Tap Add bin, or clear it.');
    btn.disabled = true;
    try {
      let lotId = v.dest?.startsWith('lot:') ? v.dest.slice(4) : null;
      if (v.dest === 'new') { const l = { id: newId(), name: `${H.date.slice(0, 4)} ${b?.variety || b?.name || 'Wine'}`, vintage: H.date.slice(0, 4), block_id: b?.id || null, color: WHITES.test(b?.variety || b?.name || '') ? 'white' : 'red', dates: { crush: H.date }, stage: 'crush', mlf: '', tags: [], fruit_lb: net || null }; if (l.color === 'white') l.mlf = 'skip'; await saveLot(l); lotId = l.id; v.dest = 'lot:' + l.id; keep(); }
      const lot = D.lots.find(l => l.id === lotId), pick = H.pick || nextPick(), M = [];
      const m = (metric, value, unit, category = 'crop') => value != null && M.push({ metric, value, unit, category });
      if (net) { m('Harvest weight', rd(net, 1), 'lb'); m('Yield', rd(net / 2000, 4), 'tons'); m('Bins picked', H.bins.length, 'bins'); if (v.dest === 'sold' && num(v.price)) m('Sale value', rd(net / 2000 * num(v.price), 2), '$'); }
      m('Brix', num(v.brix), '°Bx', 'fruit'); m('pH', num(v.ph), '', 'fruit'); m('TA', num(v.ta), 'g/L', 'fruit'); m('Fruit temperature', num(v.temp), '°F', 'fruit');
      m('Rot at harvest', num(v.rot), '%', 'fruit'); m('Sunburned clusters', num(v.sun), '%', 'fruit'); m('Bird or wildlife damage', num(v.birds), '%', 'pests');
      const pc = x => x ? x + '%' : '', old = H.id && D.recs.find(r => r.id === H.id);
      const body = pack({ 'Bins (gross/tare lb)': H.bins.map(x => `${rd(x.g, 2)}/${rd(x.t, 2)}`).join(', '), 'Pick number': pick, Crew: v.crew, Started: v.start, Finished: v.end, 'Fruit temperature': v.temp && v.temp + '°F', Rot: pc(v.rot), Sunburn: pc(v.sun), 'Bird damage': pc(v.birds),
        Destination: lot ? 'Our wine, ' + lot.name : v.dest === 'sold' ? 'Sold' : v.dest === 'other' ? 'Other' : '', Buyer: v.dest === 'sold' ? v.buyer : '', 'Price per ton': v.dest === 'sold' && v.price ? '$' + v.price : '' }, H.notes);
      await saveRec({ ...(old ? { id: old.id, created_at: old.created_at } : {}), kind: 'harvest', record_date: H.date, block_id: H.block || null, title: `${b ? bLabel(b) : 'Bought-in fruit'} pick ${pick}${net ? `, ${lbs(net)}` : ''}`, body,
        tags: [...new Set(['harvest', ...(old?.tags || []).filter(t => !t.startsWith('lot-')), ...(b ? [slug(b.name)] : []), ...(lot ? ['lot-' + lot.id] : [])])], measurements: M });
      H = blank(); ls.set('draft', null); toast(lot ? `Saved, and added to ${lot.name}` : 'Pick saved'); await reload();
    } catch (e) { btn.disabled = false; say('Could not save: ' + e.message + '. Your weights are kept on this device, so try again.'); }
  }
  // The store keeps old measurements when an edit has none, so in that case write a fresh entry and drop the old one
  async function saveRec(rec) {
    const stale = rec.id && !rec.measurements?.length && D.byRec[rec.id]?.length && D.recs.find(r => r.id === rec.id);
    if (!stale) return store.saveRecord(rec);
    const { id, ...fresh } = rec, saved = await store.saveRecord(fresh); await store.deleteRecord(stale); return saved;
  }
  function openPick(id) {
    const p = picksList().find(x => x.rec.id === id); if (!p) return;
    if (!p.f['Pick number'] || !ctx.canEdit()) return ctx.openRecord(p.rec);   // written before this page existed
    dlg.innerHTML = `<div class="dh"><h3 style="flex:1">${esc(p.rec.title)}</h3><button class="btn small" data-c>Close</button></div><div class="db"><p class="muted small">${esc(fmtDate(p.rec.record_date))}</p><p class="pre">${esc(p.rec.body || '')}</p></div><div class="df"><button class="btn danger" data-d>Delete</button><span class="spacer"></span><button class="btn primary" data-e>Edit</button></div>`;
    dlg.showModal(); q('[data-c]', dlg).onclick = () => dlg.close();
    q('[data-d]', dlg).onclick = () => ctx.confirmDialog(`Delete “${p.rec.title}”? This can't be undone.`, 'Delete', async () => { await store.deleteRecord(p.rec); if (H.id === id) { H = blank(); keep(); } toast('Deleted'); await reload(); });
    q('[data-e]', dlg).onclick = () => {
      const m = Object.fromEntries((D.byRec[id] || []).map(x => [x.metric, x.value])), f = p.f, v = {}, put = (k, x) => { if (x != null && x !== '') v[k] = String(x); }, lt = p.rec.tags?.find(t => t.startsWith('lot-'));
      put('brix', m.Brix); put('ph', m.pH); put('ta', m.TA); put('temp', num(f['Fruit temperature'])); put('rot', num(f.Rot)); put('sun', num(f.Sunburn)); put('birds', num(f['Bird damage'])); put('start', f.Started); put('end', f.Finished); put('crew', f.Crew); put('buyer', f.Buyer); put('price', num(String(f['Price per ton'] || '').replace('$', '')));
      put('dest', lt ? 'lot:' + lt.slice(4) : f.Destination === 'Sold' ? 'sold' : f.Destination === 'Other' ? 'other' : '');
      H = { id, block: p.rec.block_id || '', date: p.rec.record_date, pick: f['Pick number'], bins: parseBins(f['Bins (gross/tare lb)']), v, notes: f._notes }; keep(); dlg.close(); draw(); el.scrollIntoView({ block: 'start' });
    };
  }
  function drawSummary() {
    const box = q('#h-sum'); if (!box) return;
    // Every harvest weight on file, including Yield typed on the Measure page
    const tot = {}; const perRec = {}; D.ms.forEach(m => { if (m.metric === 'Harvest weight') perRec[m.record_id] = { ...m, lb: +m.value }; else if (m.metric === 'Yield' && !perRec[m.record_id]) perRec[m.record_id] = { ...m, lb: m.value * 2000 }; });
    Object.values(perRec).forEach(m => { const y = m.measured_on.slice(0, 4); ((tot[y] ||= {})[m.block_id || ''] ||= { lb: 0, n: 0 }); tot[y][m.block_id || ''].lb += m.lb; tot[y][m.block_id || ''].n++; });
    const fy = fc?.year, years = [...new Set([...Object.keys(tot), ...(fy ? [fy] : []), today.slice(0, 4)])].sort().reverse(); if (!years.includes(view.year)) view.year = tot[today.slice(0, 4)] || !fy ? today.slice(0, 4) : fy;
    const T = tot[view.year] || {}, F = fy === view.year ? fc.blocks : {}, rows = [...new Set([...S.blocks.filter(b => T[b.id] || F[b.id]).map(b => b.id), ...(T[''] ? [''] : [])])];
    const sum = Object.values(T).reduce((a, x) => a + x.lb, 0);
    box.innerHTML = `<div class="row"><h3 style="flex:1">Season totals</h3><div class="cl-seg mini" role="group" aria-label="Year">${years.slice(0, 4).map(y => `<button data-y="${y}" aria-pressed="${y === view.year}">${y}</button>`).join('')}</div></div>
      ${rows.length ? `<div class="cl-total"><b>${Math.round(sum).toLocaleString()}</b><span>lb picked${sum >= 200 ? `, ${(sum / 2000).toFixed(2)} tons` : ''}</span></div>
      ${rows.map(id => { const b = blockById(id), i = b ? info(b) : null, x = T[id] || { lb: 0, n: 0 }, f = F[id], ac = num(b?.area_acres), vines = i?.vinesEst; const c = b ? ctx.blockColor(b, S.blocks.indexOf(b)) : '#888';
        return `<div style="margin-top:14px"><div class="row" style="gap:8px"><span class="swatch" style="background:${esc(c)}"></span><b style="flex:1">${esc(b ? bLabel(b) : 'Other fruit')}</b><b>${lbs(x.lb)}</b></div>
        ${f ? `<div class="bar" role="img" aria-label="${Math.round(x.lb / Math.max(1, f.lb) * 100)} percent of the forecast" style="height:10px"><i style="width:${clamp(x.lb / Math.max(1, f.lb) * 100, 0, 100)}%;background:var(--vine)"></i></div>` : ''}
        <p class="muted small" style="margin:4px 0 0">${esc([x.n ? `${x.n} ${x.n === 1 ? 'pick' : 'picks'}` : '', x.lb && ac ? (x.lb / 2000 / ac).toFixed(2) + ' tons per acre' : '', x.lb && vines ? (x.lb / vines).toFixed(1) + ' lb per vine' + (i.spacingAssumed ? ' (vine count is an estimate)' : '') : '', f ? (f.lb > 0 ? `Forecast ${lbs(f.lb)}${f.date ? ', ready around ' + short(f.date) : ''}` : 'No crop forecast this year') : ''].filter(Boolean).join(' · '))}</p></div>`; }).join('')}
      ${Object.keys(F).length ? '<p class="muted small" style="margin-bottom:0">The forecast comes from the growth simulation and changes with the weather and your plan.</p>' : ''}` : `<p class="muted small">No weights logged for ${view.year}.</p>`}`;
    all('[data-y]', box).forEach(b => b.onclick = () => { view.year = b.dataset.y; drawSummary(); });
  }
  // Crop forecast from the growth simulation, if that part of the app is there
  async function forecastCrop() {
    try {
      const [sm, sn, season, plan] = await Promise.all([import('./sim.js' + V), import('./season.js' + V), ctx.season(), store.doc('plan')]); sim = sm;
      const m = +season.today.slice(5, 7), year = String(+season.today.slice(0, 4) + (m >= 11 ? 1 : 0)), days = sn.buildSeries(season, { from: season.days[0].date, to: year + '-11-30', scenario: 'expected' }), blocks = {};
      for (const b of S.blocks.filter(b => !b.status || b.status === 'active')) { const p = { ...sm.defaultPlan(info(b), +year), ...(plan?.blocks?.[b.id] || plan?.blocks?.[b.name] || {}) }; const s = sm.simulate({ block: info(b), days, plan: p, features: ctx.profile?.features || [] }).summary; blocks[b.id] = { lb: s.harvestLb || (s.tons || 0) * 2000, date: s.harvest }; }
      fc = { year, blocks }; if (!gone && view.tab === 'harvest') drawSummary();
    } catch (e) { try { sim ||= await import('./sim.js' + V); } catch { /* the simulation is not in this build */ } }
    if (!gone && view.lot && sim?.simulateFerment) { const l = D.lots.find(x => x.id === view.lot); if (l) curve(l, lotReadings(recsOf(l), D.byRec)); }
  }

  // ---------- Wine lots
  function drawLots(body) {
    const seeds = (ctx.profile?.cellar?.lots || []).filter(s => !D.lots.some(l => l.id === s.id)), ed = ctx.canEdit();
    body.innerHTML = `${seeds.length && !D.lots.length && ed ? `<section class="card" style="margin-bottom:16px"><h3>Your ${esc(seeds[0].crushed?.slice(0, 4) || '')} wines are ready to add</h3><p>${esc(seeds.map(s => `${s.name} (${s.vessel || s.volume_gal + ' gal'})`).join(' and '))}. Their readings are already in your log and will show up with them.</p><button class="btn primary" data-seed>Add your ${esc(seeds[0].crushed?.slice(0, 4) || '')} wines</button></section>` : ''}
      <div class="cl-lots">${D.lots.map(l => { const rs = lotReadings(recsOf(l), D.byRec), al = lotAlerts(l, rs, recsOf(l)), b = latest(rs, 'brix'), top = al.find(a => a.tag !== 'info');
        return `<button class="cl-lot" data-lot="${esc(l.id)}"><span class="nm"><span class="cl-dot ${esc(l.color)}"></span>${esc(l.name)}</span><span>${esc([STAGES[l.stage], l.stage === 'bottled' && l.bottles ? l.bottles + ' bottles' : l.volume_gal != null ? rd(l.volume_gal, 2) + ' gal' : '', l.stage !== 'bottled' && l.vessel].filter(Boolean).join(' · '))}</span><span class="muted small">${b ? `Last reading ${esc(short(b.date))}: ${b.sg.toFixed(3)} gravity, ${rd(b.brix)} Brix` : 'No readings yet'}</span>${top ? `<span><span class="tag ${top.tag}">${top.tag === 'high' ? 'Act now' : 'Watch'}</span> <span class="small">${esc(top.title)}</span></span>` : ''}</button>`; }).join('')}</div>
      ${D.lots.length || seeds.length ? '' : '<div class="card empty">No wines yet. Start a lot when fruit comes in, then log its readings and additions here.</div>'}
      ${ed ? '<p><button class="btn" data-newlot>Start a new wine</button></p>' : ''}<section class="card" id="calcs" style="margin-top:16px"></section>`;
    all('[data-lot]').forEach(b => b.onclick = () => { view.lot = b.dataset.lot; view.range = null; draw(); scrollTo(0, 0); });
    q('[data-newlot]')?.addEventListener('click', () => lotForm());
    q('[data-seed]')?.addEventListener('click', async e => {
      e.target.disabled = true;
      try {
        for (const s of seeds) { const b = S.blocks.find(x => x.name === s.block);
          await saveLot({ id: s.id, name: s.name, vintage: s.crushed?.slice(0, 4), block_id: b?.id || null, color: s.color || 'red', vessel: s.vessel || '', volume_gal: s.volume_gal ?? null, capacity_gal: s.capacity_gal ?? null, must_gal: s.must_gal ?? null, yeast: s.yeast || '', stage: s.status === 'aging' ? 'aging' : s.status || 'crush', dates: { crush: s.crushed, ferment: s.pitched, ...(s.pressed ? { press: s.pressed } : {}) }, estimated: !!s.dates_estimated, mlf: s.mlf === 'not started' ? '' : s.mlf || (s.color === 'white' ? 'skip' : ''), tags: s.tags || [], notes: '' }); }
        toast('Added'); draw();
      } catch (err) { e.target.disabled = false; toast('Could not save: ' + err.message); }
    });
    calcs(q('#calcs'));
  }

  function drawLot(body, lot) {
    const recs = recsOf(lot), rs = lotReadings(recs, D.byRec), al = lotAlerts(lot, rs, recs), ed = ctx.canEdit(), order = stagesFor(lot.color).filter(s => lot.mlf !== 'skip' || s !== 'mlf'), cur = order.indexOf(lot.stage), start = rs.find(r => r.brix != null), last = latest(rs, 'brix');
    const abv = start && last && start.sg > last.sg ? calc.abvFromSg(start.sg, last.sg) : null, day = lot.dates.crush ? Math.floor((Date.now() - at(lot.dates.crush)) / DAY) : null, block = blockById(lot.block_id);
    const tile = (v, l) => `<div class="stat"><div class="v">${v}</div><div class="muted small">${l}</div></div>`, one = (k, l, d = 2) => { const r = latest(rs, k); return r ? tile(esc(rd(r[k], d)), `${l}, ${esc(short(r.date))}`) : ''; };
    const par = (lot.parents || []).map(p => `${rd(p.gal, 2)} gal of ${D.lots.find(l => l.id === p.lot)?.name || p.name || 'another lot'}`);
    body.innerHTML = `<div class="grid2"><div class="stack"><section class="card"><div class="row"><span class="cl-dot ${esc(lot.color)}"></span><h2 style="flex:1">${esc(lot.name)}</h2>${ed ? '<button class="btn small" data-edit>Edit</button>' : ''}</div>
        <p>${esc([lot.stage === 'bottled' ? (lot.bottles ? lot.bottles + ' bottles' : 'Bottled') : [lot.volume_gal != null ? `${rd(lot.volume_gal, 2)} gal (${rd(lot.volume_gal * GAL, 1)} L)` : 'Volume not set', lot.vessel ? 'in ' + lot.vessel : ''].filter(Boolean).join(' '), block && 'from ' + bLabel(block), lot.yeast && 'yeast ' + lot.yeast, day != null && `day ${day} since crush`].filter(Boolean).join(' · '))}</p>
        ${par.length ? `<p class="muted small">Made from ${esc(par.join(' and '))}.</p>` : ''}
        <ol class="cl-steps">${order.map((s, i) => `<li class="${i === cur ? 'at' : i < cur ? (lot.dates[s] || s === 'crush' || s === 'ferment' || (s === 'mlf' && lot.mlf === 'done') ? 'on' : 'pass') : ''}"${i === cur ? ' aria-current="step"' : ''}><b>${STAGES[s]}</b><span class="muted">${lot.dates[s] ? esc(short(lot.dates[s])) : i === cur ? 'Now' : i < cur ? (s === 'mlf' && lot.mlf !== 'done' ? 'Not done' : '') : ''}</span></li>`).join('')}</ol>${lot.estimated ? '<p class="muted small">Some of these dates are estimates. Tap Edit to fix them.</p>' : ''}
        ${al.length ? `<div class="alerts">${al.map(a => `<div class="alert-item ${a.tag}"><h3>${esc(a.title)}${a.tag === 'info' ? '' : `<span class="tag ${a.tag}">${a.tag === 'high' ? 'Act now' : 'Watch'}</span>`}</h3><div class="small" style="margin-top:4px">${esc(a.detail)}</div></div>`).join('')}</div>` : lot.stage === 'bottled' ? '' : '<p class="small">Nothing needs attention right now.</p>'}</section>
        <section class="card"><div class="row"><h3 style="flex:1">Sugar and temperature</h3><div class="cl-seg mini" role="group" aria-label="Sugar unit"><button data-u="brix" aria-pressed="${view.unit === 'brix'}">Brix</button><button data-u="sg" aria-pressed="${view.unit === 'sg'}">Gravity</button></div></div><div id="curve"></div></section></div>
      <div class="stack">${ed ? `<section class="card"><button class="btn primary" data-read style="width:100%;min-height:52px">Add a reading</button><h3 style="margin:16px 0 8px">Log what you did</h3><div class="cl-acts">${quick(lot).map(id => `<button class="btn" data-act="${id}">${ACT[id].label}</button>`).join('')}</div><details><summary>More actions</summary><div class="cl-acts">${Object.keys(ACT).filter(id => !quick(lot).includes(id)).map(id => `<button class="btn" data-act="${id}">${ACT[id].label}</button>`).join('')}<button class="btn" data-blend>Blend or split</button></div></details></section>` : ''}
        <section class="card"><h3 style="margin-bottom:10px">Latest numbers</h3><div class="stats">${last ? tile(view.unit === 'sg' ? last.sg.toFixed(3) : rd(last.brix), `${view.unit === 'sg' ? 'Gravity' : 'Brix'}, ${esc(short(last.date))}`) : ''}${abv != null && !latest(rs, 'abv') ? tile(abv.toFixed(1) + '%', 'Alcohol, estimated') : ''}${one('abv', 'Alcohol %', 1)}${one('temp', '°F', 0)}${one('ph', 'pH')}${one('ta', 'TA g/L')}${one('fso2', 'Free SO2 ppm', 0)}${one('tso2', 'Total SO2 ppm', 0)}${one('va', 'VA g/L')}${one('malic', 'Malic g/L')}${one('lactic', 'Lactic g/L')}${one('rs', 'Sugar left g/L', 1)}${one('yan', 'YAN mg/L', 0)}${one('ntu', 'Turbidity NTU', 1)}</div>${rs.length ? '' : '<p class="muted small">No readings yet.</p>'}</section>
        <section class="card"><div class="row"><h3 style="flex:1">History</h3>${recs.length ? '<button class="btn small" data-csv>Download</button>' : ''}</div><ul class="cl-hist">${recs.map(r => `<li><button data-rec="${esc(r.id)}"><time>${esc(short(r.record_date))}${tOf(r) ? '<br>' + esc(clock(tOf(r))) : ''}</time><span class="x"><b>${esc(r.title)}</b>${r.body ? `<br><span class="muted small">${esc(r.body.split('\n').filter(l => !l.startsWith('Time: ')).join(' · ').slice(0, 160))}</span>` : ''}</span></button></li>`).join('') || '<li class="muted small" style="padding:12px 0">Nothing logged yet.</li>'}</ul></section></div></div>
      <section class="card" id="calcs" style="margin-top:18px"></section>`;
    all('[data-u]').forEach(b => b.onclick = () => { view.unit = b.dataset.u; ls.set('unit', view.unit); draw(); });
    q('[data-edit]')?.addEventListener('click', () => lotForm(lot)); q('[data-read]')?.addEventListener('click', () => readingForm(lot)); q('[data-blend]')?.addEventListener('click', () => blendForm(lot));
    all('[data-act]').forEach(b => b.onclick = () => actionForm(lot, b.dataset.act)); q('[data-csv]')?.addEventListener('click', () => csv(lot, recs));
    all('[data-rec]').forEach(b => b.onclick = () => { const r = recs.find(x => x.id === b.dataset.rec), a = r.tags?.find(t => t.startsWith('act-'))?.slice(4); if (r.kind === 'harvest') openPick(r.id); else if (ctx.canEdit() && r.tags?.includes('reading')) readingForm(lot, r); else if (ctx.canEdit() && ACT[a]) actionForm(lot, a, r); else ctx.openRecord(r); });
    curve(lot, rs); calcs(q('#calcs'), lot, rs);
  }
  const clock = t => new Date('2000-01-01T' + t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const quick = l => ({ crush: ['yeast', 'so2', 'nutrient', 'punch', 'acid', 'press'], soak: ['punch', 'yeast', 'so2', 'nutrient', 'temp', 'acid'], settle: ['rack', 'yeast', 'nutrient', 'enzyme', 'so2', 'temp'], ferment: l.color === 'red' ? ['punch', 'pump', 'nutrient', 'temp', 'press', 'yeast'] : ['nutrient', 'temp', 'rack', 'yeast', 'so2', 'fining'], press: l.color === 'red' ? ['mlb', 'rack', 'so2', 'top', 'oak', 'temp'] : ['so2', 'rack', 'yeast', 'nutrient', 'enzyme', 'temp'], mlf: ['top', 'rack', 'so2', 'temp', 'oak', 'mlb'], aging: ['top', 'rack', 'so2', 'oak', 'fining', 'bottle'], bottled: ['other', 'bottle'] }[l.stage] || ['punch', 'yeast', 'so2', 'rack', 'press', 'other']);

  // ---------- the ferment chart: two panels on one time axis
  function curve(lot, rs) {
    const box = q('#curve'); if (!box) return;
    const U = view.unit, pts = rs.filter(r => r.brix != null), T = rs.filter(r => r.temp != null);
    const f0 = lot.dates.ferment || lot.dates.crush, first = pts[0]; let pred = null;
    if (sim?.simulateFerment && f0 && first && Math.max(...pts.map(p => p.brix)) > 5) try { const y = latest(rs, 'yan'); pred = sim.simulateFerment({ brix: Math.max(...pts.map(p => p.brix)), color: lot.color, tempF: latest(rs.filter(r => r.date >= f0), 'temp')?.temp ?? (lot.color === 'red' ? 78 : 62), yan: y?.yan, yeast: lot.yeast, start: f0, readings: rs.filter(r => r.date >= f0 && r.brix != null).map(r => ({ date: r.date, brix: r.brix, sg: r.sg, tempF: r.temp })) }); } catch { pred = null; }
    if (!first) { box.innerHTML = `<p class="muted small">Add a Brix or gravity reading and the curve starts here.</p>`; return; }
    const pd = (pred?.days || []).filter((d, i) => Number.isFinite(d.brix) && i <= 45 && (!pred.dryDate || at(d.date) <= at(pred.dryDate) + 3 * DAY)), fermEnd = pd.length ? at(pd.at(-1).date) : at(f0) + 21 * DAY, inF = pts.filter(p => p.t <= fermEnd + 3 * DAY).length;
    const canZoom = pts.at(-1).t > fermEnd + 10 * DAY, range = view.range || (canZoom && inF < 3 && pts.length > inF ? 'all' : 'ferment');
    let t0 = Math.min(first.t, at(f0)) - DAY / 2, t1 = Math.max(range === 'all' || !canZoom ? pts.at(-1).t : 0, range === 'all' && !pd.length ? 0 : fermEnd, t0 + 5 * DAY) + DAY / 2;
    const W = Math.max(280, box.clientWidth), L = 40, R = 12, h1 = 170, h2 = T.length ? 90 : 0, top1 = 24, top2 = top1 + h1 + 34, Ht = top1 + h1 + (h2 ? 34 + h2 : 0) + 26, x = t => L + (t - t0) / (t1 - t0) * (W - L - R);
    const vis = p => p.t >= t0 && p.t <= t1, val = p => U === 'sg' ? p.sg ?? calc.brixToSg(p.brix) : p.brix, P = pts.filter(vis), D1 = pd.map(d => ({ ...d, t: at(d.date) })).filter(vis);
    const vs = [...P, ...D1].map(val), lo = U === 'sg' ? Math.min(.99, ...vs) : Math.min(-2, ...vs), hi = U === 'sg' ? Math.max(1.02, ...vs) * 1.002 : Math.max(5, ...vs) * 1.06, y = v => top1 + h1 * (1 - (v - lo) / (hi - lo));
    const tv = T.filter(vis).map(p => p.temp), tl = Math.min(50, ...tv) - 3, th = Math.max(75, ...tv) + 3, y2 = v => top2 + h2 * (1 - (v - tl) / (th - tl));
    const path = (l, fy, g) => l.map((p, i) => (i && p.t - l[i - 1].t < 10 * DAY ? 'L' : 'M') + x(p.t).toFixed(1) + ' ' + fy(g(p)).toFixed(1)).join(''), tk = U === 'sg' ? [1, 1.04, 1.08, 1.12] : [0, 10, 20, 30], n = Math.max(3, Math.floor(W / 110)), days = Array.from({ length: n }, (_, i) => t0 + (i + .5) / n * (t1 - t0));
    const line = (l, fy, g, c) => l.map(p => `<circle class="pt" cx="${x(p.t).toFixed(1)}" cy="${fy(g(p)).toFixed(1)}" r="5" fill="var(${c})"/>`).join('');
    const lim = lot.color === 'red' ? 90 : 65;
    box.innerHTML = `${pred ? `<p class="small" style="margin:8px 0">${pts.at(-1).brix <= 0 ? '' : pred.dryDate ? (at(pred.dryDate) - pts.at(-1).t > 25 * DAY ? `At this pace it would not be dry until about <b>${esc(fmtDate(pred.dryDate))}</b>. ` : `Likely dry around <b>${esc(fmtDate(pred.dryDate))}</b>. `) : ''}${esc(pts.at(-1).brix <= 0 ? '' : pred.note || '')}</p>` : ''}<div class="row" style="margin-top:8px"><div class="cl-key" style="flex:1"><span><i></i>Your readings</span>${D1.length ? '<span><i class="d"></i>Expected</span>' : ''}</div>${canZoom ? `<div class="cl-seg mini" role="group" aria-label="Time shown"><button data-r="ferment" aria-pressed="${range === 'ferment'}">Ferment</button><button data-r="all" aria-pressed="${range === 'all'}">All</button></div>` : ''}</div>
      <div class="cl-chart"><svg viewBox="0 0 ${W} ${Ht}" height="${Ht}" role="img" tabindex="0" aria-label="${U === 'sg' ? 'Gravity' : 'Brix'} over time, from ${esc(rd(val(first), 3))} to ${esc(rd(val(pts.at(-1)), 3))}. The numbers are in the table below.">
        <text class="ttl" x="0" y="13">${U === 'sg' ? 'Specific gravity' : 'Brix'}</text>${tk.filter(v => v >= lo && v <= hi).map(v => `<line class="g" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${U === 'sg' ? v.toFixed(2) : v}</text>`).join('')}
        ${D1.length ? `<path class="ln pd" stroke="var(--cl-line)" d="${path(D1, y, val)}"/>` : ''}${P.length > 1 ? `<path class="ln" stroke="var(--cl-line)" d="${path(P, y, val)}"/>` : ''}${line(P, y, val, '--cl-line')}
        ${h2 ? `<text class="ttl" x="0" y="${top2 - 11}">Temperature, °F</text>${[lim, 50, 70].filter((v, i, a) => v > tl && v < th && a.indexOf(v) === i && (i === 0 || Math.abs(v - lim) > 8)).map(v => `<line class="g" x1="${L}" x2="${W - R}" y1="${y2(v)}" y2="${y2(v)}" ${v === lim ? 'style="stroke:var(--amber)"' : ''}/><text x="${L - 6}" y="${y2(v) + 4}" text-anchor="end">${v}</text>${v === lim ? `<text x="${W - R}" y="${y2(v) - 5}" text-anchor="end">Too hot above ${v}</text>` : ''}`).join('')}<path class="ln" stroke="var(--cl-temp)" d="${path(T.filter(vis), y2, p => p.temp)}"/>${line(T.filter(vis), y2, p => p.temp, '--cl-temp')}` : ''}
        ${days.map(t => `<text x="${x(t)}" y="${Ht - 6}" text-anchor="middle">${esc(new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))}</text>`).join('')}<line class="cross" y1="${top1}" y2="${Ht - 24}" hidden style="display:none"/></svg><div class="cl-tip" hidden></div></div>
      <details><summary>See the numbers</summary><div class="scroll"><table><thead><tr><th>Date</th><th class="n">Brix</th><th class="n">Gravity</th><th class="n">°F</th><th class="n">pH</th><th class="n">TA</th><th class="n">Free SO2</th></tr></thead><tbody>${[...rs].reverse().map(r => `<tr><td>${esc(short(r.date))}${r.time ? ' ' + esc(clock(r.time)) : ''}</td>${[r.brix, r.sg?.toFixed(3), r.temp, r.ph, r.ta, r.fso2].map(v => `<td class="n">${esc(v ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;
    all('[data-r]', box).forEach(b => b.onclick = () => { view.range = b.dataset.r; curve(lot, rs); });
    const svg = q('svg', box), tip = q('.cl-tip', box), cr = q('.cross', box), marks = [...new Map([...D1.map(d => [d.t, { t: d.t, e: val(d) }]), ...rs.filter(vis).map(r => [r.t, { t: r.t, r }])]).values()].sort((a, b) => a.t - b.t); let idx = -1;
    const near = t => marks.reduce((a, m, i) => Math.abs(m.t - t) < Math.abs(marks[a].t - t) ? i : a, 0), fmt = v => U === 'sg' ? v.toFixed(3) : rd(v) + ' Brix';
    const show = i => { idx = clamp(i, 0, marks.length - 1); const m = marks[idx]; if (!m) return; const px = x(m.t); cr.style.display = ''; cr.setAttribute('x1', px); cr.setAttribute('x2', px); tip.hidden = false; tip.textContent = ''; const add = (s, b) => { const d = document.createElement(b ? 'b' : 'div'); d.textContent = s; d.style.display = 'block'; tip.append(d); };
      const e = m.e ?? D1.filter(d => Math.abs(d.t - m.t) < DAY / 1.9).map(val)[0]; if (m.r?.brix != null) add(fmt(val(m.r)), 1); if (m.r?.temp != null) add(m.r.temp + '°F', 1); if (e != null) add('Expected ' + fmt(e)); add(new Date(m.t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + (m.r?.time ? ', ' + clock(m.r.time) : '')); tip.style.left = clamp(px + 10, 0, W - 150) + 'px'; };
    const hide = () => { tip.hidden = true; cr.style.display = 'none'; };
    svg.onpointermove = svg.onpointerdown = e => { const r = svg.getBoundingClientRect(); show(near(t0 + ((e.clientX - r.left) * W / r.width - L) / (W - L - R) * (t1 - t0))); }; svg.onpointerleave = hide; svg.onblur = hide; svg.onfocus = () => svg.matches(':focus-visible') && show(marks.length - 1);
    svg.onkeydown = e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); show(idx + (e.key === 'ArrowLeft' ? -1 : 1)); } };
  }

  // ---------- dialogs
  function form(title, html, { save = 'Save', del, onSave }) {
    dlg.innerHTML = `<form class="cl-f"><div class="dh"><h3 style="flex:1">${esc(title)}</h3><button type="button" class="btn small" data-c>Cancel</button></div><div class="db">${html}<p class="muted small" data-msg role="status"></p></div><div class="df">${del ? '<button type="button" class="btn danger" data-d>Delete</button><span class="spacer"></span>' : ''}<button class="btn primary" data-s>${esc(save)}</button></div></form>`;
    dlg.showModal(); q('[data-c]', dlg).onclick = () => dlg.close(); if (del) q('[data-d]', dlg).onclick = del;
    q('form', dlg).onsubmit = async e => { e.preventDefault(); const b = q('[data-s]', dlg), m = q('[data-msg]', dlg); b.disabled = true; try { const err = await onSave(); if (err) { m.textContent = err; b.disabled = false; return; } dlg.close(); await reload(); } catch (x) { m.textContent = 'Could not save: ' + x.message; b.disabled = false; } };
  }
  const nowT = () => { const d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  const when = (r, f) => `<div class="f2"><div><label for="w-d">Date</label><input type="date" id="w-d" required value="${esc(r?.record_date || today)}"></div><div><label for="w-t">Time</label><input type="time" id="w-t" value="${esc(r ? f?.Time || '' : nowT())}"></div></div>`;
  const remove = r => () => ctx.confirmDialog(`Delete “${r.title}”? This can't be undone. The lot's volume and stage stay as they are.`, 'Delete', async () => { await store.deleteRecord(r); toast('Deleted'); await reload(); });
  const G = id => q('#' + id, dlg)?.value.trim() ?? '';

  function readingForm(lot, rec) {
    const cur = rec ? lotReadings([rec], D.byRec)[0] || {} : {}, raw = new Set((D.byRec[rec?.id] || []).map(m => ALIAS[m.metric])), f = unpack(rec?.body, ['Time', 'Color', 'Smell and taste', 'Hydrometer']), ferm = ['crush', 'soak', 'settle', 'ferment', 'press'].includes(lot.stage), main = ferm ? ['brix', 'sg', 'temp', ...(lot.color === 'red' ? ['cap'] : [])] : ['sg', 'temp', 'ph', 'ta', 'fso2'];
    const inp = r => `<div><label for="r-${r.k}">${r.label}${r.unit ? `, ${r.unit}` : ''}</label><input id="r-${r.k}" type="number" inputmode="decimal" step="any" value="${esc(raw.has(r.k) ? cur[r.k] : '')}"></div>`, rest = READ.filter(r => !main.includes(r.k)), open = rest.some(r => raw.has(r.k));
    form(rec ? 'Edit reading' : `Reading for ${lot.name}`, `${when(rec, f)}<div class="cl-fields">${READ.filter(r => main.includes(r.k)).map(inp).join('')}</div><p class="small" data-live></p>
      ${rec ? '' : `<label for="r-cal">Hydrometer correction</label><select id="r-cal">${[['', 'None, use the reading as it is'], ['60', 'Correct it, hydrometer set for 60°F'], ['68', 'Correct it, hydrometer set for 68°F']].map(([v, l]) => `<option value="${v}"${ls.get('cal', '') === v ? ' selected' : ''}>${l}</option>`).join('')}</select>`}
      <details ${open ? 'open' : ''} class="cl"><summary>Lab numbers</summary><div class="cl-fields">${rest.map(inp).join('')}</div></details>
      <label for="r-tst">Smell and taste</label><input id="r-tst" value="${esc(f['Smell and taste'] || '')}" placeholder="Clean, fruity, any off smells"><label for="r-col">Color and clarity</label><input id="r-col" value="${esc(f.Color || '')}"><label for="r-n">Notes</label><textarea id="r-n" style="min-height:64px">${esc(f._notes || '')}</textarea>`, {
      del: rec && remove(rec), save: 'Save reading', onSave: async () => {
        const M = [], date = G('w-d'), cal = G('r-cal'), t = num(G('r-temp')); let hyd = f.Hydrometer || ''; if (!rec) ls.set('cal', cal);
        for (const r of READ) { let v = num(G('r-' + r.k)); if (v == null) continue; if (r.k === 'sg') { if (v > 900) v /= 1000; if (v < .97 || v > 1.2) return 'Gravity is usually between 0.990 and 1.120. Check that number.'; if (cal && t != null) { hyd = `read ${v.toFixed(3)} at ${t}°F, corrected`; v = rd(calc.correctSg(v, t, +cal), 4); } } if (r.k === 'ph' && (v < 2.5 || v > 5)) return 'pH is usually between 2.9 and 4.2. Check that number.'; if (r.k === 'brix' && (v < -5 || v > 45)) return 'Check the Brix number.'; if ((r.k === 'temp' || r.k === 'cap') && (v < 25 || v > 120)) return 'Temperature should be in °F. Check that number.'; M.push({ metric: r.metric, value: v, unit: r.unit, category: 'cellar' }); }
        const tst = G('r-tst'), col = G('r-col'), n = G('r-n'); if (!M.length && !tst && !col && !n) return 'Type at least one number or note.'; if (rec && !M.length && raw.size) return 'Keep at least one number, or delete this reading instead.';
        const say = M.slice(0, 3).map(m => `${m.metric.replace('Ferment ', '').replace('Must t', 'T').replace('Specific gravity', 'gravity')} ${m.metric === 'Specific gravity' ? m.value.toFixed(3) : m.value}${m.unit === '°F' ? '°F' : ''}`).join(', ');
        await saveRec({ ...(rec ? { id: rec.id, created_at: rec.created_at } : {}), kind: 'lab', record_date: date, block_id: lot.block_id || null, title: `${lot.name}: ${say || 'tasting note'}`, body: pack({ Time: G('w-t'), Hydrometer: hyd, 'Smell and taste': tst, Color: col }, n), tags: ['cellar', 'lot-' + lot.id, 'reading'], measurements: M }); toast('Reading saved');
      } });
    const live = () => { const b = num(G('r-brix')), s = num(G('r-sg')), out = []; if (b != null && s == null) out.push(`${rd(b)} Brix is a gravity of ${calc.brixToSg(b).toFixed(3)}.`); if (s != null && b == null && s < 1.2 && s > .97) out.push(`That is ${rd(calc.sgToBrix(s))} Brix.`); const st = lotReadings(recsOf(lot), D.byRec).find(r => r.brix != null), now = s ?? (b != null ? calc.brixToSg(b) : null); if (st && now && now > .97 && now < 1.2 && st.sg > now) out.push(`About ${calc.abvFromSg(st.sg, now).toFixed(1)}% alcohol so far.`); q('[data-live]', dlg).textContent = out.join(' '); };
    q('form', dlg).oninput = live; live(); q('#r-' + main[0], dlg)?.focus();
  }

  function actionForm(lot, id, rec) {
    const A = ACT[id], f = unpack(rec?.body, ['Time', ...A.fields.map(x => x[0])]), ms = lotReadings(recsOf(lot), D.byRec), key = (s) => 'a-' + slug(s);
    const field = ([k, type, opt]) => { const v = f[k] ?? '', i = key(k), lab = `<label for="${i}">${k}${type === 'num' && opt ? `, ${opt}` : ''}</label>`;
      if (type === 'num') return `<div>${lab}<input id="${i}" type="number" inputmode="decimal" step="any" min="0" value="${esc(num(v) ?? '')}"></div>`;
      if (type === 'select') return `<div>${lab}<select id="${i}">${opt.map(o => `<option${o === v ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select></div>`;
      if (type === 'amt') { const [n, u] = splitAmt(v); return `<div>${lab}<div class="cl-amt"><input id="${i}" type="number" inputmode="decimal" step="any" min="0" value="${esc(n ?? '')}"><select id="${i}-u" aria-label="Unit">${opt.map(o => `<option${o === u ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select></div></div>`; }
      return `<div>${lab}<input id="${i}" value="${esc(v)}" ${opt ? `list="${i}-l"` : ''} autocomplete="off">${opt ? `<datalist id="${i}-l">${opt.map(o => `<option value="${esc(o)}">`).join('')}</datalist>` : ''}</div>`; };
    form(rec ? `Edit: ${A.label}` : `${A.label} for ${lot.name}`, `${when(rec, f)}<div class="cl-fields" style="grid-template-columns:repeat(auto-fill,minmax(min(100%,210px),1fr))">${A.fields.map(field).join('')}</div>${id === 'so2' ? '<div class="cl-calc" data-so2></div>' : ''}${id === 'press' || A.lot === moved ? '<p class="muted small">Filling in the volume or vessel updates the lot.</p>' : ''}${id === 'mlb' ? '<p class="muted small">Skip SO2 while the bacteria work, and keep it at 64 to 72°F.</p>' : ''}<label for="a-notes">Notes</label><textarea id="a-notes" style="min-height:64px">${esc(f._notes || '')}</textarea>`, {
      del: rec && remove(rec), onSave: async () => {
        const v = {}; for (const [k, t, o] of A.fields) { const x = G(key(k)); if (x === '') continue; v[k] = t === 'amt' ? `${x} ${G(key(k) + '-u')}` : t === 'num' && o ? `${x} ${o}` : x; }
        const n = G('a-notes'); if (id === 'other' && !v.What && !n) return 'Say what you did.'; const date = G('w-d');
        const bits = [v.Product, v.Amount, v.What, v['New vessel'] && 'into ' + v['New vessel'], v['New temperature'] && 'to ' + v['New temperature'], v.Bottles && v.Bottles + ' bottles', v.Minutes, v.Times && v.Times + ' times'].filter(Boolean).slice(0, 2).join(', ');
        await saveRec({ ...(rec ? { id: rec.id, created_at: rec.created_at } : {}), kind: 'work', record_date: date, block_id: lot.block_id || null, title: `${lot.name}: ${id === 'other' ? '' : A.label}${bits ? (id === 'other' ? '' : ', ') + bits : ''}`.replace(/: $/, ''), body: pack({ Time: G('w-t'), ...v }, n), tags: ['cellar', 'lot-' + lot.id, 'act-' + id], measurements: (A.m?.(v, lot) || []).map(([metric, value, unit]) => ({ metric, value, unit, category: 'cellar' })) });
        const newer = recsOf(lot).some(r => r.id !== rec?.id && r.record_date > date && r.tags?.some(t => /^act-(rack|top|press|water|filter|bottle)$/.test(t)));
        if (A.lot && !(rec && newer)) { const l = structuredClone(lot); A.lot(l, v, date); await saveLot(l); } toast('Saved');
      } });
    if (id === 'so2') so2Box(q('[data-so2]', dlg), lot, ms, (n, u) => { q('#a-amount', dlg).value = n; q('#a-amount-u', dlg).value = u; });
  }

  function so2Box(box, lot, rs = [], use) {
    const k = use ? 'd' : 's';   // the same box can be on the page and in a dialog
    const ph = latest(rs, 'ph'), fs = latest(rs, 'fso2'), white = lot?.color !== 'red';
    box.innerHTML = `<b>How much to add</b><div class="cl-fields"><div><label for="${k}-v">Volume, gal</label><input id="${k}-v" type="number" step="any" inputmode="decimal" value="${esc(lot?.volume_gal ?? '')}"></div><div><label for="${k}-p">pH</label><input id="${k}-p" type="number" step="any" inputmode="decimal" value="${esc(ph?.ph ?? '')}"></div><div><label for="${k}-f">Free SO2 now, ppm</label><input id="${k}-f" type="number" step="any" inputmode="decimal" value="${esc(fs?.fso2 ?? '')}" placeholder="0 if unknown"></div><div><label for="${k}-m">Protection level</label><select id="${k}-m"><option value=".5"${white ? '' : ' selected'}>Red, 0.5 molecular</option><option value=".8"${white ? ' selected' : ''}>White, 0.8 molecular</option></select></div></div><output></output><p class="muted small">Some of what you add binds and stops protecting the wine, so test again after a day or two.</p>`;
    const g = i => num(q(i, box).value), run = () => { const v = g('#' + k + '-v'), p = g('#' + k + '-p'), o = q('output', box); if (!v || !p) { o.textContent = 'Fill in the volume and pH.'; return; } if (p < 2.8 || p > 4.5) { o.textContent = 'Check the pH.'; return; } const need = calc.freeNeeded(p, g('#' + k + '-m')), add = Math.max(0, need - (g('#' + k + '-f') || 0)), kb = calc.so2(add, v), tb = Math.round(kb.tablets * 4) / 4;
      o.textContent = add < 1 ? `It has enough. This wine wants about ${rd(need, 0)} ppm free.` : `Wants about ${rd(need, 0)} ppm free, so add ${rd(add, 0)} ppm: ${rd(kb.grams, kb.grams < 10 ? 2 : 0)} g of potassium metabisulfite, or about ${tb} Campden ${tb === 1 ? 'tablet' : 'tablets'}, crushed.${need > 50 ? ' That is a high dose because the pH is high. Lowering the pH with tartaric acid first would need less.' : ''}`;
      if (use && add >= 1) { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn small'; b.textContent = 'Use ' + rd(kb.grams, 2) + ' g'; b.style.marginLeft = '8px'; b.onclick = () => use(rd(kb.grams, 2), 'g KMBS'); o.append(b); } };
    box.addEventListener('input', run); run();
  }

  function lotForm(lot) {
    const l = lot || { id: newId(), name: '', color: 'red', dates: { crush: today }, stage: 'crush', mlf: '', tags: [] }, inp = (k, label, v, t = 'text', x = '') => `<div><label for="l-${k}">${label}</label><input id="l-${k}" type="${t}" ${t === 'number' ? 'step="any" min="0" inputmode="decimal"' : ''} value="${esc(v ?? '')}" ${x}></div>`, sel = (k, label, o, v) => `<div><label for="l-${k}">${label}</label><select id="l-${k}">${o.map(([a, b]) => `<option value="${esc(a)}"${a === (v ?? '') ? ' selected' : ''}>${esc(b)}</option>`).join('')}</select></div>`;
    form(lot ? 'Edit wine' : 'Start a new wine', `${inp('name', 'Name', l.name, 'text', `required placeholder="${today.slice(0, 4)} Sangiovese"`)}<div class="cl-fields">${sel('color', 'Style', COLORS, l.color)}${sel('block', 'Block', [['', 'None or several'], ...S.blocks.map(b => [b.id, bLabel(b)])], l.block_id || '')}${sel('stage', 'Stage now', Object.entries(STAGES), l.stage)}${sel('mlf', 'Malolactic', [['', 'Not started'], ['going', 'Under way'], ['done', 'Finished'], ['skip', 'Skipping it']], l.mlf)}${inp('volume_gal', 'Volume, gal', l.volume_gal, 'number')}${inp('capacity_gal', 'Vessel holds, gal', l.capacity_gal, 'number')}${inp('must_gal', 'Must at crush, gal', l.must_gal, 'number')}${inp('vessel', 'Vessel', l.vessel, 'text', 'placeholder="6 gal carboy"')}${inp('yeast', 'Yeast', l.yeast)}</div>
      <details class="cl" ${lot ? 'open' : ''}><summary>Dates</summary><div class="cl-fields">${Object.entries(STAGES).map(([k, n]) => inp('d-' + k, n, l.dates[k], 'date')).join('')}</div></details><label for="l-notes">Notes</label><textarea id="l-notes" style="min-height:64px">${esc(l.notes || '')}</textarea>`, {
      del: lot && (() => ctx.confirmDialog(`Delete “${lot.name}”? Its readings stay in the Log.`, 'Delete', async () => { await store.saveDoc('lot-' + lot.id, null); view.lot = null; toast('Deleted'); await reload(); })), onSave: async () => {
        const n = structuredClone(l); for (const k of ['name', 'color', 'stage', 'mlf', 'vessel', 'yeast', 'notes']) n[k] = G('l-' + k); if (!n.name) return 'Give it a name.'; n.block_id = G('l-block') || null; for (const k of ['volume_gal', 'capacity_gal', 'must_gal']) n[k] = num(G('l-' + k));
        n.dates = Object.fromEntries(Object.keys(STAGES).map(k => [k, G('l-d-' + k)]).filter(x => x[1])); if (!stagesFor(n.color).includes(n.stage)) return `${STAGES[n.stage]} is not a step for this style. Pick another stage.`; n.vintage = n.dates.crush?.slice(0, 4) || n.vintage; if (JSON.stringify(n.dates) !== JSON.stringify(l.dates)) n.estimated = false; await saveLot(n); view.lot = n.id; view.tab = 'wine'; toast('Saved');
      } });
  }
  function blendForm(lot) {
    const others = D.lots.filter(l => l.id !== lot.id && l.stage !== 'bottled');
    form(`Move some of ${lot.name}`, `<p>Move wine into another lot to blend, or into a new lot to split it.</p><label for="b-to">Into</label><select id="b-to"><option value="">A new lot</option>${others.map(l => `<option value="${esc(l.id)}">${esc(l.name)}${l.volume_gal != null ? ` (${rd(l.volume_gal, 2)} gal)` : ''}</option>`).join('')}</select><div data-nw><label for="b-n">Name of the new lot</label><input id="b-n" value="${esc(lot.name)} B"></div><div class="f2"><div><label for="b-g">Gallons to move</label><input id="b-g" type="number" step="any" min="0" inputmode="decimal" required></div><div><label for="b-v">Vessel it goes in</label><input id="b-v"></div></div>`, { save: 'Move it', onSave: async () => {
      const g = num(G('b-g')), to = G('b-to'); if (!g) return 'How many gallons?'; if (lot.volume_gal != null && g > lot.volume_gal + .001) return `This lot has only ${rd(lot.volume_gal, 2)} gallons.`; if (!to && !G('b-n')) return 'Name the new lot.';
      const src = structuredClone(lot), dst = to ? structuredClone(D.lots.find(l => l.id === to)) : { ...structuredClone(lot), id: newId(), name: G('b-n'), volume_gal: 0, capacity_gal: null, must_gal: null, vessel: '', tags: [], parents: [], bottles: null };
      if (to && !dst.parents?.length && dst.volume_gal) dst.parents = [{ lot: dst.id, name: dst.name + ' before blending', gal: dst.volume_gal }];
      dst.parents = [...(dst.parents || []).map(p => p.lot === dst.id ? { ...p, lot: null } : p), { lot: lot.id, name: lot.name, gal: g }]; dst.volume_gal = rd((dst.volume_gal || 0) + g, 3); if (G('b-v')) dst.vessel = G('b-v'); if (src.volume_gal != null) src.volume_gal = rd(src.volume_gal - g, 3); if (to && dst.block_id !== src.block_id) dst.block_id = null;
      await saveLot(dst); await saveLot(src);
      await saveRec({ kind: 'work', record_date: today, block_id: lot.block_id || null, title: `${to ? 'Blended' : 'Split'}: ${rd(g, 2)} gal of ${lot.name} into ${dst.name}`, body: pack({ Time: nowT() }), tags: ['cellar', 'lot-' + lot.id, 'lot-' + dst.id, to ? 'blend' : 'split'], measurements: [] }); toast('Moved'); } });
    q('#b-to', dlg).onchange = e => q('[data-nw]', dlg).hidden = !!e.target.value;
  }

  // ---------- calculators
  function calcs(box, lot, rs = []) {
    if (!box) return; const b0 = rs.find(r => r.brix != null), bl = latest(rs, 'brix'), vol = lot?.volume_gal ?? '', i = (k, l, v = '') => `<div><label for="k-${k}">${l}</label><input id="k-${k}" type="number" step="any" inputmode="decimal" value="${esc(v ?? '')}"></div>`;
    const C = [
      ['alc', 'Alcohol', i('os', 'Starting gravity', b0?.sg) + i('ns', 'Gravity now', bl && bl !== b0 ? bl.sg : ''), g => g('os') && g('ns') ? `${calc.abvFromSg(g('os'), g('ns')).toFixed(1)}% alcohol so far. Fully dry it would end near ${calc.abvFromSg(g('os'), .994).toFixed(1)}%.` : ''],
      ['hyd', 'Correct a hydrometer', i('hr', 'Reading') + i('ht', 'Wine temperature, °F') + i('hc', 'Hydrometer set for, °F', 60), g => g('hr') && g('ht') && g('hc') ? (s => `True gravity is ${s.toFixed(3)}, or ${rd(calc.sgToBrix(s))} Brix.`)(calc.correctSg(g('hr') > 900 ? g('hr') / 1000 : g('hr'), g('ht'), g('hc'))) : ''],
      ['sug', 'Brix and gravity', i('cb', 'Brix') + i('cs', 'or gravity'), g => g('cb') != null ? `Gravity ${calc.brixToSg(g('cb')).toFixed(3)}. Could reach about ${calc.abvFromBrix(g('cb')).toFixed(1)}% alcohol.` : g('cs') ? `${rd(calc.sgToBrix(g('cs')))} Brix.` : ''],
      ['acd', 'Add tartaric acid', i('av', 'Volume, gal', vol) + i('aa', 'Raise TA by, g/L', 1), g => g('av') && g('aa') ? `Add ${rd(calc.acidGrams(g('aa'), g('av')), 1)} g of tartaric acid. pH usually falls about 0.1 for each 1 g/L, but it varies, so add half, stir, and test.` : ''],
      ['cha', 'Add sugar', i('sv', 'Juice, gal', lot?.must_gal ?? vol) + i('s1', 'Brix now', b0?.brix) + i('s2', 'Brix you want'), g => g('sv') && g('s1') != null && g('s2') > g('s1') ? (x => `Add ${rd(x, 0)} g (${rd(x / 453.6, 1)} lb) of sugar. California does not allow added cane sugar in wine for sale, so this is for home wine.`)(calc.sugarGrams(g('s1'), g('s2'), g('sv'))) : ''],
      ['yan', 'Yeast food', i('nv', 'Juice, gal', lot?.must_gal ?? vol) + i('nb', 'Starting Brix', b0?.brix) + i('ny', 'YAN from the lab', latest(rs, 'yan')?.yan) + `<div><label for="k-nn">Yeast's need</label><select id="k-nn">${['low', 'medium', 'high'].map(n => `<option${n === needOf(lot?.yeast) ? ' selected' : ''}>${n}</option>`).join('')}</select></div>`, (g, s) => { if (!g('nb')) return ''; const t = calc.yanTarget(g('nb'), s('nn')); if (g('ny') == null) return `Aim for about ${rd(t, 0)} mg/L of YAN.`; const d = t - g('ny'); return d <= 0 ? `It has enough. The target is about ${rd(t, 0)} mg/L.` : `Short by about ${rd(d, 0)} mg/L.${g('nv') ? ` That would take ${rd(calc.dapGrams(d, g('nv')), 1)} g of DAP. A mixed nutrient such as Fermaid is gentler; follow its label for the dose.` : ''}`; }],
      ['vol', 'Gallons and liters', i('vg', 'Gallons') + i('vl', 'or liters'), g => { const G2 = g('vg') ?? (g('vl') != null ? g('vl') / GAL : null); return G2 == null ? '' : `${rd(G2, 2)} gal is ${rd(G2 * GAL, 2)} L, or ${Math.floor(G2 * GAL / .75)} bottles.`; }],
    ];
    box.innerHTML = `<h3>Calculators</h3><div class="cl-calcs">${[['so2', 'SO2'], ...C].map(c => `<details data-k="${c[0]}"><summary>${c[1]}</summary>${c[0] === 'so2' ? '<div class="cl-calc" style="margin:0 0 8px" data-sb></div>' : `<div class="cl-calc" style="margin:0 0 8px"><div class="cl-fields">${c[2]}</div><output></output></div>`}</details>`).join('')}</div>`;
    so2Box(q('[data-sb]', box), lot, rs);
    C.forEach(([k, , , fn]) => { const d = q(`[data-k="${k}"]`, box), run = () => { q('output', d).textContent = fn(n => num(q('#k-' + n, d).value), n => q('#k-' + n, d).value); }; d.oninput = run; run(); });
  }
  function csv(lot, recs) {
    const c = v => { let s = String(v ?? ''); if (/^[=+@\t]|^-\D/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }, rows = [['date', 'time', 'type', 'title', 'measurement', 'value', 'unit', 'notes']];
    [...recs].reverse().forEach(r => { const ms = D.byRec[r.id] || [], n = (r.body || '').split('\n').filter(l => !l.startsWith('Time: ')).join('; '); (ms.length ? ms : [{}]).forEach((m, i) => rows.push([r.record_date, tOf(r), r.kind, r.title, m.metric, m.value, m.unit, i ? '' : n])); });
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map(r => r.map(c).join(',')).join('\r\n')], { type: 'text/csv' })); a.download = slug(lot.name) + '.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  el.innerHTML = '<p class="muted">Loading…</p>';
  try { await load(); } catch (e) { el.innerHTML = `<div class="card">The cellar could not load: ${esc(e.message)}</div>`; return; }
  draw(); forecastCrop();
  let w = el.clientWidth, rz; const ro = new ResizeObserver(() => { if (Math.abs(el.clientWidth - w) < 8) return; w = el.clientWidth; clearTimeout(rz); rz = setTimeout(() => { const l = view.lot && D.lots.find(x => x.id === view.lot); if (l && !gone) curve(l, lotReadings(recsOf(l), D.byRec)); }, 150); }); ro.observe(el);
  return () => { gone = true; ro.disconnect(); el.classList.remove('cl'); };
}
