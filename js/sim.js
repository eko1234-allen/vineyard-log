// The vineyard simulator: a daily model of vines, soil water, nitrogen, cover crop, sheep, disease and pests.
// Pure functions, no page or network code, so it also runs in tests.
//
// What is published and what is judgement:
//  - Bloom and veraison use the Grapevine Flowering Veraison model (Parker et al. 2013) with its fitted variety values.
//  - Powdery mildew is the UC Davis (Gubler-Thomas) index, botrytis is Broome et al. 1995, downy mildew uses the 10-10-24 idea.
//  - Vine water use follows Kc = 0.017 x percent shade (Williams, UC); nitrogen from cover crops follows PNW 636.
//  - Budbreak, ripening speed, crop by vine age, and most pest curves are set by hand to look right for a North Coast
//    valley. They show direction and timing. Log real dates, weights and counts and trust those first.

const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
const num = s => Math.round(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5);
const isoOf = n => new Date(n * 864e5).toISOString().slice(0, 10);
const r0 = Math.round, r1 = x => Math.round(x * 10) / 10, r2 = x => Math.round(x * 100) / 100, r3 = x => Math.round(x * 1000) / 1000;
const C = f => (f - 32) / 1.8;
const GAL_PER_ACIN = 27154;

const SRC = {
  gfv: 'https://doi.org/10.1016/j.agrformet.2013.06.005', pm: 'https://ipm.ucanr.edu/DISEASE/DATABASE/grapepowderymildew.html', bot: 'https://ipm.ucanr.edu/DISEASE/DATABASE/grapebotrytis.html',
  downy: 'https://ipm.ucanr.edu/agriculture/grape/downy-mildew', phom: 'https://ipm.ucanr.edu/agriculture/grape/phomopsis-cane-and-leafspot/', pd: 'https://ipm.ucanr.edu/agriculture/grape/pierces-disease/',
  lh: 'https://ipm.ucanr.edu/agriculture/grape/leafhoppers/', mites: 'https://ipm.ucanr.edu/agriculture/grape/webspinning-spider-mites/', mealy: 'https://ipm.ucanr.edu/agriculture/grape/vine-mealybug/', gopher: 'https://ipm.ucanr.edu/agriculture/grape/pocket-gophers/',
  weeds: 'https://ipm.ucanr.edu/agriculture/grape/integrated-weed-management/', floor: 'https://ucanr.edu/sites/default/files/2010-08/40482.pdf', coverN: 'https://extension.oregonstate.edu/catalog/pub/pnw636', coverLb: 'https://oc4h.ucanr.edu/sites/default/files/2011-03/82027.pdf',
  frost: 'https://ucanr.edu/site/california-cover-crops-resources/cover-cropping-and-frost-orchards-and-vineyards', water: 'https://ucanr.edu/county/ucce-sonoma-county/determining-irrigation-requirements', cost: 'https://ucanr.edu/media/260300',
  babydoll: 'https://projects.sare.org/?p=478456', caff: 'https://caff.org/wp-content/uploads/2025/10/Grazing-Sheep-in-CA-Vineyards.pdf', copper: 'https://mdpi.com/2071-1050/13/22/12860', nop: 'https://www.ecfr.gov/current/title-7/subtitle-B/chapter-I/subchapter-M/part-205/subpart-C',
  drink: 'https://extension.sdstate.edu/sheep-water-requirements-and-quality-testing', eat: 'https://www.uaex.uada.edu/publications/pdf/FSA-9613.pdf', till: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC9732729/',
};

// ---------- what the grower can change (drives the Simulate page)
export const PRACTICES = [
  { id: 'prune', path: 'prune.date', group: 'Vines', name: 'Pruning date', type: 'date', help: 'Later pruning can hold back budbreak by several days, which helps in a frosty spring. Prune in dry weather: rain spreads trunk disease into fresh cuts.', onlyFor: 'planted', evidence: 'The budbreak delay is a rule of thumb, not a fitted value.' },
  { id: 'buds', path: 'prune.buds', group: 'Vines', name: 'Buds left per vine', type: 'range', min: 4, max: 36, step: 1, unit: 'buds', help: 'More buds means more shoots and clusters. Too many on a young vine slows its trunk and roots, and the fruit ripens later.', onlyFor: 'planted', evidence: 'Crop by vine age is an estimate for a North Coast vineyard.' },
  { id: 'shootThin', path: 'shootThin', group: 'Vines', name: 'Thin shoots in spring', type: 'toggle', help: 'Opens up the canopy so it dries faster and spray gets in. Costs about 17 hours of hand work per acre on full-size vines.', onlyFor: 'planted', evidence: 'Hours: ' + SRC.cost },
  { id: 'leafPull', path: 'leafPull', group: 'Vines', name: 'Pull leaves around the fruit', type: 'select', options: [{ v: 'none', label: 'No' }, { v: 'morning', label: 'Morning side only' }, { v: 'both', label: 'Both sides' }], help: 'Less mildew and rot. Pulling the afternoon side can sunburn fruit in a heat wave.', onlyFor: 'planted', evidence: 'Canopy opening and rot: ' + SRC.bot },
  { id: 'dropFruit', path: 'dropFruit', group: 'Vines', name: 'Fruit dropped', type: 'range', min: 0, max: 100, step: 5, unit: '%', help: 'Cutting clusters off young vines puts the energy into trunk and roots. What is left ripens sooner.', onlyFor: 'planted', evidence: 'Balance of leaves to fruit; the size of the effect is an estimate.' },
  { id: 'growTubes', path: 'growTubes', group: 'Vines', name: 'Keep grow tubes on', type: 'toggle', help: 'Shields young trunks from rabbits, string trimmers and sheep nibbling.', onlyFor: 'planted', evidence: 'Protect vines under 4 years old from sheep: ' + SRC.caff },
  { id: 'gal', path: 'irrigation.galPerVineWeek', group: 'Water', name: 'Drip water', type: 'range', min: 0, max: 16, step: 1, unit: 'gal per vine per week', help: 'Young vines have short roots and need steady water. Mild thirst after fruit set suits older vines.', onlyFor: 'planted', evidence: 'UC method, about 5 gallons a week in their example: ' + SRC.water },
  { id: 'irrStart', path: 'irrigation.start', group: 'Water', name: 'Start drip', type: 'date', onlyFor: 'planted', help: 'Starting too early on wet soil wastes water and leaches nitrogen.', evidence: SRC.water },
  { id: 'irrEnd', path: 'irrigation.end', group: 'Water', name: 'Stop drip', type: 'date', onlyFor: 'planted', help: 'A little water after harvest helps vines store reserves.', evidence: SRC.water },
  { id: 'coverKind', path: 'cover.kind', group: 'Cover crop', name: 'What is growing', type: 'select', options: [{ v: 'mix', label: 'Mix of grains and legumes' }, { v: 'legume', label: 'Legumes (vetch, peas, clover, bell beans)' }, { v: 'grass', label: 'Grains and grasses' }, { v: 'brassica', label: 'Mustards and radish' }, { v: 'resident', label: 'Whatever comes up' }, { v: 'none', label: 'Bare ground' }], help: 'Legumes add nitrogen. Grains hold soil and tie nitrogen up. Mustards open the soil but add no new nitrogen.', evidence: 'Weights and nitrogen in vineyards: ' + SRC.coverLb },
  { id: 'coverEnd', path: 'cover.end', group: 'Cover crop', name: 'How it ends in spring', type: 'select', options: [{ v: 'mow', label: 'Mow it' }, { v: 'till', label: 'Till it in' }, { v: 'roll', label: 'Roll it flat as mulch' }, { v: 'graze', label: 'Graze it with sheep' }, { v: 'leave', label: 'Let it finish and dry' }], help: 'Tilling frees nitrogen fastest, but leaves bare soil and burns off organic matter. Rolling keeps soil cool and damp.', evidence: 'Tilling and soil carbon, Napa trial: ' + SRC.till },
  { id: 'coverDate', path: 'cover.endDate', group: 'Cover crop', name: 'When it ends', type: 'date', help: 'In vine rows, mow short before shoots appear in March: tall cover makes frost worse. In open ground, waiting until bud or early flower gives the most growth.', evidence: 'Frost and mowing: ' + SRC.floor },
  { id: 'altRows', path: 'cover.altRows', group: 'Cover crop', name: 'Every other row only', type: 'toggle', help: 'Do half the rows and leave the rest standing: keeps a dry place to drive and a home for helpful insects.', evidence: 'Alternate-row practice: ' + SRC.cost },
  { id: 'coverWater', path: 'cover.irrigated', group: 'Cover crop', name: 'Sprinkle it in the dry season', type: 'toggle', help: 'Keeps the ground green all summer, and uses a lot of water. The result shows the gallons.', onlyFor: 'open', evidence: 'Water balance from local evaporation.' },
  { id: 'underVine', path: 'underVine', group: 'Ground', name: 'Weeds under the vines', type: 'select', options: [{ v: 'hand', label: 'Hoe or trim by hand' }, { v: 'mow', label: 'Under-vine mower' }, { v: 'cultivate', label: 'Under-vine cultivator' }, { v: 'mulch', label: 'Mulch' }, { v: 'sheep', label: 'Sheep in winter' }], help: 'Weeds rob young vines of water. Mulch saves the most water but can hide gophers and voles.', onlyFor: 'planted', evidence: SRC.weeds },
  { id: 'compost', path: 'compostTons', group: 'Ground', name: 'Compost', type: 'range', min: 0, max: 10, step: .5, unit: 'tons per acre', help: 'Slowly builds organic matter and feeds the soil. Spread in fall.', evidence: 'Estimate: about 6 lb of nitrogen per ton becomes usable in the first year.' },
  { id: 'sprayOn', path: 'mildewSpray.on', group: 'Mildew sprays', name: 'Spray for mildew', type: 'toggle', help: 'Organic mildew control only works as a shield, so it goes on before the disease shows.', onlyFor: 'planted', evidence: SRC.pm },
  { id: 'sprayProduct', path: 'mildewSpray.product', group: 'Mildew sprays', name: 'Product', type: 'select', options: [{ v: 'sulfur', label: 'Sulfur' }, { v: 'bicarbonate', label: 'Potassium bicarbonate' }, { v: 'oil', label: 'Oil' }, { v: 'copper', label: 'Copper mix' }], help: 'Never put oil and sulfur on within two weeks of each other. Sulfur can burn leaves above about 95°F. Copper is toxic to sheep.', onlyFor: 'planted', evidence: 'Copper and sheep: ' + SRC.copper },
  { id: 'sprayDays', path: 'mildewSpray.intervalDays', group: 'Mildew sprays', name: 'Days between sprays', type: 'range', min: 5, max: 28, step: 1, unit: 'days', help: 'Shorter when the mildew risk is high, longer when it is low. Follow the label.', onlyFor: 'planted', evidence: SRC.pm },
  { id: 'sheepCount', path: 'sheep.count', group: 'Sheep', name: 'Sheep in this block', type: 'range', min: 0, max: 24, step: 1, unit: 'sheep', help: 'Six small sheep eat about 18 lb of dry feed a day between them, so they are slow, gentle mowers.', evidence: 'Babydolls in vineyards: ' + SRC.babydoll },
  { id: 'sheepStart', path: 'sheep.start', group: 'Sheep', name: 'Sheep go in', type: 'date', help: 'Among vines, wait until the leaves have dropped.', evidence: SRC.caff },
  { id: 'sheepEnd', path: 'sheep.end', group: 'Sheep', name: 'Sheep come out', type: 'date', help: 'Out before the buds swell. In a trial, sheep ate new buds at budbreak.', evidence: SRC.babydoll },
  { id: 'sheepIn', path: 'sheep.inSeason', group: 'Sheep', name: 'Leave sheep in while vines have leaves', type: 'toggle', help: 'Try it here, not in the field: young vines are at head height for a sheep.', onlyFor: 'planted', evidence: 'Protect vines under 4 years old: ' + SRC.caff },
];

export const RISKS = {
  mildew: { name: 'Powdery mildew', kind: 'disease', why: 'Loves mild days with six or more hours between 70 and 85°F. It does not need rain.', where: 'Shaded and crowded spots first: beside buildings and trees, and inside thick canopy.', look: 'White, dusty patches on leaves, and gray webbing on young berries.', todo: 'Keep sprays on schedule, open up the canopy, and check the shaded rows weekly.', needsGreen: true, source: SRC.pm },
  botrytis: { name: 'Botrytis bunch rot', kind: 'disease', why: 'Needs many hours of wet leaves or fruit in mild weather. Fruit is most open to it at bloom and once it is sweet.', where: 'Low, still, shaded spots and tight clusters.', look: 'Brown, soft berries with gray fuzz.', todo: 'Pull leaves around the fruit on the morning side, and pick before a long rain if the fruit is close.', needsGreen: true, source: SRC.bot },
  downy: { name: 'Downy mildew', kind: 'disease', why: 'Needs warm, wet weather while shoots are growing. Dry California springs usually stop it.', where: 'Wet, poorly drained ground and rows hit by sprinklers.', look: 'Oily yellow spots on top of leaves, white down underneath.', todo: 'Only a worry after late spring rain. Check lower leaves about a week after a warm rain.', needsGreen: true, source: SRC.downy },
  phomopsis: { name: 'Phomopsis cane and leaf spot', kind: 'disease', why: 'Rain just after budbreak splashes spores from old canes onto new shoots.', where: 'Vines with old, bleached canes, and shaded rows that dry slowly.', look: 'Small black spots with yellow rings at the base of shoots, 3 to 4 weeks after rain.', todo: 'If rain is coming right after budbreak, protect the shoots before it arrives. Cut out bleached canes at pruning.', needsGreen: true, source: SRC.phom },
  pierces: { name: "Pierce's disease", kind: 'disease', why: 'Sharpshooters carry it out of creekside plants in spring. Infections from budbreak through May are the ones that last. Young vines are hit hardest.', where: 'The rows closest to creekside trees and brush.', look: 'Leaf edges scorched in late summer, leaf stems left hanging like matchsticks.', todo: 'Hang yellow sticky traps on the creek side in March, and mark any scorched vines in fall.', needsGreen: true, source: SRC.pd },
  leafhopper: { name: 'Leafhoppers', kind: 'pest', why: 'A new generation about every 980 degree days above 50°F. Lush vines feed more of them.', where: 'Outside rows near brush and grass, and the most vigorous vines.', look: 'Pale speckled leaves, small quick insects underneath.', todo: 'Count young ones under 20 leaves. Below about 15 to 20 per leaf needs no treatment.', needsGreen: true, source: SRC.lh },
  mites: { name: 'Spider mites', kind: 'pest', why: 'Hot, dry, dusty weather and thirsty vines.', where: 'Along gravel roads and the hot, dry ends of rows.', look: 'Bronze or yellow stippling and fine webbing.', todo: 'Keep dust down on the drive, do not let vines get too thirsty, and spare the predator mites.', needsGreen: true, source: SRC.mites },
  mealybug: { name: 'Mealybugs', kind: 'pest', why: 'Build up through warm summers and spread leafroll virus. Ants protect them. The model only shows when they would be active.', where: 'Under bark, near the fruit, and where ants are busy.', look: 'White, waxy insects and sticky, sooty clusters.', todo: 'Check trunks when ants are climbing. Clean tools and bins that come from other vineyards.', needsGreen: true, source: SRC.mealy },
  gophers: { name: 'Gophers', kind: 'pest', why: 'Clovers and other lush cover feed them, and tilling breaks up their tunnels. One gopher can kill a young vine.', where: 'Block edges and headlands, near earlier mounds, and in thick legumes.', look: 'Fresh crescent-shaped mounds, and vines that wilt or pull out easily.', todo: 'Trap in late winter and spring when mounds are fresh. Put up owl boxes.', needsGreen: false, source: SRC.gopher },
  birds: { name: 'Birds', kind: 'pest', why: 'Come for sweet fruit from veraison to harvest. Small, early blocks lose the largest share.', where: 'Rows near trees and wires, and the outside vines.', look: 'Pecked or missing berries, mostly at the top and outside.', todo: 'Have netting ready at veraison for the small block.', needsGreen: true, source: 'https://ipm.ucanr.edu/agriculture/grape/' },
  weeds: { name: 'Weeds', kind: 'floor', why: 'Warm, moist, open ground. They take water from young vines.', where: 'Under the trellis and on the headlands.', look: 'Tall weeds touching the trunk or grow tube.', todo: 'Clear a strip about 3 ft wide along young vines before May.', needsGreen: false, source: SRC.weeds },
  erosion: { name: 'Erosion', kind: 'floor', why: 'Hard rain on bare or tilled soil.', where: 'Wheel tracks, row ends and downhill edges.', look: 'Small channels, and mud on the drive.', todo: 'Keep the ground covered from October to April. Put straw on bare spots before a big storm.', needsGreen: false, source: SRC.floor },
  frost: { name: 'Frost', kind: 'weather', why: 'New shoots freeze at about 31°F. Tall cover makes the air at vine height colder.', where: 'Low spots and places where cold air is held back by trees or buildings.', look: 'Limp, brown shoots by noon.', todo: 'Mow short before budbreak and plan for the coldest nights.', needsGreen: true, source: SRC.frost },
  heat: { name: 'Heat', kind: 'weather', why: 'Leaves slow down above about 95°F and bare fruit burns above about 100°F.', where: 'The afternoon side of rows, and rows beside gravel or walls.', look: 'Brown, shriveled berries on the hot side, folded leaves.', todo: 'Water a day or two ahead and leave the afternoon-side leaves on.', needsGreen: true, source: SRC.water },
};
export const riskLevel = v => v < 35 ? 'low' : v < 65 ? 'moderate' : 'high';

// ---------- varieties: GFV heat sums (°C days above 0 from Mar 1), budbreak (°C days above 5 from Jan 1, set by hand)
const VARIETIES = {
  sangiovese: { bb: 455, fl: 1287, ve: 2729, brix: 24, clusterLb: .42, fert: 1.1, rot: 1.05, color: 'red' },
  vermentino: { bb: 465, fl: 1270, ve: 2739, brix: 21.5, clusterLb: .42, fert: 1.1, rot: 1, color: 'white' },
  picpoul: { bb: 480, fl: 1222, ve: 2739, brix: 21.5, clusterLb: .38, fert: 1.1, rot: 1, color: 'white' },
  other: { bb: 465, fl: 1270, ve: 2690, brix: 23.5, clusterLb: .38, fert: 1.1, rot: 1, color: 'red' },
};
const varOf = v => VARIETIES[Object.keys(VARIETIES).find(k => String(v || '').toLowerCase().includes(k)) || (/piquepoul/i.test(v || '') ? 'picpoul' : 'other')];

// ---------- cover crops: full-stand dry weight (lb per covered acre), speed, % nitrogen young and at flowering
const COVERS = {
  mix: { max: 4500, r: .115, n0: 3.8, n1: 2.3, hi: 34, legume: .45, hold: .95 }, legume: { max: 4200, r: .108, n0: 4.2, n1: 3, hi: 24, legume: .95, hold: .85 },
  grass: { max: 4700, r: .122, n0: 3, n1: 1.3, hi: 40, legume: 0, hold: 1 }, brassica: { max: 4300, r: .125, n0: 4, n1: 1.9, hi: 44, legume: 0, hold: .75 },
  resident: { max: 2300, r: .1, n0: 3, n1: 1.6, hi: 16, legume: .15, hold: .75 }, none: { max: 0, r: 0, n0: 2, n1: 2, hi: 0, legume: 0, hold: 0 },
};
// Usable nitrogen, lb per ton of dry cover crop, by its % nitrogen (PNW 636, ten weeks)
const pan = n => n <= 1 ? -2 : n <= 1.5 ? -2 + (n - 1) * 8 : n <= 2 ? 2 + (n - 1.5) * 16 : n <= 2.5 ? 10 + (n - 2) * 18 : n <= 4 ? 19 + (n - 2.5) * 14 : 40;
const LIGHT = [.45, .6, .8, .95, 1, 1, 1, .95, .85, .7, .5, .42];
const HEAD = { lb: 100, eat: 3, waste: 1.2, water: .9, manure: 4, n: .042 };       // one small wether: about 3% of body weight a day

export function defaultPlan(block, year) {
  const planted = block.status !== 'fallow' && block.status !== 'removed' && !!(block.planted_year || block.variety), leaf = planted ? year - (block.planted_year || year - 5) + 1 : 0, cov = block.cover || {};
  const young = leaf > 0 && leaf <= 3;
  return {
    prune: { date: `${year}-02-15`, buds: leaf <= 1 ? 4 : leaf === 2 ? 6 : leaf === 3 ? 12 : leaf === 4 ? 16 : 18 },
    shootThin: planted && leaf >= 3, leafPull: planted && leaf >= 3 ? 'morning' : 'none', dropFruit: leaf && leaf <= 2 ? 100 : 0,
    irrigation: { galPerVineWeek: !planted ? 0 : young ? 6 : 5, start: `${year}-06-01`, end: `${year}-10-15` },
    cover: { kind: cov.kind || (planted ? 'resident' : 'mix'), end: 'mow', endDate: planted ? `${year}-03-18` : `${year}-05-15`, altRows: false, irrigated: !planted && !!cov.irrigated },
    underVine: 'hand', compostTons: 0, mildewSpray: { on: planted, intervalDays: 12, product: 'sulfur' },
    sheep: { count: 0, start: planted ? `${year}-12-01` : `${year}-05-25`, end: planted ? `${year + 1}-02-28` : `${year + 1}-05-24`, inSeason: false },
    growTubes: young, replant: null,
  };
}
const merge = (a, b) => { if (!b) return a; const o = { ...a }; for (const k of Object.keys(b)) if (b[k] !== undefined) o[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] && typeof a[k] === 'object' ? merge(a[k], b[k]) : b[k]; return o; };

const md = s => s ? s.slice(5) : '';
const MATCH = [[/powdery/i, 'mildew'], [/botrytis|sour rot/i, 'botrytis'], [/downy/i, 'downy'], [/phomopsis/i, 'phomopsis'], [/pierce|sharpshooter/i, 'pierces'], [/leafhopper/i, 'leafhopper'], [/mite/i, 'mites'], [/mealybug/i, 'mealybug'], [/gopher|rodent/i, 'gophers'], [/bird|wildlife/i, 'birds'], [/weed|grass/i, 'weeds'], [/erosion|washout/i, 'erosion'], [/frost/i, 'frost'], [/sunburn|heat/i, 'heat']];
const riskOfReport = w => MATCH.find(([re]) => re.test(w || ''))?.[1] || null;

// Hours between 70 and 85°F in a row, and wet hours with their temperature, from hourly data or a day curve.
function hoursOf(d) {
  if (d._h) return d._h;
  let run = 0, best = 0, wet = 0, wt = 0;
  if (d.hourly) for (const h of d.hourly) { run = h.t >= 70 && h.t <= 85 ? run + 1 : 0; if (run > best) best = run; if (h.p > 0 || h.rh >= 90) { wet++; wt += h.t; } }
  else {
    for (let i = 0; i < 24; i++) { const k = i < 6 ? (i + 9) : i < 15 ? 0 : i - 15; const t = i >= 6 && i < 15 ? d.tmin + (d.tmax - d.tmin) * Math.sin((i - 6) / 9 * Math.PI / 2) : d.tmin + (d.tmax - d.tmin) * Math.exp(-k / 5.5); run = t >= 70 && t <= 85 ? run + 1 : 0; if (run > best) best = run; }
    wet = clamp((d.hours || 0) * 1.25 + (d.rh > 84 ? (d.rh - 84) * .7 : 0), 0, 24); wt = wet * (d.tmin + (d.tmax - d.tmin) * .35);
  }
  const h = { mild: best, wet, wetC: wet ? C(wt / wet) : 0 };
  try { Object.defineProperty(d, '_h', { value: h, enumerable: false, configurable: true }); } catch { /* frozen */ }
  return h;
}
const broome = (W, T) => W < 4 || T < 5 ? -3 : -2.647866 - .374927 * W + .061601 * W * T - .001511 * W * T * T;

export function simulate({ block, days, plan, features = [], reports = [] }) {
  const Y0 = +(days[0]?.date || '2027').slice(0, 4), seasonYear = +(days[0]?.date.slice(5) > '10-15' ? Y0 + 1 : Y0);
  const P = merge(defaultPlan(block, seasonYear), plan);
  const rp = P.replant && P.replant.variety ? P.replant : null;
  let planted = block.status !== 'fallow' && block.status !== 'removed' && !!(block.planted_year || block.variety), plantYear = planted ? +(block.planted_year || Y0 - 5) : null, variety = block.variety;
  let V = varOf(variety);
  if (rp && !planted) { if (!(plan?.irrigation?.galPerVineWeek > 0)) P.irrigation = { ...P.irrigation, galPerVineWeek: 6 }; P.mildewSpray = { ...P.mildewSpray, on: plan?.mildewSpray?.on ?? true }; }
  // The plan is written for its first season. In later years an older vine carries more buds.
  const std = l => l <= 1 ? 4 : l === 2 ? 6 : l === 3 ? 12 : l === 4 ? 16 : 18, leafPlan = rp && !planted ? 1 : planted ? Math.max(1, seasonYear - plantYear + 1) : 1;
  const budsFor = l => rp && leafPlan === 1 ? std(l) : r0(P.prune.buds * std(l) / std(leafPlan)), dropFor = l => l <= 2 && leafPlan <= 2 ? Math.max(P.dropFruit, seasonYear - plantYear + 1 === l ? 0 : 100) : leafPlan <= 2 && P.dropFruit === 100 ? 0 : P.dropFruit;
  const acres = +block.area_acres || 1, vpa = 43560 / ((+block.row_spacing_ft || 7) * (+block.vine_spacing_ft || 5)), vines = vpa * acres;
  const soil = block.soil || {}, awc = +soil.awc_in_per_ft || 1.8, depth = +soil.depth_ft || 4, topCap = awc * Math.min(2, depth), lowCap = Math.max(.5, awc * (depth - 2)), om0 = +soil.om_pct || 2;
  const K = COVERS[P.cover.kind] || COVERS.resident, area = planted ? .72 : 1, half = P.cover.altRows ? .5 : 1;

  const m0 = +days[0]?.date.slice(5, 7) || 11;
  let top = topCap * (m0 >= 11 ? .6 : m0 <= 4 ? .9 : .35), low = lowCap * (m0 >= 11 ? .4 : m0 <= 4 ? .85 : .5), om = om0, nPool = 18 + om0 * 3, slowN = [];
  // cover crop: living and dead plant matter, lb per block acre
  const sown0 = block.cover?.planted ? num(block.cover.planted) : null, n0 = days.length ? num(days[0].date) : 0;
  let live = K.max && m0 >= 11 ? (sown0 && sown0 <= n0 ? 45 + clamp(n0 - sown0, 0, 80) * 5 : 40) * area : K.max && m0 <= 4 ? 900 * area : 0, dead = 150, browsed = 0, age = 0, sprouted = live > 0, ended = null, endKind = '', floor = 'cover', tilled = 0, lastMow = -99, mowN = 0, rolled = false, coverPeak = 0, peakN = 0, peakDate = null, nCover = 0, green = 1;
  // vines
  const LF = d => plantYear == null ? null : Math.max(1, +d.slice(0, 4) - plantYear + 1);
  let leaf0 = planted ? LF(days[0]?.date || '2027-01-01') : 0;
  let trunk = [0, .35, .65, .95, 1.25][Math.min(4, leaf0)] + Math.max(0, leaf0 - 4) * .15, root = [0, 1.6, 2.6, 3.4, 4][Math.min(4, leaf0)] + Math.max(0, leaf0 - 4) * .15, height = [0, 16, 32, 36, 36][Math.min(4, leaf0)], store = 1;
  let force = 0, gfv = 0, gdd = 0, s0 = 0, dev = m0 >= 11 && planted ? 4.6 : 0, shoot = m0 >= 11 && planted ? 34 : 0, shootPot = 0, clusters = 0, brix = 0, ta = 0, b0 = 0, picked = m0 >= 11, bloomBad = 0, bloomN = 0, frostLoss = 0, burn = 0, pmLoad = 0, shoots = 0, peakCanopy = 0;
  if (m0 >= 11 && planted) shoots = [0, 3, 5, 10, 14, 16][Math.min(5, leaf0)];
  // disease and pest memory
  let pm = 0, pmStreak = 0, pmOn = false, bot = 0, dow = 0, pho = 0, mite = 0, lhdd = 0, weed = 25, ero = 0, winterCold = 0, lastSpray = -99, rain2 = 0, tuckDone = false;
  const spray = P.mildewSpray || {}, sprayEff = { sulfur: .78, bicarbonate: .62, oil: .74, copper: .55 }[spray.product] || .7;
  const S = { budbreak: null, bloom: null, veraison: null, harvest: null, harvestLb: 0, tons: 0, tonsPerAc: 0, brixAtHarvest: null, coverPeakLb: 0, nToVinesLb: 0, omChange: 0, waterUsedIn: 0, irrigationGal: 0, stressDays: 0, frostDays: 0, heatDays: 0, sprays: 0, mowPasses: 0, tractorPasses: 0, labourHr: 0, sheepDays: 0, hayLb: 0, wineGal: 0, soilLostTons: 0, coverPeakDate: null, coverNLb: 0, harvests: [] };
  const out = [], events = [], told = {};
  const ev = (date, type, title, detail, tag = 'info', gap = 0) => { const n = num(date); if (gap && told[type] != null && n - told[type] < gap) return; told[type] = n; events.push({ date, type, title, detail, tag }); };
  const work = (hrPerAc, tractor = 0) => { S.labourHr += hrPerAc * acres; S.tractorPasses += tractor; };

  // sheep: the first stay runs start to end; after that the same months repeat each year
  const sh = P.sheep || {}, shA = sh.start ? num(sh.start) : 0, shB = sh.end ? num(sh.end) : 1e9, allYear = shB - shA >= 355;
  const sheepOn = n => { if (!(sh.count > 0) || n < shA) return false; if (n <= shB || allYear) return true; const d = md(isoOf(n)), a = md(sh.start), b = md(sh.end); return a <= b ? d >= a && d <= b : d >= a || d <= b; };
  const nearRep = {}; for (const r of reports) { const k = riskOfReport(r.what); if (k) (nearRep[k] ||= []).push({ n: num(r.date), sev: r.sev ?? 30 }); }
  const rep = (k, n) => { let m = 0; for (const x of nearRep[k] || []) { const a = n - x.n; if (a >= 0 && a < 400) m = Math.max(m, x.sev * (1 - a / 400)); } return m; };
  let sheepWas = false, dripTold = '', stressRun = 0;

  for (let i = 0; i < days.length; i++) {
    const d = days[i], date = d.date, n = n0 + i, M = +date.slice(5, 7) - 1, day = md(date), tm = (d.tmax + d.tmin) / 2, rain = d.precip || 0, et0 = d.et0 ?? .1, H = hoursOf(d);
    if (rp && !planted && date >= `${rp.year}-03-15`) { planted = true; plantYear = +rp.year; variety = rp.variety; V = varOf(variety); trunk = .25; root = 1; height = 10; dev = 0; force = V.bb - 90; gfv = 0; picked = true; ev(date, 'replant', `${rp.variety} planted`, 'New vines go in. The first two years are for roots and trunk, not fruit.', 'info'); work(60); }
    const leaf = planted ? LF(date) : null, buds = budsFor(leaf || 1), drop = dropFor(leaf || 1), L = Math.min(5, leaf || 0), youngV = leaf && leaf <= 3;
    const ageFill = [0, .28, .55, .78, .92, 1][L], g50 = Math.max(0, tm - 50);
    rain2 = rain + (days[i - 1]?.precip || 0);

    // ---- growth stage
    if (planted) {
      if (day === '01-01') { force = 0; gfv = 0; gdd = 0; lhdd = 0; dev = 0; shoot = shootPot = clusters = brix = ta = bloomBad = bloomN = frostLoss = burn = pmLoad = browsed = 0; picked = false; pm = pmStreak = bot = dow = pho = mite = 0; pmOn = false; winterCold = 0; tuckDone = false; peakCanopy = 0; }
      if (M < 2 || M > 10) winterCold += Math.max(0, 28 - d.tmin);
      if (day === md(P.prune.date)) { ev(date, 'prune', 'Prune', `Leave about ${buds} buds per vine.${rain2 > .1 ? ' It is wet: wait for a dry spell so spores do not get into the cuts.' : ''}`, rain2 > .1 ? 'watch' : 'info'); work(24 * ageFill); }
      if (dev < 1 && M < 7) {
        force += Math.max(0, C(tm) - 5); if (M >= 2) gfv += Math.max(0, C(tm));
        const late = clamp((num(date.slice(0, 5) + md(P.prune.date)) - num(date.slice(0, 5) + '03-01')) * .9, 0, 28), need = V.bb + late;
        dev = clamp(force / need, 0, .999);
        if (force >= need && day >= md(P.prune.date)) { dev = 1; s0 = gfv; S.budbreak ||= date; shoots = buds * .92 * (P.shootThin ? .85 : 1); ev(date, 'budbreak', 'Budbreak', 'Green tissue is out. Frost and wet weather now matter.', 'info'); if (P.shootThin) work(17 * ageFill); }
      } else if (dev < 3 && dev >= 1) {
        gfv += Math.max(0, C(tm));
        const before = dev; dev = gfv < V.fl ? 1 + clamp((gfv - s0) / Math.max(1, V.fl - s0), 0, .999) : 2 + clamp((gfv - V.fl) / (V.ve - V.fl), 0, .999);
        if (gfv >= V.ve) dev = 3;
        if (before < 2 && dev >= 2) { S.bloom ||= date; ev(date, 'bloom', 'Bloom', 'Cool or rainy weather in the next two weeks means fewer berries.', 'info'); if (!tuckDone) { work(18 * ageFill); tuckDone = true; } if (P.leafPull !== 'none') work((P.leafPull === 'both' ? 32 : 18) * ageFill); if (drop > 0) work(8 * ageFill); }
        if (before < 3 && dev >= 3) { S.veraison ||= date; b0 = 8.5; brix = b0; ta = 21; ev(date, 'veraison', V.color === 'red' ? 'Veraison: berries turn color' : 'Veraison: berries soften', 'Start weekly sugar samples. Get bird netting ready.', 'info'); }
      }
      if (dev >= 1 && dev < 5) gdd += g50;
    }

    // ---- cover crop
    let cEt = 0; const cap = K.max * area; let mown = false;
    if (day === '10-15' && K.max && i > 0) { sprouted = false; ended = null; endKind = ''; mowN = 0; rolled = false; age = 0; live = 0; green = 1; dead *= P.cover.kind === 'resident' ? .8 : .4; if (P.cover.kind !== 'resident') work(1.5, 1); if (n - 1 > (sown0 || 0) + 30) ev(date, 'sow', P.cover.kind === 'resident' ? 'Winter growth starts with the rain' : 'Sow the cover crop', 'Seed goes in by mid-October so it covers the ground before the big storms.', 'info'); }
    if (day === '10-20' && P.compostTons > 0) { om += P.compostTons * 300 / 36000; slowN.push({ lb: P.compostTons * 6, t: 0 }); work(.8, 1); ev(date, 'compost', `Spread ${P.compostTons} tons of compost per acre`, 'Feeds the soil slowly over the winter.', 'info'); }
    if (K.max && !sprouted && !ended && (M >= 9 || M < 2) && top > topCap * .3) { sprouted = true; live = Math.max(live, 45 * area); }
    const wetTop = clamp(top / (topCap * .4)), warm = clamp((tm - 38) / 24);
    if (live > 1 && !rolled) {
      age++;
      const old = clamp((date.slice(5) >= '05-10' && M < 9 ? (n - num(date.slice(0, 5) + '05-10')) / 35 : 0));       // annuals finish and dry down
      const wet = P.cover.irrigated && M >= 3 && M <= 9; green = clamp(Math.min(1 - old * (wet ? .35 : 1), .25 + wetTop), .02, 1);
      const cut = ended && endKind === 'mow' ? .45 : ended && endKind === 'graze' ? .6 : 1;
      const grow = K.r * live * Math.max(0, 1 - live / (cap * cut)) * warm * wetTop * LIGHT[M] * (1 - old * (wet ? .75 : 1)) * (K.legume + (1 - K.legume) * clamp(.45 + nPool / 14, .45, 1)); live += grow;
      if (old >= .999 && !wet) { const g = live * .06; live -= g; dead += g; }
      else if (old > 0) { const g = live * old * .012; live -= g; dead += g; }
      cEt = et0 * .95 * clamp(live / (1300 * area)) * green * area * wetTop;
      const pctN = K.n0 + (K.n1 - K.n0) * clamp(live / (cap * .8)); nCover = live * pctN / 100;
      if (live > coverPeak) { coverPeak = live; peakN = nCover; peakDate = date; }
      const nUp = grow > 0 ? grow * pctN / 100 * (1 - K.legume * .8) : 0; nPool = Math.max(0, nPool - nUp);
    }
    const kill = (frac, effOf) => { const gone = live * frac, pctN = K.n0 + (K.n1 - K.n0) * clamp(live / Math.max(1, cap * .8)); live -= gone; return { gone, n: gone / 2000 * pan(pctN) * effOf }; };
    if (K.max && !ended && day === md(P.cover.endDate) && live > 60) {
      let how = P.cover.end; const grazers = sheepOn(n) || (how === 'graze' && sh.count > 0 && Math.abs(shA - n) < 45);
      if (how === 'graze' && !grazers) { ev(date, 'cover', 'No sheep in this block to graze it', 'The plan says to graze the cover crop, but no sheep are here on this date. It is mowed instead.', 'watch'); how = 'mow'; }
      ended = date; endKind = how;
      const lb = r0(live), say = `about ${lb.toLocaleString('en-US')} lb of dry growth per acre`;
      if (how === 'mow') { const k = kill(.72 * half, .85); dead += k.gone; slowN.push({ lb: k.n, t: 0 }); mown = true; lastMow = n; mowN = 1; ev(date, 'cover', 'Mow the cover crop', `There is ${say}. The clippings feed the soil.`, 'info'); }
      if (how === 'till') { const k = kill(half, 1.05); om += k.gone * 1.35 * .1 / 36000; dead *= 1 - half; tilled = 150; slowN.push({ lb: k.n, t: 0 }); work(1.2, 2); ev(date, 'cover', 'Till in the cover crop', `There is ${say}. Nitrogen comes free over the next 4 to 10 weeks, and the soil is bare until fall.`, 'watch'); }
      if (how === 'roll') { const k = kill(half, .7); dead += k.gone; slowN.push({ lb: k.n, t: 0 }); if (half === 1) rolled = true; work(.6, 1); ev(date, 'cover', 'Roll the cover crop flat', `There is ${say}. It shades the soil as mulch into summer.`, 'info'); }
      if (how === 'graze') ev(date, 'cover', 'Sheep start on the cover crop', `There is ${say} to eat.`, 'info');
      if (how === 'leave') ev(date, 'cover', 'Cover crop left to finish', 'It sets seed, dries, and stands as straw. Dry standing cover can carry fire near buildings in summer.', 'watch');
    }
    if (ended && endKind === 'mow' && n - lastMow > 24 && live > 650 * area && mowN < 6) { const k = kill(.6 * half, .8); dead += k.gone; slowN.push({ lb: k.n, t: 0 }); mown = true; lastMow = n; mowN++; }
    if (mown) { S.mowPasses++; work(.7, 1); }

    // ---- sheep
    let here = sheepOn(n) ? sh.count : 0; const leafy = planted && dev >= .93 && dev < 4.75; let browse = 0;
    if (here && leafy && !sh.inSeason) { if (sheepWas) ev(date, 'sheep-out', 'Move the sheep out of the vines', 'Buds are swelling. Sheep eat new shoots, so they go to the open ground until the leaves drop.', 'watch'); here = 0; }
    if (here && !sheepWas) { ev(date, 'sheep-in', `${here} sheep go in`, planted ? (youngV ? 'These vines are under 4 years old and at sheep height. Keep every grow tube upright, or fence the rows, and watch for chewed buds and bark.' : 'They clean up under the vines while the buds are asleep.') : 'Move the fence often so they eat evenly and the ground can rest.', planted && youngV ? 'watch' : 'info'); if (planted && spray.on && spray.product === 'copper') ev(date, 'copper', 'Copper and sheep do not mix', 'Copper from the last sprays can still be on the grass. Wait for at least an inch of rain and fresh growth first.', 'high'); }
    if (!here && sheepWas && !leafy) ev(date, 'sheep-end', 'Sheep move on', 'Let the ground rest 4 to 6 weeks before they come back.', 'info');
    let feedDays = 0;
    if (here) {
      const want = here * HEAD.eat / acres, usable = Math.max(0, live + dead * .35 - 350 * area), got = Math.min(want, usable), fromLive = Math.min(got, Math.max(0, live - 200 * area)); feedDays = usable * .55 / (want || 1);
      live = Math.max(0, live - fromLive * HEAD.waste); dead = Math.max(0, dead - (got - fromLive)); dead += fromLive * (HEAD.waste - 1);
      if (got < want * .95) { S.hayLb += (want - got) * acres; ev(date, 'hay', 'The sheep need hay', 'Not enough is growing here to feed them.', 'watch', 45); }
      nPool += got * .02 * .5; S.sheepDays += here;
      if ((top + low) / (topCap + lowCap) > .93 && rain2 > .6) ev(date, 'wet-sheep', 'Too wet for sheep', 'Hooves pack soaked soil. Move them to firm ground for a few days.', 'watch', 30);
      if (planted && leafy) { browse = clamp(here / acres * (youngV ? .02 : .008), 0, .25); shoot *= 1 - browse; browsed = Math.min(.9, browsed + browse * .16); if (youngV) height = Math.max(12, height - browse * 6); ev(date, 'browse', 'Sheep are eating the vines', youngV ? 'Young vines are right at head height. This sets them back a year or more.' : 'They strip leaves and fruit they can reach.', 'high', 60); }
      if (P.underVine === 'sheep' && planted) weed *= .94;
    }
    sheepWas = here > 0;
    const standing = live + dead * .6, frac = clamp(1 - Math.exp(-(live + dead * .5) / (750 * area))) * area * (tilled > 0 && live < 200 ? .5 : 1);

    // ---- vine canopy
    let vineEt = 0, stress = 0, canopy = 0, shade = 0;
    if (planted && dev >= 1 && dev < 5) {
      const nf = clamp(.84 + nPool / 110, .84, 1.06), comp = 1 - clamp(live / (4500 * area)) * (youngV ? .3 : .15) - (weed / 100) * (youngV ? .25 : .08);
      const g = gdd, pot = 62 * (1 - Math.exp(-Math.pow(g / 720, 1.5)));
      stress = out.length ? out.at(-1).soil.stress : 0;
      if (dev < 3.05) { shoot += Math.max(0, pot - shootPot) * nf * comp * (.62 + .38 * ageFill) * clamp(1 - stress * 1.1) * clamp(.75 + store * .25); shootPot = pot; }
      const fall = dev > 4.5 ? clamp((dev - 4.5) / .5) : 0; canopy = clamp(shoot / 50 * Math.min(1, shoots / ([0, 3, 5, 10, 14, 16][L])) ** .5 * ageFill * (P.shootThin ? .94 : 1) * (P.leafPull === 'both' && dev > 2.1 ? .88 : P.leafPull === 'morning' && dev > 2.1 ? .94 : 1)) * (1 - fall);
      peakCanopy = Math.max(peakCanopy, canopy); shade = canopy * 32 * (7 / (+block.row_spacing_ft || 7));
      vineEt = et0 * Math.min(.85, .017 * shade);
    }

    // ---- water
    const bare = Math.max(0, 1 - frac - shade / 100), mulch = rolled || (dead > 1500 * area && live < 500) ? .55 : 1;
    let infil = Math.min(rain, 1.4 + frac * 1.6 + om * .15 + (tilled > 100 ? -.4 : 0)), runoff = rain - infil;
    if (P.cover.irrigated && !planted && M >= 4 && M <= 9 && top < topCap * .5) { const add = .4 / 7; infil += add; S.irrigationGal += add * GAL_PER_ACIN * acres / .75; ev(date, 'sprinkle', 'Sprinklers on the cover crop', `Keeping it green takes about ${r0(.4 * GAL_PER_ACIN * acres / .75 / 1000)} thousand gallons a week. Check that against the well and tank.`, 'watch', 150); }
    top += infil; let over = Math.max(0, top - topCap); top -= over; low += over; over = Math.max(0, low - lowCap); low -= over; if (over > 1) { runoff += over - 1; } const leach = Math.min(1, over);
    const evap = Math.min(top * .3, et0 * 1.05 * bare * mulch * clamp(top / topCap * 1.15) ** 2 + et0 * .08 * frac); top = Math.max(0, top - evap);
    const ct = Math.min(top * .4 + low * .1, cEt); top = Math.max(0, top - ct * .8); low = Math.max(0, low - ct * .2);
    let drip = 0;
    if (planted && P.irrigation.galPerVineWeek > 0 && day >= md(P.irrigation.start) && day <= md(P.irrigation.end) && dev >= 1) { drip = P.irrigation.galPerVineWeek * vpa / GAL_PER_ACIN / 7; S.irrigationGal += P.irrigation.galPerVineWeek / 7 * vines; if (dripTold !== date.slice(0, 4)) { dripTold = date.slice(0, 4); ev(date, 'drip', 'Start the drip', `${P.irrigation.galPerVineWeek} gallons per vine each week.`, 'info'); } }
    if (vineEt > 0) {
      const wT = clamp(2 / Math.max(2, root), .4, 1), av = wT * (top / topCap) + (1 - wT) * (low / lowCap), sup = clamp(av / .32), reach = clamp(.7 + root * .09, 0, 1);      // short roots reach less of the soil between vines
      const met = Math.min(1, sup * reach + drip * .9 / vineEt); stress = r3(clamp(1 - met)); const use = vineEt * met, soilUse = Math.max(0, use - drip * .9); top = Math.max(0, top - soilUse * wT); low = Math.max(0, low - soilUse * (1 - wT));
      top = Math.min(topCap, top + Math.max(0, drip * .9 - use) * .6); S.waterUsedIn += use;
      if (stress > .3 && dev < 4) { S.stressDays++; stressRun++; if (stressRun === 5) ev(date, 'stress', 'The vines are thirsty', youngV ? 'Young vines stop growing when they are short of water. Add drip or cut back the cover crop.' : 'Mild thirst after fruit set is fine. This is more than mild.', 'watch', 40); } else stressRun = 0;
    } else stress = 0;
    S.waterUsedIn += ct;
    const water = (top + low) / (topCap + lowCap);

    // ---- nitrogen and organic matter
    const act = clamp((tm - 40) / 35) * clamp(top / topCap * 1.6); nPool += om * 24 / 200 * act * (tilled > 60 ? 1.5 : 1);
    let rel = 0; for (const x of slowN) { const f = (x.t < 28 ? .024 : .008) * clamp((tm - 35) / 30, .1, 1.3); const lb = x.lb * f; x.t++; if (x.t < 90) { rel += lb; } } nPool = Math.max(0, nPool + rel);
    if (slowN.length > 8) slowN = slowN.filter(x => x.t < 90);
    if (dev >= 1.3 && dev < 4.5) { const u = Math.min(nPool * .03, .42 * canopy); nPool -= u; }
    if (rel > 0) S.nToVinesLb += rel; nPool -= nPool * leach * .06; nPool = Math.min(nPool, 140);
    const rot = dead * .0045 * clamp((tm - 36) / 30) * clamp(top / topCap * 1.6, .15, 1); dead = Math.max(0, dead - rot); om += (rot * 1.35 + live * .0005) * .13 / 36000 - om * (tilled > 0 ? .03 : .0085) / 365;
    if (tilled > 0) tilled--;

    // ---- fruit
    let berry = 0, color = 0, lb = 0, pickDay = false;
    if (planted && dev >= 1 && dev < 4) {
      const eff = d.tmin - (live > 700 * area && frac > .3 ? 1.5 : 0);
      if (dev < 2.6 && eff < 31.5) { const k = clamp((31.5 - eff) / 7) * Math.max(0, .75 - frostLoss) * .8; frostLoss += k; S.frostDays++; shoot *= 1 - k * .7; ev(date, 'frost', `Frost: ${r0(d.tmin)}°F with green shoots out`, `Expect to lose roughly ${r0(k * 100)}% of the crop. Second buds bring back some.${eff < d.tmin ? ' Tall cover crop made it colder.' : ''}`, 'high', 3); }
      if (dev >= 1.9 && dev < 2.22) { bloomN++; bloomBad += (tm < 58 ? .5 : 0) + (rain > .1 ? .6 : 0) + (d.tmax > 95 ? .4 : 0); }
      if (d.tmax >= 95) S.heatDays++;
      if (d.tmax >= 100 && dev >= 2.1) { burn = Math.min(.35, burn + (d.tmax - 98) * .0022 * (P.leafPull === 'both' ? 2.4 : 1) * (canopy < .4 ? 1.4 : 1)); ev(date, 'heat', `Heat: ${r0(d.tmax)}°F`, P.leafPull === 'both' ? 'Fruit on the afternoon side is bare and can burn.' : 'Water a day or two before the hottest day.', d.tmax >= 104 ? 'high' : 'watch', 8); }
      if (spray.on && spray.product === 'sulfur' && d.tmax >= 97 && n - lastSpray < 4) ev(date, 'burn', 'Hold the sulfur', 'Sulfur can burn leaves above about 95°F. Wait until it cools down.', 'watch', 20);
      const setK = clamp(1 - bloomBad / Math.max(6, bloomN) * .8, .35, 1);
      clusters = shoots * V.fert * [0, 0, .35, .9, .96, 1][L] * (1 - drop / 100 * (dev >= 2.12 ? 1 : 0)) * (1 - frostLoss);
      berry = dev < 2.05 ? 0 : dev < 3 ? .55 * clamp((dev - 2.05) / .75) : .55 + .45 * clamp((dev - 3) / .7);
      if (dev >= 2.05) lb = clusters * V.clusterLb * [0, .4, .6, .86, .95, 1][L] * (.62 + .38 * Math.min(1, peakCanopy * 1.15)) * setK * berry * (1 - burn) * (1 - pmLoad) * (1 - browsed) * (1 - clamp(stress - .4) * .3);
      if (dev >= 3) {
        const la = shoots * shoot / 48 * .27, full = lb / Math.max(.6, berry) / 2.2, bal = full > .02 ? clamp(la / full / .9, .45, 1.12) : 1.12;
        const T = clamp((tm - 50) / 19, 0, 1.1) * (d.tmax > 100 ? .75 : 1); brix += .37 * T * bal * clamp(1 - stress * .55) * (brix > V.brix - 2 ? .85 : 1) - (rain > .4 ? .25 : 0);
        ta = Math.max(4.5, ta - (ta - 4.2) * .043 * T); color = clamp((brix - 8.5) / 8); dev = 3 + clamp((brix - b0) / (V.brix - b0), 0, .999);
        const force1 = day >= '10-28', ok = brix >= V.brix;
        if (ok || force1) {
          const vineLb = lb, tot = vineLb * vines; dev = 4; picked = true; pickDay = true;
          if (tot > 5) { const h = { date, lb: r0(tot), brix: r1(brix), tons: r2(tot / 2000), tonsPerAc: r2(tot / 2000 / acres) }; S.harvests.push(h); if (!S.harvest) { S.harvest = date; S.harvestLb = r0(tot); S.tons = h.tons; S.tonsPerAc = h.tonsPerAc; S.brixAtHarvest = h.brix; S.wineGal = r0(tot / 2000 * (V.color === 'red' ? 160 : 150)); } work(tot / 2000 / acres * 12);
            ev(date, 'harvest', ok ? 'Ready to pick' : 'Pick before the weather turns', `${r1(brix)}° Brix, TA about ${r1(ta)} g/L. About ${tot > 2000 ? r1(tot / 2000) + ' tons' : r0(tot) + ' lb'} from this block.`, ok ? 'info' : 'watch'); }
          else ev(date, 'nocrop', 'No crop this year', 'All the energy went into the trunk and roots.', 'info');
          store = clamp(.6 + canopy * .4 - stress * .3);
          lb = vineLb;
        }
      }
    }
    if (planted && dev >= 4) {
      if (dev < 5) { if (out.length && out.at(-1).dev >= 4) dev += (M >= 9 ? .008 : .004) + Math.max(0, 40 - d.tmin) * .003 + (day >= '11-10' ? .03 : 0); if (dev >= 5) { dev = 5; ev(date, 'leaf-fall', 'Leaves are down', 'The vines are asleep. Good time for soil work, cover crop and, on older vines, sheep.', 'info'); } }
    }
    if (planted && dev >= 1.05 && dev < 4.4) { const g = canopy * (1 - stress * .7) * (1 - clamp(lb * 2 / 40, 0, .35)); trunk += (youngV ? .0034 : .0014) * g; root = Math.min(depth + 2, root + (youngV ? .0085 : .0035) * g); if (height < 36) height = Math.min(36, height + .26 * g * (P.growTubes ? 1.1 : 1)); }

    // ---- disease and pest pressure
    const greenV = planted && dev >= 1 && dev < 4.7, risk = { mildew: 0, botrytis: 0, downy: 0, phomopsis: 0, pierces: 0, leafhopper: 0, mites: 0, mealybug: 0, gophers: 0, birds: 0, weeds: 0, erosion: 0, frost: 0, heat: 0 }; let rawPm = 0;
    if (greenV) {
      const good = H.mild >= 6; if (!pmOn) { pmStreak = good ? pmStreak + 1 : 0; pm = pmStreak * 20; if (pmStreak >= 3) pmOn = true; } else pm = clamp(pm + (good ? 20 : -10) - (d.tmax >= 95 ? 10 : 0), 0, 100); rawPm = pm;
      const inWin = shoot >= 4 && dev < 4 && brix < 13;
      if (spray.on && inWin && (n - lastSpray >= spray.intervalDays || (rain > 1 && n - lastSpray > 3))) { lastSpray = n; S.sprays++; work(.6, 1); }
      const since = n - lastSpray, prot = spray.on && since < 40 ? sprayEff * clamp(1.15 - Math.pow(since / 17, 2)) : 0, open = (P.leafPull === 'both' ? .8 : P.leafPull === 'morning' ? .88 : 1) * (P.shootThin ? .92 : 1);
      const past = rep('mildew', n); risk.mildew = clamp(pm * (.62 + .38 * canopy) * (dev < 3 ? 1 : dev < 4 ? .55 : .3) * (1 - prot) * open + past * .15, 0, 100);
      if (dev >= 1.9 && dev < 2.7 && risk.mildew > 40) pmLoad = Math.min(.45, pmLoad + (risk.mildew - 40) * .00028);
      if (rawPm >= 60 && (out.at(-1)?.raw.mildew ?? 0) < 60) ev(date, 'mildew', 'Mildew weather', spray.on ? `The mildew index reaches ${pm}. Tighten the spray interval to about 7 days until it drops.` : `The mildew index reaches ${pm} and nothing is protecting the vines.`, spray.on ? 'watch' : 'high', 14);
      const ix = broome(H.wet, H.wetC), hit = ix <= 0 ? clamp((ix + 3) * 3, 0, 8) : ix < .5 ? 10 + ix * 50 : ix < 1 ? 35 + (ix - .5) * 60 : Math.min(100, 65 + (ix - 1) * 14), sus = dev >= 1.95 && dev < 2.2 ? .7 : dev >= 3 && dev < 4 ? .45 + clamp((brix - 10) / 12) * .55 : .18;
      bot = Math.max(bot * .84, hit); risk.botrytis = clamp(bot * sus * V.rot * (.75 + .35 * canopy) * open + rep('botrytis', n) * .15, 0, 100); if (risk.botrytis >= 60) ev(date, 'botrytis', 'Rot weather', `About ${r0(H.wet)} hours of wetness at mild temperatures. Check tight clusters in 5 to 7 days.`, 'high', 12);
      const primary = tm >= 50 && rain2 >= .4 && shoot >= 4; dow = Math.max(dow * .9, primary ? clamp((tm - 45) / 20) * clamp(rain2 / .9, .5, 1) * 75 : 0); risk.downy = clamp(dow * (dev < 3 ? 1 : .5) * (spray.on && spray.product === 'copper' ? .45 : 1), 0, 100);
      pho = Math.max(pho * .93, dev < 1.45 && rain > .05 ? clamp(H.wet / 14) * 85 : 0); risk.phomopsis = clamp(pho * (dev < 1.8 ? 1 : .5) * (spray.on && spray.product === 'sulfur' && since < 10 ? .7 : 1), 0, 100); if (risk.phomopsis >= 60) ev(date, 'phomopsis', 'Wet shoots after budbreak', 'Phomopsis spreads in this weather. Look for black spots in 3 to 4 weeks.', 'watch', 20);
      const spring = M < 5 ? 1 : M < 7 ? .55 : .3; risk.pierces = clamp(20 * spring * clamp((d.tmax - 55) / 15) * (youngV ? 1.35 : 1) * clamp(1.15 - winterCold / 90, .55, 1.15) + rep('pierces', n) * .3, 0, 100);
      if (M >= 2) lhdd += g50; const gen = lhdd / 980, wave = .6 + .4 * Math.cos(2 * Math.PI * (gen - .85)); risk.leafhopper = clamp((8 + 17 * gen) * wave * (.4 + .8 * canopy) * (dev > 1.4 ? 1 : .3) * (P.cover.end === 'till' ? 1.1 : 1) + rep('leafhopper', n) * .3, 0, 100);
      mite = clamp(mite * .955 + clamp((tm - 66) / 12) * clamp((76 - d.rh) / 26) * (1 + stress) * (live > 400 ? .8 : tilled > 0 ? 1.35 : 1) * 4.2, 0, 100); risk.mites = clamp(mite + rep('mites', n) * .3, 0, 100);
      risk.mealybug = clamp(clamp((lhdd - 600) / 2600) * 26 + rep('mealybug', n) * .7, 0, 100);
      risk.birds = dev >= 3 && dev < 4 && lb > .05 ? clamp((brix - 8) * 4.2 + (acres < .5 ? 18 : 6), 0, 95) : 0;
      if (dev < 2.6) { const e = d.tmin - (live > 700 * area ? 1.5 : 0); risk.frost = clamp((38.5 - e) * 12, 0, 100); }
      risk.heat = clamp((d.tmax - 88) * 5.2 * (youngV ? 1.1 : 1), 0, 100);
    }
    const lush = clamp(live / (2600 * area)); risk.gophers = clamp(14 + lush * (18 + K.legume * 26) + (M >= 1 && M <= 5 ? 9 : 0) + (youngV ? 6 : 0) + (planted && P.underVine === 'mulch' ? 6 : 0) - (tilled > 0 ? 14 : 0) + rep('gophers', n) * .55, 0, 100);
    const wg = clamp((tm - 42) / 25) * clamp(top / topCap * 1.7); weed = clamp(weed + wg * 1.15 * (1 - lush * .45) * (P.underVine === 'mulch' ? .45 : 1), 0, 100);
    if (planted && P.underVine !== 'sheep' && P.underVine !== 'mulch' && (day === '03-20' || day === '05-05' || day === '06-20')) { weed *= { hand: .22, mow: .4, cultivate: .25 }[P.underVine] ?? .3; P.underVine === 'hand' ? work(9 * (youngV ? 1.2 : 1)) : work(1.2, 1); if (P.underVine === 'cultivate') om -= .0012; }
    if (planted && P.underVine === 'mulch' && day === '03-20') { weed *= .3; work(14, 1); }
    if (!planted && (mown || tilled === 149)) weed *= .5; if (M > 6 && water < .3) weed *= .985;
    risk.weeds = clamp(weed + rep('weeds', n) * .2, 0, 100);
    const lossF = Math.exp(-3.2 * frac * (K.hold || .3)) * (tilled > 0 ? 1.5 : 1), hard = Math.max(0, rain - .35) + runoff * 1.5; ero = Math.max(ero * .7, clamp(hard * 62 * lossF, 0, 100)); risk.erosion = r0(ero); if (hard > 0) S.soilLostTons += hard * lossF * .55 * acres;
    if (ero >= 60) ev(date, 'erosion', 'Soil is washing', `${r1(rain)} inches of rain on open ground.`, 'high', 14);
    for (const k in risk) risk[k] = r0(risk[k]);

    // ---- what the ground looks like
    floor = here ? 'grazed' : rolled ? 'rolled' : tilled > 0 && live < 250 ? 'tilled' : ended && endKind === 'mow' && live > 120 ? 'mowed' : live > 200 || (live > 40 && M >= 9) ? 'cover' : dead > 350 ? 'residue' : 'bare';
    const stage = pickDay ? 'harvest' : !planted || dev < 1 || dev >= 5 ? 'dormant' : dev < 1.2 ? 'budbreak' : dev < 1.9 ? 'shoot_growth' : dev < 2.18 ? 'bloom' : dev < 3 ? 'berry_growth' : dev < 3.85 ? 'veraison' : dev < 4 ? 'harvest' : 'postharvest';
    const oDev = pickDay ? 3.999 : dev;
    if (day === '12-15' && planted && dev >= 4) dev = 0;
    const hIn = rolled ? 2 : ended && endKind === 'mow' ? Math.min(12, 2.5 + live / (cap || 1) * K.hi) : K.hi * Math.pow(clamp(live / (cap || 1)), .8);
    out.push({
      date, src: d.src, leafYear: leaf, stage, dev: r3(day === '12-15' ? dev : oDev), gdd: r0(gdd), canopy: r3(canopy), shootIn: dev >= 1 && dev < 5 ? r1(shoot) : 0, leafAreaM2: dev >= 1 && dev < 5 ? r2(shoots * shoot / 48 * .27 * (canopy > 0 ? 1 : 0)) : 0,
      trunkIn: r2(trunk), heightIn: r0(height), rootFt: r2(root), clusters: oDev >= 1.6 && oDev < 4 ? r1(clusters) : 0, berry: r3(berry), color: r3(color), brix: oDev >= 3 && oDev < 4 ? r1(brix) : 0, ta: oDev >= 3 && oDev < 4 ? r1(ta) : 0, ph: oDev >= 3 && oDev < 4 ? r2(2.78 + .78 * Math.pow(clamp((21 - ta) / 15), 1.15)) : 0, lbVine: r2(lb),
      soil: { water: r3(water), stress, nLb: r1(nPool), om: r3(om) },
      cover: { kind: P.cover.kind, biomass: r0(live), residue: r0(dead), heightIn: r1(live > 20 ? hIn : 0), frac: r3(frac), living: live > 60, greenness: r2(live > 60 ? green : 0), nLb: r1(live > 60 ? nCover : 0) },
      sheep: { count: here, feedDays: r0(feedDays) }, floor, rain, tmax: d.tmax, tmin: d.tmin, risk, raw: { mildew: rawPm },
    });
  }
  S.coverPeakLb = r0(coverPeak); S.coverPeakDate = peakDate; S.coverNLb = r0(peakN); S.nToVinesLb = r0(S.nToVinesLb); S.omChange = r3(om - om0); S.waterUsedIn = r1(S.waterUsedIn); S.irrigationGal = r0(S.irrigationGal); S.labourHr = r0(S.labourHr); S.hayLb = r0(S.hayLb); S.soilLostTons = r1(S.soilLostTons);
  return { days: out, events, summary: S };
}

// Highest risks on a date, looking a week ahead so a warning comes before the trouble.
export function topRisks(run, date, n = 3) {
  const a = run.days.findIndex(d => d.date >= date); if (a < 0) return [];
  return Object.entries(RISKS).map(([id, R]) => { let v = 0, on = date; for (const d of run.days.slice(a, a + 8)) if (d.risk[id] > v) { v = d.risk[id]; on = d.date; } return { id, name: R.name, v, now: run.days[a].risk[id], date: on, level: riskLevel(v), todo: R.todo, where: R.where }; })
    .filter(x => x.v >= 15).sort((x, y) => y.v - x.v).slice(0, n);
}

// ---------- where in the block: nearby trees, buildings, roads, edges and past reports
const inside = (x, y, P) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > y) !== (P[j][1] > y) && x < (P[j][0] - P[i][0]) * (y - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) c = !c; return c; };
const segD = (x, y, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)); return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy); };
const lineD = (x, y, L, closed) => { let m = 1e9; for (let i = 0; i < L.length - (closed ? 0 : 1); i++) m = Math.min(m, segD(x, y, L[i], L[(i + 1) % L.length])); return m; };
export function riskGrid({ block, state, risk, features = [], reports = [] }) {
  const poly = block.polygon || []; if (poly.length < 3) return { cells: [], cellFt: 0, why: ['This block has no outline yet.'] };
  const la0 = poly.reduce((s, p) => s + p[0], 0) / poly.length, lo0 = poly.reduce((s, p) => s + p[1], 0) / poly.length, ky = 364567, kx = 364567 * Math.cos(la0 * Math.PI / 180), xy = p => [(p[1] - lo0) * kx, (p[0] - la0) * ky];
  const P = poly.map(xy), xs = P.map(p => p[0]), ys = P.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), cell = Math.max(12, Math.sqrt((x1 - x0) * (y1 - y0) / 900));
  const F = features.map(f => ({ ...f, pts: (f.polygon || f.line || []).map(xy) })).filter(f => f.pts.length > 1), trees = F.filter(f => f.kind === 'trees'), builds = F.filter(f => f.kind === 'building'), roads = F.filter(f => f.kind === 'road');
  const dist = (l, x, y, closed = true) => { let m = 1e9, w = null; for (const f of l) { const d = closed && inside(x, y, f.pts) ? 0 : lineD(x, y, f.pts, closed); if (d < m) { m = d; w = f; } } return [m, w]; };
  const near = (d, r) => Math.exp(-Math.pow(d / r, 2)), base = state?.risk?.[risk] || 0, reps = reports.filter(r => riskOfReport(r.what) === risk && r.lat != null).map(r => ({ p: xy([r.lat, r.lon]), sev: r.sev ?? 30, w: clamp(1 - Math.max(0, num(state?.date || r.date) - num(r.date)) / 400, .1, 1) }));
  const cells = [], why = new Set(), used = {}; const mark = (k, t, amt) => { if (amt > .12) used[k] = t; };
  for (let y = y0 + cell / 2; y < y1; y += cell) for (let x = x0 + cell / 2; x < x1; x += cell) {
    if (!inside(x, y, P)) continue;
    const edge = near(lineD(x, y, P, true), 28), [td, tw] = dist(trees, x, y), [rd] = dist(roads, x, y, false); let k = 1, add = 0;
    let shade = 0; for (const b of builds) { const d = lineD(x, y, b.pts, true), cy = b.pts.reduce((s, p) => s + p[1], 0) / b.pts.length; shade = Math.max(shade, near(d, (b.height_ft || 16) * 2.6) * (cy < y ? 1 : .35)); } const treeShade = near(td, 55), sh = Math.max(shade, treeShade * .8);
    if (risk === 'mildew' || risk === 'botrytis' || risk === 'phomopsis' || risk === 'downy') { k = .82 + sh * .8; if (shade > .3) mark('b', 'The side beside the building is shaded and dries slowly.', shade); if (treeShade > .3) mark('t', 'Rows near the trees get less sun and air.', treeShade); }
    else if (risk === 'pierces') { const rip = trees.filter(f => f.riparian), [d] = dist(rip, x, y), c = near(d, 190); k = .5 + c * 1.35; add = state?.risk?.pierces > 0 ? c * 5 : 0; mark('c', 'Sharpshooters move in from the creekside trees, so the nearest rows come first.', c); }
    else if (risk === 'mites') { const c = near(rd, 45); k = .75 + c * .95; mark('r', 'Dust from the gravel drive settles on the closest rows.', c); }
    else if (risk === 'heat') { const c = near(rd, 22); k = .9 + c * .2 - treeShade * .35; mark('r', 'Gravel throws heat back at the closest vines.', c); }
    else if (risk === 'birds') { const c = near(td, 90); k = .7 + c * .6 + edge * .35; mark('t', 'Birds wait in the trees and feed on the nearest rows.', c); mark('e', 'Outside vines are hit first.', edge); }
    else if (risk === 'gophers') { k = .8 + edge * .5 + near(td, 60) * .15; mark('e', 'Gophers move in from the edges and headlands.', edge); }
    else if (risk === 'leafhopper' || risk === 'mealybug') { k = .85 + edge * .35 + near(td, 80) * .2; mark('e', 'Outside rows pick them up first.', edge); }
    else if (risk === 'weeds') { k = .85 + edge * .4; mark('e', 'Headlands and edges seed the rest of the block.', edge); }
    else if (risk === 'erosion') { k = .8 + edge * .35 + near(rd, 30) * .3; mark('r', 'Water comes off the drive and row ends.', near(rd, 30)); }
    else if (risk === 'frost') { k = .92 + treeShade * .22 + shade * .1; mark('t', 'Trees can hold cold air in place.', treeShade); }
    let hist = 0; for (const r of reps) hist = Math.max(hist, near(Math.hypot(x - r.p[0], y - r.p[1]), 45) * r.sev * r.w); if (hist > 4) why.add('It has been reported here before.');
    cells.push({ lat: la0 + y / ky, lon: lo0 + x / kx, v: r0(clamp(base * k + add + hist * .6, 0, 100)) });
  }
  Object.values(used).forEach(t => why.add(t)); if (!features.length) why.add('No trees, roads or buildings are mapped, so the spread is mostly even.'); if (risk === 'frost' || risk === 'erosion') why.add('The slope of the land is not in the model. You know the low spots better than it does.');
  return { cells, cellFt: r1(cell), why: [...why] };
}

// ---------- the cellar: how a ferment should run from here
export const brixToSg = b => 1 + b / (258.6 - b / 258.2 * 227.1);
export const sgToBrix = s => -616.868 + 1111.14 * s - 630.272 * s * s + 135.997 * s * s * s;
export function simulateFerment({ brix = 23, color = 'red', tempF, yan = 180, yeast = '', start, readings = [] }) {
  const T0 = +tempF || (color === 'white' ? 62 : 80), begin = start || readings[0]?.date || isoOf(num(new Date().toISOString().slice(0, 10)));
  const R = readings.map(r => ({ ...r, b: r.brix != null && r.brix !== '' ? +r.brix : r.sg ? sgToBrix(+r.sg) : null })).filter(r => r.date >= begin && Number.isFinite(r.b)).sort((a, b) => a.date < b.date ? -1 : 1);
  // Peak speed in °Brix a day: about 1.6 at 60°F and 4.5 at 80°F, slowing as sugar runs out and alcohol climbs.
  const rateAt = f => { const c = C(f); return c < 7 || c > 39 ? 0 : 1.55 * Math.exp(.092 * (c - 15.5)) * (c > 34 ? (39 - c) / 5 : 1); }, food = clamp(yan / 160, .45, 1.12), dry = -1.6;
  let b = +brix, X = .06, k = 1, t = T0; const days = [], n0 = num(begin), by = Object.fromEntries(R.map(r => [r.date, r])), last = R.at(-1), tol = /dv10|ec.?1118|prise/i.test(yeast) ? 18 : 16; let dryDate = null, prev = { n: n0, b }, stuck = false;
  const step = (b0, X0, f, kk) => { const r = rateAt(f); let x = X0, y = b0; for (let h = 0; h < 4; h++) { x += x * (1 - x) * clamp(r / 2.2, 0, 2.2) * .4; const left = Math.max(0, y - dry), abv = (brix - y) * .55; y -= r * x * food * kk * left / (left + 2.5) * clamp(1.35 - abv / tol, .2, 1) * .25; } return [y, x]; };
  for (let i = 0; i < 120; i++) {
    const date = isoOf(n0 + i), r = by[date]; if (r) { if (r.tempF) t = +r.tempF; const drop = prev.b - r.b, model = prev.b - b; if (n0 + i - prev.n >= 1 && model > .5 && drop >= 0) k = clamp(k * drop / model, .15, 3); b = r.b; if (b < brix - 2) X = Math.max(X, .7); prev = { n: n0 + i, b }; }
    const sg = brixToSg(b); days.push({ date, brix: r1(b), sg: r3(sg), tempC: r1(C(t)), abv: r1(clamp((brixToSg(brix) - sg) * 131.25, 0, 20)), measured: !!r }); if (b <= -1 && !dryDate) dryDate = date; if (b <= dry + .15 && (!last || date >= last.date)) break;
    const was = b; [b, X] = step(b, X, t, k); if (i > 12 && b > 1 && was - b < .06 && (!last || date > last.date)) { stuck = true; if (i > 45) break; }
  }
  const note = !dryDate ? (stuck ? 'At this pace it stalls before it is dry. Warm it a few degrees and check the nitrogen.' : 'It does not reach dry in this forecast.') : last && last.b <= -1 ? 'Dry, going by your last reading.' : T0 > 90 ? 'Hot enough to stress the yeast. Cool it below 90°F.' : yan < 140 ? 'The yeast food is low (under 140). Watch for a rotten-egg smell and a slow finish.' : R.length > 1 ? 'Adjusted to match your readings.' : 'An estimate from temperature and sugar. Add readings and it adjusts.';
  return { days, dryDate, note };
}

// ---------- small sheep, honest numbers
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function sheepPlan({ count = 6, blocks = [], barn = null, arrive = null }) {
  const eat = count * HEAD.eat, all = blocks.flatMap(b => b.run.days.map(d => d.date)), first = all.length ? all.reduce((a, b) => a < b ? a : b) : '2027-01-01', from = arrive || blocks.map(b => b.run.days.find(d => d.sheep.count)?.date).filter(Boolean).sort()[0] || first;
  const months = [...new Set(all.filter(d => d >= from.slice(0, 7)).map(d => d.slice(0, 7)))].sort(), isOpen = b => b.run.days.every(d => d.leafYear == null), monthly = [], left = Object.fromEntries(blocks.map((b, i) => [i, 0]));
  let hayAll = 0, acresOpen = 0; blocks.forEach(b => { if (isOpen(b)) acresOpen += +b.block.area_acres || 0; });
  for (const m of months) {
    const nDays = blocks[0].run.days.filter(d => d.date.startsWith(m) && d.date >= from).length || 0; if (!nDays) continue; const opts = [];
    blocks.forEach((b, i) => { const D = b.run.days.filter(d => d.date.startsWith(m) && d.date >= from); if (!D.length) return; const open = isOpen(b), asleep = D.every(d => d.dev < .93 || d.dev >= 4.75), leaf = D[0].leafYear || 0, ac = +b.block.area_acres || 1, mid = D[D.length >> 1], food = Math.max(0, (mid.cover.biomass + mid.cover.residue * .35 - 350) * ac * .5 - left[i]); opts.push({ i, open, asleep, leaf, ac, food, name: b.block.label || b.block.name, old: leaf >= 4 }); });
    const best = opts.filter(o => o.open || (o.asleep && o.old)).sort((a, b) => (b.food > eat * nDays) - (a.food > eat * nDays) || (a.open ? 1 : 0) - (b.open ? 1 : 0) || b.food - a.food)[0] || opts.filter(o => o.asleep).sort((a, b) => b.food - a.food)[0];
    const need = eat * nDays, got = best ? Math.min(need, best.food) : 0; if (best) left[best.i] = left[best.i] * .6 + got; const hay = r0(Math.max(0, need - got)); hayAll += hay; const vines = opts.filter(o => !o.open), leafy = vines.some(o => !o.asleep);
    monthly.push({ month: m, label: MON[+m.slice(5) - 1] + ' ' + m.slice(0, 4), where: best ? best.name : 'Barn pen', grazeDays: r0(got / (eat || 1)), hayLb: hay, note: leafy ? 'Vines have leaves or buds: keep sheep out of them.' : vines.some(o => o.asleep && !o.old) ? 'Vines are asleep but still under 4 years old. Graze between them only with every trunk protected.' : hay ? 'Not enough growing, so feed hay.' : 'Plenty to eat.' });
  }
  const yearLb = eat * 365, grown = blocks.filter(isOpen).map(b => b.run.summary.coverPeakLb), acresNeeded = r1(yearLb / Math.max(500, (grown.length ? Math.max(...grown) : 2500) * .5)), day = d => d.toLocaleString('en-US');
  const share = acresOpen ? r0(eat * 30 / (Math.max(800, grown[0] || 2500) * acresOpen) * 100) : null;
  return {
    feedLbDay: r1(eat), waterGalDay: r1(count * HEAD.water), manureLbDay: r1(count * HEAD.manure), nLbSeason: r0(count * HEAD.n * 180), acresNeeded, monthly, hayLbYear: r0(hayAll),
    impacts: [
      { title: 'Slow, steady mowing', good: true, detail: `${count} sheep eat about ${r0(eat)} lb of dry feed a day.${share != null ? ` In a month that is about ${share}% of what the open ground grows at its peak, so you will still need the mower in spring.` : ' That will not keep up with spring growth on its own.'}`, source: SRC.eat },
      { title: 'Nitrogen moves, it is not made', good: true, detail: `They return most of the nitrogen they eat as manure, about ${r1(count * HEAD.n * 180)} lb over six months. It becomes usable faster than from mown clippings, but it is spread where they rest unless you move them.`, source: SRC.babydoll },
      { title: 'Easy on dry soil', good: true, detail: 'They are light with small hooves, far lighter than a tractor. Soaked soil is the exception: take them off for a few days after a big rain.', source: SRC.caff },
      { title: 'Fewer mower and trimmer passes', good: true, detail: 'In a North Coast trial Babydolls clipped the ground to 1 to 2 inches at 3 to 4 sheep per acre. At that rate six sheep suit about 1.5 to 2 acres at a time.', source: SRC.babydoll },
      { title: 'Young vines are at risk', watch: true, detail: 'California guidance is to protect vines under 4 years old well and start with older blocks. These vines are in third leaf in 2027, at head height for a Babydoll, and knocked-over grow tubes leave trunks bare to chewing.', source: SRC.caff },
      { title: 'Buds are candy', watch: true, detail: 'In the same trial, sheep ate new buds at budbreak and had to come out. Out by late February, back after the leaves drop.', source: SRC.babydoll },
      { title: 'Copper can kill them', watch: true, detail: 'Sheep store copper. Grass under copper-sprayed vines held 28 to 98 parts per million in one study, and about 15 is the danger line. Use sulfur or bicarbonate where they will graze, and copper-free minerals.', source: SRC.copper },
      { title: 'They come after spring', watch: true, detail: 'If they arrive in late May, the vines already have leaves, so the open ground is their pasture for the first summer. It dries by July without water, and that is when hay starts.', source: SRC.caff },
    ],
    rules: [
      'Out of the vines before the buds swell (late February). Back in after the leaves drop (late November).',
      'Keep them off vines under 4 years old unless every trunk is fenced or in a solid tube. That means the 2028 to 2029 winter for vines planted in 2025.',
      'Move the fence every few days, leave 3 to 4 inches standing, and rest each area 4 to 6 weeks.',
      'Off soaked ground after heavy rain.',
      'After any copper spray, wait for more than an inch of rain and new growth before they graze there. Use copper-free sheep minerals.',
      'If the fruit is certified organic, fresh manure has to be down 90 days before harvest, or 120 days if fruit touches the ground. Check with the certifier.',
      `Fresh water every day (about ${r0(count * HEAD.water)} gallons, more in heat), shade, and a predator-proof night pen.`,
    ],
    note: `Feeding ${count} all year on pasture alone takes about ${acresNeeded} acres of cover like yours, about ${day(r0(yearLb))} lb of dry feed.`,
  };
}
