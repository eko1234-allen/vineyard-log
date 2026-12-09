// Turns weather into plain-language guidance for the vines.
//
// Guidance depends on: the forecast and recent days, the growth stage
// (estimated from a North Coast calendar unless you set an observed stage on a
// block), and vine age (from each block's planting year). So the advice moves
// from establishment care to crop decisions as the vineyard matures.
// Thresholds are rules of thumb in °F / inches; tune them as you learn the site.

export const T = {
  frostDormant: 20,   // dormant buds are hardy well below freezing
  frostGreen: 32,     // green shoots are damaged near 31-32°F
  frostWatch: 36,     // forecast air lows this cold can mean frost at vine height
  heatWatch: 95,
  heatSevere: 100,
  heavyRain: 1.0,     // inches in a day
  wind: 25,           // mph, shoot breakage before shoots are tied
  gddBase: 50,
};

export const STAGES = [
  ['dormant', 'Dormant', [11, 15], [3, 10]],
  ['budbreak', 'Budbreak', [3, 10], [4, 15]],
  ['shoot_growth', 'Shoot growth', [4, 15], [5, 20]],
  ['bloom', 'Bloom and fruit set', [5, 20], [6, 25]],
  ['berry_growth', 'Berry growth', [6, 25], [7, 25]],
  ['veraison', 'Veraison to ripening', [7, 25], [9, 1]],
  ['harvest', 'Harvest', [9, 1], [10, 31]],
  ['postharvest', 'Post-harvest', [10, 31], [11, 15]],
];
export const STAGE_NAME = Object.fromEntries(STAGES.map(s => [s[0], s[1]]));
const GREEN = new Set(['budbreak', 'shoot_growth', 'bloom', 'berry_growth', 'veraison', 'harvest']);

const md = d => (d.getMonth() + 1) * 100 + d.getDate();
export function calendarStage(d = new Date()) {
  const v = md(d);
  for (const [k, , s, e] of STAGES) {
    const a = s[0] * 100 + s[1], b = e[0] * 100 + e[1];
    if (a <= b ? (v >= a && v < b) : (v >= a || v < b)) return k;
  }
  return 'dormant';
}

export function leafYear(planted, d = new Date()) {
  return planted ? Math.max(1, d.getFullYear() - Number(planted) + 1) : null;
}
export function ageLabel(leaf) {
  if (!leaf) return 'Planting year not set';
  return leaf <= 3 ? ['First', 'Second', 'Third'][leaf - 1] + ' leaf' : `Mature (${leaf}th leaf)`;
}
export const gdd = (tmax, tmin) => (tmax == null || tmin == null) ? 0 : Math.max(0, (tmax + tmin) / 2 - T.gddBase);

// Simplified Gubler-Thomas powdery mildew index from hourly temperatures.
export function mildewIndex(hourly) {
  const days = {};
  (hourly?.time || []).forEach((t, i) => {
    const temp = hourly.temperature_2m[i]; if (temp == null) return;
    const d = (days[t.slice(0, 10)] ||= { good: 0, hot: false });
    if (temp >= 70 && temp <= 85) d.good++;
    if (temp > 95) d.hot = true;
  });
  let idx = 0, streak = 0, started = false;
  for (const k of Object.keys(days).sort()) {
    const good = days[k].good >= 6;
    if (!started) { streak = good ? streak + 1 : 0; if (streak >= 3) { started = true; idx = 60; } continue; }
    idx += good ? 20 : -10; if (days[k].hot) idx -= 10;
    idx = Math.max(0, Math.min(100, idx));
  }
  return idx;
}

const A = (level, title, detail, days = []) => ({ level, title, detail, days });
const f0 = n => Math.round(n);

export function guidance(weather, blocks, todayStr) {
  const today = new Date(todayStr + 'T12:00:00');
  const daily = weather.daily.filter(d => d.date >= todayStr);
  const cal = calendarStage(today);
  const info = blocks.filter(b => b.status !== 'removed').map(b => b.status === 'fallow'
    ? { ...b, stage: null, leaf: null }
    : { ...b, stage: b.stage_override || cal, leaf: leafYear(b.planted_year, today) });
  const active = info.filter(b => b.stage);
  const green = active.some(b => GREEN.has(b.stage));
  const young = active.filter(b => b.leaf && b.leaf <= 3);
  const mature = active.filter(b => b.leaf && b.leaf >= 3);
  const out = [];

  // Frost and freeze
  const cold = daily.filter(d => d.tmin != null && d.tmin <= T.frostWatch);
  if (cold.length) {
    const lo = cold.reduce((a, b) => b.tmin < a.tmin ? b : a);
    if (green) out.push(A(lo.tmin <= T.frostGreen ? 'high' : 'watch', `Frost risk: low of ${f0(lo.tmin)}°F`,
      'Shoots are out, and green tissue is damaged near 31-32°F. Low spots are coldest. Plan frost protection, and keep the vine floor mowed, bare and moist so it gives off heat at night.', cold.map(d => d.date)));
    else if (lo.tmin <= T.frostDormant) out.push(A('watch', `Hard freeze: ${f0(lo.tmin)}°F`,
      'Dormant vines are hardy, but young trunks can split below about 20°F. Grow tubes and soil mounded over graft unions protect young vines.', cold.map(d => d.date)));
    else out.push(A('info', `Cold nights ahead, low ${f0(lo.tmin)}°F`,
      'The vines are dormant, so frost does no harm now, and winter chill helps an even budbreak in spring.', cold.map(d => d.date)));
  }

  // Heat
  const hot = daily.filter(d => d.tmax != null && d.tmax >= T.heatWatch);
  if (hot.length) {
    const hi = hot.reduce((a, b) => b.tmax > a.tmax ? b : a);
    let t = 'Photosynthesis slows above about 95°F. ';
    if (young.length) t += 'Young vines have shallow roots, so water deeply a day or two before the heat. ';
    if (green && mature.length) t += 'Exposed clusters can sunburn: hold off pulling leaves on the afternoon side this week.';
    out.push(A(hi.tmax >= T.heatSevere ? 'high' : 'watch', `Heat: high of ${f0(hi.tmax)}°F`, t.trim(), hot.map(d => d.date)));
  }

  // Rain and disease
  const wet = daily.filter(d => (d.precip || 0) >= 0.1);
  const rainTotal = daily.reduce((s, d) => s + (d.precip || 0), 0);
  if (wet.length) {
    out.push(green
      ? A('watch', `Rain on ${wet.length} day${wet.length > 1 ? 's' : ''}, ${rainTotal.toFixed(2)} in total`,
        'Wet leaves in mild weather favor downy mildew and botrytis, and rain on clusters after bloom raises bunch rot risk. Get spray coverage current before the rain and scout after.', wet.map(d => d.date))
      : A('info', `Rain on ${wet.length} day${wet.length > 1 ? 's' : ''}, ${rainTotal.toFixed(2)} in total`,
        'Good winter recharge for the soil. Stay off wet rows to avoid compaction, and save pruning for a dry spell: rain spreads trunk-disease spores into fresh cuts.', wet.map(d => d.date)));
    const big = wet.filter(d => d.precip >= T.heavyRain);
    if (big.length) out.push(A('watch', 'Heavy rain',
      'Over an inch in a day. Check for erosion along block edges, standing water at the low ends of rows, and that ditches and culverts are clear.', big.map(d => d.date)));
  }

  // Powdery mildew
  if (green && weather.hourly) {
    const i = mildewIndex(weather.hourly);
    out.push(i >= 60 ? A('high', `Powdery mildew risk ${i} of 100, high`, 'Several days of 70-85°F favor powdery mildew. Use the shortest spray interval on the label.')
      : i >= 30 ? A('watch', `Powdery mildew risk ${i} of 100, moderate`, 'Keep a normal spray interval and check leaf undersides.')
      : A('info', `Powdery mildew risk ${i} of 100, low`, 'Weather does not favor mildew right now; a longer spray interval is reasonable.'));
  }

  // Water balance
  if (green && daily.length) {
    const wk = daily.slice(0, 7);
    const et = wk.reduce((s, d) => s + (d.et0 || 0), 0), rain = wk.reduce((s, d) => s + (d.precip || 0), 0);
    if (et - rain > 0.5) {
      let t = `Reference water use (ET₀) this week is ${et.toFixed(2)} in against ${rain.toFixed(2)} in of rain. `;
      if (young.length) t += 'Young vines need steady water to build roots and trunk, so plan irrigation. ';
      if (mature.length) t += 'Mature vines can take mild stress after fruit set, which slows shoots and helps fruit quality; check stem water potential before deciding.';
      out.push(A(young.length ? 'watch' : 'info', `Water deficit about ${(et - rain).toFixed(1)} in this week`, t.trim()));
    }
  }

  // Spring wind
  const windy = green ? daily.filter(d => (d.wind || 0) >= T.wind) : [];
  if (windy.length) out.push(A('watch', 'Strong wind ahead', 'Young shoots snap at the base before they are tucked into the wires. Position shoots before the wind.', windy.map(d => d.date)));

  // Season and age to-dos
  const tasks = [];
  const st = active[0]?.stage || cal;
  if (st === 'dormant') tasks.push('Prune during dry stretches and log pruning weights per block. They show vine vigor and guide next year\'s crop load.');
  if (st === 'budbreak') tasks.push('Log the budbreak date for each block; it starts this year\'s growing degree days.');
  if (st === 'bloom') tasks.push('Log bloom dates and the weather during bloom. Cold or rain at bloom lowers fruit set.');
  if (st === 'veraison') tasks.push('Start weekly berry samples per block: brix, pH and TA. They chart on the Data page.');
  if (st === 'harvest') tasks.push('Log pick dates, tons and final brix per block. Tons per acre is calculated for you.');
  for (const b of young) {
    if (b.leaf === 1) tasks.push(`${b.name}, first leaf: build roots. Steady water, weed-free vine rows, grow tubes against rabbits, no crop.`);
    if (b.leaf === 2) tasks.push(`${b.name}, second leaf: train one straight trunk to the fruiting wire and remove clusters.`);
    if (b.leaf === 3) tasks.push(`${b.name}, third leaf: a light first crop is possible if vines filled the wire. Thin to match vine size.`);
  }
  for (const b of info.filter(b => b.status === 'fallow'))
    tasks.push(`${b.name} is fallow: a good time for soil tests and a cover crop before replanting. Log results here so they stay with the block.`);
  if (tasks.length) out.push(A('task', 'This season', tasks.join(' ')));

  if (!out.some(a => a.level === 'high' || a.level === 'watch'))
    out.unshift(A('ok', 'Nothing urgent for the vines', 'No frost, heat, heavy rain or disease warnings in the next 10 days.'));
  const order = { high: 0, watch: 1, ok: 2, info: 3, task: 4 };
  out.sort((a, b) => order[a.level] - order[b.level]);
  return {
    calendarStage: cal,
    blocks: info.map(b => ({ ...b, stageName: b.stage ? STAGE_NAME[b.stage] : 'Fallow', age: b.stage ? ageLabel(b.leaf) : 'Fallow' })),
    alerts: out,
  };
}
