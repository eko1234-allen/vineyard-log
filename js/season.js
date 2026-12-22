// Season weather for the simulator: what has happened since November 1, the 16-day forecast, and
// about ten past years of daily weather at the vineyard (Open-Meteo, free, no key) for everything after that.
//
// "Typical" days are not flat averages. An average day has a little drizzle and no heat spikes, which hides
// exactly what grows mildew or burns fruit. So a typical stretch follows the long-term average temperature
// plus the ups, downs and storms of a real past year whose rain was close to normal.

const UNITS = 'temperature_unit=fahrenheit&precipitation_unit=inch&wind_speed_unit=mph';
const DAILY = 'temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_hours,relative_humidity_2m_mean,et0_fao_evapotranspiration,wind_speed_10m_max';
const KEY = 'vl-past-weather-v1', YEARS = 10;
const pad = n => String(n).padStart(2, '0');
const local = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const MS = 864e5;
const num = s => Math.round(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / MS);
const isoOf = n => new Date(n * MS).toISOString().slice(0, 10);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const CUM = [0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335];
const doy = s => CUM[+s.slice(5, 7) - 1] + +s.slice(8, 10) - 1;           // 0-365, Feb 29 always has a slot
const r1 = x => Math.round(x * 10) / 10, r2 = x => Math.round(x * 100) / 100;

export const SCENARIOS = [
  { id: 'expected', name: 'Typical year', note: 'Real weather so far and the 16-day forecast, then a normal year for this spot.' },
  { id: 'warm', name: 'Warmer', note: 'After the forecast ends, every day is 4°F warmer than normal.' },
  { id: 'cool', name: 'Cooler', note: 'After the forecast ends, every day is 4°F cooler than normal.' },
  { id: 'wet', name: 'Wet spring and fall', note: 'Bigger storms, with extra rain in April to June and again before harvest.' },
  { id: 'dry', name: 'Dry year', note: 'Less than half the normal rain, with drier air.' },
  { id: 'heatwave', name: 'Summer heat waves', note: 'Three six-day heat waves: mid-June, mid-July and early September.' },
  { id: 'coldspring', name: 'Cold, frosty spring', note: 'A chilly March and April with several frost nights after budbreak.' },
];

// ---- built-in North Coast valley climate, used when there is no connection
const HI = [58, 62, 66, 71, 77, 84, 89, 89, 86, 78, 66, 58], LO = [39, 41, 42, 44, 48, 51, 53, 53, 51, 47, 42, 38];
const RAIN = [8, 7.5, 5.5, 2.3, 1.2, .3, 0, .1, .3, 2, 5, 8], ETO = [1.3, 1.9, 3.4, 4.8, 6.1, 7, 7.4, 6.6, 5, 3.4, 1.8, 1.2];
const hash = s => { let x = 2166136261; for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619); x ^= x >>> 15; x = Math.imul(x, 2246822507); x ^= x >>> 13; return (x >>> 0) / 4294967296; };
function builtInDay(date) {
  const n = num(date), m = +date.slice(5, 7) - 1, f = (+date.slice(8, 10) - 15) / 30, o = (m + (f < 0 ? 11 : 1)) % 12, w = Math.abs(f), mix = a => a[m] * (1 - w) + a[o] * w;
  const wk = hash('w' + Math.floor(n / 5)) - .5, r = hash('d' + n), wet = hash('s' + Math.floor(n / 4)) < mix(RAIN) / 11;
  const precip = wet && r < .75 ? r2(-Math.log(1 - hash('r' + n) * .95) * mix(RAIN) / 11) : 0;
  const tmax = r1(mix(HI) + wk * 16 + (r - .5) * 6 - (precip ? 4 : 0)), tmin = r1(Math.min(tmax - 6, mix(LO) + wk * 5 + (precip ? 5 : 0) + (hash('n' + n) - .5) * 7));
  return { date, tmax, tmin, precip, hours: precip ? Math.min(20, Math.round(3 + precip * 9)) : 0, rh: Math.round((precip ? 90 : m > 3 && m < 10 ? 62 : 78) + (hash('h' + n) - .5) * 14),
    et0: r2(Math.max(.02, mix(ETO) / 30 * (precip ? .5 : 1) * (1 + wk * .4))), wind: r1(6 + r * 9 + (precip ? 6 : 0)) };
}

const fill = d => {   // services sometimes leave out a value; estimate it from the others
  d.precip ??= 0; d.hours ??= d.precip > 0 ? Math.min(20, Math.round(3 + d.precip * 9)) : 0;
  d.rh ??= d.precip > 0 ? 90 : +d.date.slice(5, 7) > 4 && +d.date.slice(5, 7) < 11 ? 62 : 78;
  d.et0 ??= r2(ETO[+d.date.slice(5, 7) - 1] / 30); d.wind ??= 7; return d;
};
const fromDaily = D => D.time.map((date, i) => ({ date, tmax: D.temperature_2m_max?.[i], tmin: D.temperature_2m_min?.[i], precip: D.precipitation_sum?.[i], hours: D.precipitation_hours?.[i],
  rh: D.relative_humidity_2m_mean?.[i], et0: D.et0_fao_evapotranspiration?.[i], wind: D.wind_speed_10m_max?.[i], ...(D.wind_gusts_10m_max ? { gust: D.wind_gusts_10m_max[i] } : {}) }))
  .filter(d => d.tmax != null && d.tmin != null).map(fill);

const BASIC = 'temperature_2m_max,temperature_2m_min,precipitation_sum';
const getJson = async url => {
  let r = await fetch(url);
  // If the service ever drops one of the extra daily values, ask again for just the basics; fill() estimates the rest
  if (r.status === 400 && url.includes('&daily=' + DAILY)) r = await fetch(url.replace(/&daily=[^&]*/, '&daily=' + BASIC));
  if (!r.ok) throw new Error('Weather service error ' + r.status); return r.json();
};
const F = ['tmax', 'tmin', 'precip', 'hours', 'rh', 'et0', 'wind'];
async function pastDays(q, today) {
  const place = q.match(/latitude=([^&]+)&longitude=([^&]+)/).slice(1).map(x => (+x).toFixed(3)).join(',');
  let c = null; try { c = JSON.parse(localStorage.getItem(KEY)); } catch { /* no storage here */ }
  const y = +today.slice(0, 4), start = `${y - YEARS}-01-01`;
  if (!(c && c.place === place && c.start === start && num(today) - num(c.end) < 30)) {
    const end = isoOf(num(today) - 6);
    const d = fromDaily((await getJson(`https://archive-api.open-meteo.com/v1/archive?${q}&start_date=${start}&end_date=${end}&daily=${DAILY}`)).daily);
    if (d.length < 400) throw new Error('Past weather is incomplete');
    c = { place, start, end: d.at(-1).date, dates: d.map(x => num(x.date) - num(start)), v: F.map(k => d.map(x => x[k])) };
    try { localStorage.setItem(KEY, JSON.stringify(c)); } catch { /* full or blocked: fetch again next time */ }
  }
  const s0 = num(c.start);
  return c.dates.map((n, i) => { const o = { date: isoOf(s0 + n) }; F.forEach((k, j) => o[k] = c.v[j][i]); return o; });
}

export async function loadSeason(lat, lon, tz = 'America/Los_Angeles') {
  const now = new Date(), today = local(now), from = `${now.getMonth() >= 10 ? now.getFullYear() : now.getFullYear() - 1}-11-01`;
  let offline = false, past = null, near = [];
  if (lat != null && lon != null && typeof fetch === 'function') {
    const q = `latitude=${lat}&longitude=${lon}&timezone=${encodeURIComponent(tz)}&${UNITS}`;
    const [f, a] = await Promise.allSettled([
      getJson(`https://api.open-meteo.com/v1/forecast?${q}&past_days=14&forecast_days=16&daily=${DAILY},wind_gusts_10m_max&hourly=temperature_2m,relative_humidity_2m,precipitation`),
      pastDays(q, today)]);
    if (f.status === 'fulfilled') {
      near = fromDaily(f.value.daily); const by = Object.fromEntries(near.map(d => [d.date, d])), H = f.value.hourly;
      H?.time?.forEach((t, i) => { const d = by[t.slice(0, 10)]; if (d && H.temperature_2m[i] != null) (d.hourly ||= []).push({ t: H.temperature_2m[i], rh: H.relative_humidity_2m?.[i], p: H.precipitation?.[i] || 0 }); });
      near.forEach(d => { if (d.hourly && d.hourly.length < 20) delete d.hourly; });
    } else offline = true;
    if (a.status === 'fulfilled') past = a.value; else offline = true;
  } else offline = true;
  return makeSeason({ today, from, near, past, offline });
}

// Also used by the tests, which have no network.
export function makeSeason({ today, from, near = [], past = null, offline = true }) {
  const y0 = +today.slice(0, 4) - YEARS;
  if (!past) { past = []; for (let n = num(y0 + '-01-01'); n <= num(today); n++) past.push(builtInDay(isoOf(n))); }
  const seen = new Map();
  past.forEach(d => { if (d.date >= from && d.date < today) seen.set(d.date, { ...d, src: 'observed' }); });
  near.forEach(d => { if (d.date >= from) seen.set(d.date, { ...d, src: d.date < today ? 'observed' : 'forecast' }); });
  const days = [...seen.values()].sort((a, b) => a.date < b.date ? -1 : 1);
  const pastYears = {}; past.forEach(d => (pastYears[d.date.slice(0, 4)] ||= []).push(d));
  for (const y of Object.keys(pastYears)) if (pastYears[y].length < 360) delete pastYears[y];   // the unfinished year only counts as this season's weather
  // normals: average by day of year, smoothed over about two weeks
  const sum = Array.from({ length: 366 }, () => ({ n: 0 }));
  Object.values(pastYears).flat().forEach(d => { const s = sum[doy(d.date)]; s.n++; F.forEach(k => s[k] = (s[k] || 0) + d[k]); });
  const normals = sum.map((_, i) => {
    const o = {}; let n = 0; F.forEach(k => o[k] = 0);
    for (let j = -8; j <= 8; j++) { const s = sum[(i + j + 366) % 366]; n += s.n; F.forEach(k => o[k] += s[k] || 0); }
    F.forEach(k => o[k] = r2(o[k] / n)); let m = 11; while (CUM[m] > i) m--;
    return { date: `${pad(m + 1)}-${pad(i - CUM[m] + 1)}`, ...o, src: 'typical' };
  });
  return { today, days, normals, pastYears, fetchedAt: new Date().toISOString(), offline };
}

// Past years ranked by how close their rain was to the middle; the first ones stand in for "typical".
function ranked(season) {
  if (season._rank) return season._rank;
  const ys = Object.keys(season.pastYears).sort(), tot = y => season.pastYears[y].reduce((s, d) => s + d.precip, 0), mid = ys.map(tot).sort((a, b) => a - b)[ys.length >> 1];
  const rank = ys.map(y => ({ y, off: Math.abs(tot(y) - mid), rain: tot(y) })).sort((a, b) => a.off - b.off);
  const mean = rank.reduce((s, r) => s + r.rain, 0) / rank.length;
  const info = rank.map(r => { const map = new Map(season.pastYears[r.y].map(d => [doy(d.date), d])); const bias = new Array(12).fill(0), cnt = new Array(12).fill(0);
    season.pastYears[r.y].forEach(d => { const m = +d.date.slice(5, 7) - 1, nn = season.normals[doy(d.date)]; bias[m] += (d.tmax + d.tmin - nn.tmax - nn.tmin) / 2; cnt[m]++; });
    return { y: r.y, map, bias: bias.map((b, i) => b / (cnt[i] || 1)), wet: clamp(mean / (r.rain || 1), .6, 1.6) }; });
  Object.defineProperty(season, '_rank', { value: info, enumerable: false }); return info;
}

const inSpan = (md, a, b) => md >= a && md <= b;
function bend(d, id) {
  const md = d.date.slice(5), n = num(d.date);
  if (id === 'warm') { d.tmax += 4; d.tmin += 4; d.et0 *= 1.08; }
  else if (id === 'cool') { d.tmax -= 4; d.tmin -= 4; d.et0 *= .92; }
  else if (id === 'wet') {
    d.precip *= 1.4; d.hours = Math.min(24, d.hours * 1.3); d.rh = Math.min(98, d.rh + 6); d.et0 *= .94;
    if ((inSpan(md, '04-05', '06-15') && n % 9 < 2) || (inSpan(md, '08-28', '10-31') && n % 10 < 2)) { d.precip = Math.max(d.precip, .55); d.hours = Math.max(d.hours, 12); d.rh = Math.max(d.rh, 90); d.tmax = Math.min(d.tmax, 68); d.tmin = Math.max(d.tmin, 52); }
  } else if (id === 'dry') { d.precip *= .42; d.hours *= .5; d.rh = Math.max(25, d.rh - 7); d.et0 *= 1.07; }
  else if (id === 'heatwave' && [['06-12', '06-17'], ['07-14', '07-19'], ['09-02', '09-07']].some(([a, b]) => inSpan(md, a, b))) { d.tmax = Math.max(d.tmax + 12, 103); d.tmin += 9; d.rh = Math.max(22, d.rh - 18); d.et0 *= 1.35; d.precip = 0; d.hours = 0; }
  else if (id === 'coldspring' && inSpan(md, '03-10', '05-05')) { d.tmax -= 6; d.tmin -= 5; if (inSpan(md, '03-28', '04-28') && n % 8 < 2) { d.tmin = Math.min(d.tmin, n % 16 < 8 ? 29 : 32); d.precip = 0; d.hours = 0; } }
  d.tmax = r1(d.tmax); d.tmin = r1(Math.min(d.tmin, d.tmax - 3)); d.precip = r2(d.precip); d.hours = Math.round(d.hours); d.rh = Math.round(d.rh); d.et0 = r2(d.et0); return d;
}

export function buildSeries(season, { from, to, scenario = 'expected' }) {
  const known = season._known || (Object.defineProperty(season, '_known', { value: new Map(season.days.map(d => [d.date, d])), enumerable: false }), season._known);
  const rank = ranked(season), out = [], base = +from.slice(0, 4);
  for (let n = num(from), end = num(to); n <= end; n++) {
    const date = isoOf(n), k = known.get(date); if (k) { out.push(k); continue; }
    if (date < season.today) { const p = season.pastYears[date.slice(0, 4)]?.find(d => d.date === date); if (p) { out.push({ ...p, src: 'observed' }); continue; } }
    const i = doy(date), N = season.normals[i], R = rank[Math.max(0, +date.slice(0, 4) - base - (+from.slice(5, 7) > 9 ? 1 : 0)) % Math.min(5, rank.length)], p = R.map.get(i) || R.map.get(i - 1) || N, b = R.bias[+date.slice(5, 7) - 1];
    out.push(bend({ date, tmax: p.tmax - b, tmin: p.tmin - b, precip: p.precip * R.wet, hours: p.hours, rh: p.rh, et0: p.et0, wind: p.wind, src: 'typical' }, scenario));
  }
  return out;
}

// The same season run with each past year's real weather after the forecast ends: shows the likely range.
export function ensemble(season, { from, to }) {
  const ys = Object.keys(season.pastYears).map(Number).sort(), base = buildSeries(season, { from, to }), fy = +to.slice(0, 4);
  const maps = Object.fromEntries(ys.map(y => [y, new Map(season.pastYears[y].map(d => [doy(d.date), d]))]));
  return ys.map((year, yi) => ({ year, days: base.map(d => {
    if (d.src !== 'typical') return d;
    const y = ys[(((yi + +d.date.slice(0, 4) - fy) % ys.length) + ys.length) % ys.length], i = doy(d.date), p = maps[y].get(i) || maps[y].get(i - 1);
    return p ? { ...p, date: d.date, src: 'replay' } : d; }) }));
}
