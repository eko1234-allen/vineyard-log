// Measurement sheets: the vineyard measurements taught in viticulture coursework,
// grouped the way you'd take them in the field or send them to a lab.
//
// Each sheet lists its measurements (metric name, unit, how to read it). Metric
// names are what the Data page charts, so keep them stable once data exists.
// `when` = growth stages it suits (see guide.js STAGES); `minLeaf` / `maxLeaf`
// = vine ages it suits, so suggestions change as the young vines mature.
// Ranges in `hint` are common rules of thumb; confirm them against your course notes.
//
// To add a measurement: add a line to a sheet's `fields`. To add a sheet: copy one.

const ALL = ['dormant', 'budbreak', 'shoot_growth', 'bloom', 'berry_growth', 'veraison', 'harvest', 'postharvest'];
const GREEN = ['budbreak', 'shoot_growth', 'bloom', 'berry_growth', 'veraison', 'harvest'];

export const CATEGORIES = [
  ['soil', 'Soil and site'],
  ['nutrition', 'Vine nutrition'],
  ['water', 'Water status and irrigation'],
  ['growth', 'Phenology and vine growth'],
  ['canopy', 'Canopy'],
  ['winter', 'Pruning and vine balance'],
  ['crop', 'Crop and yield'],
  ['fruit', 'Fruit ripening and chemistry'],
  ['pests', 'Disease and pest scouting'],
  ['floor', 'Vineyard floor and weather'],
];

// f(metric, unit, hint, opts). opts.multi: type several readings, saved as mean, count and spread.
const f = (metric, unit, hint = '', opts = {}) => ({ metric, unit, hint, ...opts });
const M = { multi: true };

export const PROTOCOLS = [
  // ---------------- Soil and site
  { id: 'soil_test', cat: 'soil', name: 'Soil test (lab report)', when: ['dormant', 'postharvest'], every: 'Every 3 to 5 years, same depth and spots each time',
    method: 'Composite 15 to 20 cores per block at 0–12 in and 12–24 in. Log one sheet per depth and note the depth.',
    fields: [
      f('Soil pH', '', 'Grapes do well about 5.5–7.5; lime below 5.5'), f('Soil organic matter', '%'), f('Soil CEC', 'meq/100 g', 'Cation exchange capacity'),
      f('Soil P', 'ppm', 'Note the method (Olsen, Bray, Morgan)'), f('Soil K', 'ppm'), f('Soil Mg', 'ppm'), f('Soil Ca', 'ppm'),
      f('Soil K:Mg ratio', '', 'Above about 5 can limit Mg uptake'), f('Soil Na', 'ppm'), f('Soil B', 'ppm'), f('Soil Zn', 'ppm'),
      f('Soil EC', 'dS/m', 'Salinity; vines lose yield above about 1.5'), f('Soil nitrate-N', 'ppm'),
    ] },
  { id: 'soil_physical', cat: 'soil', name: 'Soil physical and rooting', when: ALL, every: 'Once per block, then when something changes',
    method: 'Soil pit or auger in each block. Texture by feel or lab.',
    fields: [
      f('Sand', '%'), f('Silt', '%'), f('Clay', '%'), f('Rooting depth', 'in'), f('Depth to restrictive layer', 'in', 'Hardpan, rock or water table'),
      f('Bulk density', 'g/cm³', 'Above about 1.6 restricts roots in most soils'), f('Infiltration rate', 'in/hr'), f('Soil penetration resistance', 'psi', 'Penetrometer; above about 300 psi restricts roots'),
      f('Soil temperature', '°F', '', M),
    ] },

  // ---------------- Nutrition
  { id: 'petiole_bloom', cat: 'nutrition', name: 'Petiole test at bloom', when: ['bloom'], minLeaf: 2, every: 'Every year at full bloom',
    method: 'Petioles from leaves opposite a basal cluster, 60–100 per block, same vines each year. Send to a lab.',
    fields: [
      f('Petiole N', '%'), f('Petiole nitrate-N', 'ppm', 'Bloom: about 500–1,200 adequate, under 350 low'), f('Petiole P', '%', 'Bloom: under 0.10 low'),
      f('Petiole K', '%', 'Bloom: about 1.5–2.5 adequate, under 1.0 low'), f('Petiole Ca', '%'), f('Petiole Mg', '%', 'Bloom: under 0.3 low'),
      f('Petiole B', 'ppm', 'Bloom: about 30–100 adequate, under 25 low'), f('Petiole Zn', 'ppm', 'Bloom: under 15 low'),
      f('Petiole Mn', 'ppm'), f('Petiole Fe', 'ppm'), f('Petiole Cu', 'ppm'),
    ] },
  { id: 'tissue_veraison', cat: 'nutrition', name: 'Petiole or leaf blade at veraison', when: ['veraison'], minLeaf: 2, every: 'Every year, or when bloom results look off',
    method: 'Youngest fully expanded leaves. Keep blade and petiole results separate and note which.',
    fields: [
      f('Veraison tissue N', '%'), f('Veraison tissue P', '%'), f('Veraison tissue K', '%', 'Veraison K is often the clearer K signal'),
      f('Veraison tissue Mg', '%'), f('Veraison tissue B', 'ppm'), f('Veraison tissue Zn', 'ppm'),
    ] },
  { id: 'leaf_color', cat: 'nutrition', name: 'Leaf color (chlorophyll meter)', when: GREEN, every: 'Every 2 to 3 weeks in season',
    method: 'SPAD or similar meter on the youngest fully expanded leaf, 20+ leaves per block.',
    fields: [f('Leaf SPAD', 'SPAD units', 'Compare blocks and years, not absolute', M), f('Leaves with deficiency symptoms', '%', 'Yellowing, interveinal chlorosis, marginal burn')] },

  // ---------------- Water
  { id: 'stem_wp', cat: 'water', name: 'Midday stem water potential', when: ['shoot_growth', 'bloom', 'berry_growth', 'veraison', 'harvest'], every: 'Weekly from fruit set to harvest',
    method: 'Bag a shaded leaf in foil at least 10 minutes, read with a pressure chamber, 1–3 pm. Enter as negative bars.',
    fields: [f('Stem water potential', 'bars', 'Above −10 no stress; −10 to −12 mild; −12 to −14 moderate; below −14 severe', M), f('Leaf water potential', 'bars', '', M)] },
  { id: 'soil_moisture', cat: 'water', name: 'Soil moisture', when: GREEN, every: 'Weekly, or before each irrigation',
    method: 'Probe or sensor at the same spots and depths each time.',
    fields: [f('Soil moisture', '%', 'Volumetric water content', M), f('Soil moisture tension', 'cbar', '', M)] },
  { id: 'irrigation', cat: 'water', name: 'Irrigation set', when: GREEN, every: 'Each irrigation',
    method: 'Hours run and emitter flow give gallons per vine.',
    fields: [f('Irrigation', 'gal/vine'), f('Irrigation hours', 'hr'), f('Emitter flow', 'gal/hr'), f('Crop coefficient (Kc)', '', 'Water use = ETo × Kc; ETo is on the Today page')] },

  // ---------------- Phenology and growth
  { id: 'phenology', cat: 'growth', name: 'Growth stage (phenology)', when: ALL, every: 'Weekly in spring, then at each stage',
    method: 'Modified Eichhorn-Lorenz (E-L) scale: 4 budbreak, 23 full bloom, 27 fruit set, 35 veraison, 38 harvest.',
    fields: [f('E-L stage', 'E-L', '', M), f('Budbreak', '%'), f('Bloom (caps off)', '%'), f('Veraison (colored berries)', '%')] },
  { id: 'young_vine', cat: 'growth', name: 'Young vine establishment', when: ['shoot_growth', 'bloom', 'berry_growth', 'veraison', 'postharvest', 'dormant'], maxLeaf: 4, every: 'Twice a season while training',
    method: 'Tag 10–20 vines per block and measure the same vines each time.',
    fields: [
      f('Trunk diameter', 'mm', 'Calipers 6 in above the graft union', M), f('Longest shoot length', 'in', '', M),
      f('Vines reaching the fruiting wire', '%'), f('Vine survival', '%'), f('Missing or dead vines', 'vines'),
    ] },
  { id: 'shoot_growth_rate', cat: 'growth', name: 'Shoot growth rate', when: ['shoot_growth', 'bloom', 'berry_growth'], every: 'Weekly',
    method: 'Mark shoot tips with tape, measure growth since last time. Slowing tips and tendrils signal water stress.',
    fields: [f('Shoot growth rate', 'in/week', '', M), f('Shoot tips actively growing', '%', 'Fewer active tips after fruit set is the goal')] },

  // ---------------- Canopy
  { id: 'shoot_counts', cat: 'canopy', name: 'Shoot counts and thinning', when: ['shoot_growth', 'bloom'], minLeaf: 2, every: 'Before and after shoot thinning',
    method: 'Count on 10+ vines per block.',
    fields: [f('Shoot count', 'per vine', '', M), f('Shoots per foot of row', 'per ft', 'About 4–6 for VSP', M), f('Non-count shoots', 'per vine', 'From base buds or old wood', M), f('Clusters per shoot', '', '', M)] },
  { id: 'point_quadrat', cat: 'canopy', name: 'Canopy density (point quadrat)', when: ['bloom', 'berry_growth', 'veraison'], minLeaf: 3, every: 'Once at fruit set and once at veraison',
    method: 'Push a thin rod through the fruit zone at 50+ points and record what it touches.',
    fields: [
      f('Leaf layer number', '', 'About 1.0–1.5 is ideal'), f('Canopy gaps', '%', 'About 20–40%'), f('Interior leaves', '%', 'Under about 10%'),
      f('Interior clusters', '%', 'Under about 40%'), f('Fruit-zone light', '% of full sun', 'PAR in the fruit zone vs open sky', M), f('Canopy height', 'in', '', M), f('Canopy width', 'in', '', M),
    ] },
  { id: 'leaf_area', cat: 'canopy', name: 'Leaf area and fruit ratio', when: ['berry_growth', 'veraison', 'harvest'], minLeaf: 3, every: 'Once a season',
    method: 'Estimate leaf area per vine (leaves per shoot × average leaf area × shoots). Ripening needs about 0.8–1.2 m² per kg of fruit.',
    fields: [f('Leaf area', 'm²/vine'), f('Leaf area to fruit ratio', 'm²/kg', 'About 0.8–1.2'), f('Leaves per shoot', '', '', M), f('Lateral shoots', 'per shoot', '', M)] },

  // ---------------- Pruning and balance
  { id: 'pruning', cat: 'winter', name: 'Pruning weights and buds', when: ['dormant'], minLeaf: 2, every: 'Every winter, same tagged vines',
    method: 'Weigh all 1-year cane prunings from 10–20 tagged vines. Count canes and buds left.',
    fields: [
      f('Pruning weight', 'lb/vine', 'Balanced vines: about 0.2–0.4 lb per foot of row', M), f('Cane count', 'per vine', '', M),
      f('Buds retained', 'per vine', '', M), f('Average cane weight', 'oz', 'About 0.7–1.4 oz (20–40 g) is balanced'),
      f('Ravaz index', '', 'Yield ÷ pruning weight; about 5–10 is balanced. Fill in once you have yield.'),
    ] },
  { id: 'bud_hardiness', cat: 'winter', name: 'Bud dissection and cold injury', when: ['dormant', 'budbreak'], every: 'Late winter, and after any hard freeze',
    method: 'Cut 50–100 buds per block crosswise. Brown primary = dead. Fruitful primaries show cluster primordia.',
    fields: [f('Primary bud injury', '%'), f('Secondary bud injury', '%'), f('Bud fruitfulness', 'clusters/bud'), f('Coldest temperature', '°F')] },

  // ---------------- Crop
  { id: 'crop_estimate', cat: 'crop', name: 'Crop estimate (yield components)', when: ['bloom', 'berry_growth', 'veraison'], minLeaf: 3, every: 'At fruit set or lag phase, then before harvest',
    method: 'Count clusters on 10+ vines; weigh 50+ clusters. The sheet works out pounds per vine and tons per acre from your block spacing.',
    fields: [
      f('Cluster count', 'per vine', '', M), f('Cluster weight', 'g', '', M), f('Berries per cluster', '', '', M), f('Berry weight', 'g', '', M),
      f('Fruit set', '%', 'Berries ÷ flowers'), f('Lag-phase multiplier', '', 'Final ÷ lag-phase cluster weight; about 2 is typical'),
    ],
    derive(v, block) {
      const out = [];
      if (v['Cluster count'] && v['Cluster weight']) {
        const lb = v['Cluster count'] * v['Cluster weight'] * (v['Lag-phase multiplier'] || 1) / 453.6;
        out.push({ metric: 'Estimated yield', value: +lb.toFixed(2), unit: 'lb/vine' });
        const vpa = vinesPerAcre(block);
        if (vpa) out.push({ metric: 'Estimated yield per acre', value: +(lb * vpa / 2000).toFixed(2), unit: 'tons/acre' });
      }
      return out;
    } },
  { id: 'harvest', cat: 'crop', name: 'Harvest yield', when: ['harvest'], minLeaf: 2, every: 'Each pick',
    method: 'Weigh every bin or the weigh tag from the winery. Total tons for the block makes the yield table on the Data page.',
    fields: [f('Yield', 'tons', 'Block total for this pick'), f('Yield per vine', 'lb/vine', '', M), f('Cluster count', 'per vine', '', M), f('Cluster weight', 'g', '', M), f('Fruit dropped', '%', 'Cluster thinning or green harvest')] },

  // ---------------- Fruit
  { id: 'fruit_chem', cat: 'fruit', name: 'Ripening sample (brix, pH, TA)', when: ['veraison', 'harvest'], minLeaf: 2, every: 'Weekly from veraison, twice a week near harvest',
    method: '200 berries per block from both sides of the row, top, middle and bottom of clusters. Crush, settle, measure the juice.',
    fields: [
      f('Brix', '°Bx', 'Harvest often 22–26', M), f('pH', '', 'About 3.2–3.6 for most table wines', M), f('TA', 'g/L', 'About 5–8 at harvest', M),
      f('Berry weight', 'g', '', M), f('YAN', 'mg/L', 'Yeast need about 140+'), f('Malic acid', 'g/L'), f('Tartaric acid', 'g/L'), f('Potassium (juice)', 'mg/L'),
    ],
    derive(v) {
      const out = [];
      if (v['Brix'] && v['TA']) out.push({ metric: 'Brix to TA ratio', value: +(v['Brix'] / v['TA']).toFixed(2), unit: '' });
      if (v['Brix'] && v['pH']) out.push({ metric: 'Brix × pH²', value: Math.round(v['Brix'] * v['pH'] * v['pH']), unit: '', });
      if (v['Brix']) out.push({ metric: 'Potential alcohol', value: +(v['Brix'] * 0.59).toFixed(1), unit: '% v/v' });
      return out;
    } },
  { id: 'fruit_phenolics', cat: 'fruit', name: 'Color, seeds and flavor ripeness', when: ['veraison', 'harvest'], minLeaf: 3, every: 'With ripening samples near harvest',
    method: 'Lab extract for color and tannin; seed color and taste by eye and mouth (score 1–4).',
    fields: [
      f('Anthocyanins', 'mg/g berry', 'Red varieties'), f('Total phenolics', 'AU/g'), f('Tannin', 'mg/g'), f('Seed browning', '%'),
      f('Berry sensory score', '1–4', 'Pulp, skin, seed and flavor ripeness', M), f('Shriveled or raisined berries', '%'), f('Sunburned clusters', '%'),
    ] },

  // ---------------- Pests and disease
  { id: 'disease_scout', cat: 'pests', spot: true, name: 'Disease scouting', when: GREEN, every: 'Weekly in season',
    method: 'Walk a set route; check 10 leaves and 10 clusters at each stop. Log one sheet per stop with its map spot to build the pressure heatmap, or one sheet per block. Incidence = % with any symptom; severity = % of area affected.',
    fields: [
      f('Powdery mildew on leaves', '% incidence'), f('Powdery mildew on clusters', '% incidence'), f('Powdery mildew severity', '%'),
      f('Botrytis bunch rot', '% incidence'), f('Sour rot', '% incidence'), f('Downy mildew', '% incidence'), f('Phomopsis', '% incidence'),
      f('Powdery mildew risk index', '0–100', 'Gubler-Thomas; Today page estimates it'),
    ] },
  { id: 'virus_trunk', cat: 'pests', spot: true, name: 'Virus and trunk disease survey', when: ['veraison', 'harvest', 'postharvest'], every: 'Every fall, vine by vine',
    method: 'Red cultivars show leafroll and red blotch best after veraison. Mark vines and record row and vine in the notes.',
    fields: [
      f('Leafroll-symptom vines', 'vines'), f('Red blotch-symptom vines', 'vines'), f("Pierce's disease vines", 'vines'),
      f('Trunk disease vines', 'vines', 'Eutypa, Botryosphaeria, Esca dieback'), f('Vines removed or replanted', 'vines'),
    ] },
  { id: 'insect_scout', cat: 'pests', spot: true, name: 'Insect and mite scouting', when: GREEN, every: 'Every 1–2 weeks in season',
    method: 'Leaf counts on 20+ leaves per block; trap counts weekly.',
    fields: [
      f('Leafhopper nymphs', 'per leaf', '', M), f('Spider mites', 'per leaf', '', M), f('Mealybug-infested vines', '%'),
      f('Sharpshooter trap count', 'per trap'), f('Moth trap count', 'per trap', 'European grapevine moth, grape berry moth'), f('Bird or wildlife damage', '%'),
    ] },

  // ---------------- Floor and weather
  { id: 'floor', cat: 'floor', name: 'Cover crop and weeds', when: ['dormant', 'budbreak', 'shoot_growth'], every: 'Before mowing or tilling each spring',
    method: 'Clip a 1 ft² square in 5+ spots, dry and weigh. Estimate ground cover by eye.',
    fields: [f('Cover crop biomass', 'lb/acre (dry)', '', M), f('Ground cover', '%'), f('Weed cover in vine row', '%'), f('Legume share of cover', '%')] },
  { id: 'site_weather', cat: 'floor', name: 'On-site weather readings', when: ALL, every: 'When you read the gauge or thermometer',
    method: 'Your own gauge and thermometer, to check the forecast model against the site.',
    fields: [f('Rainfall (gauge)', 'in'), f('Minimum temperature (site)', '°F'), f('Maximum temperature (site)', '°F'), f('Frost protection hours', 'hr')] },
];
export const PROTOCOL = Object.fromEntries(PROTOCOLS.map(p => [p.id, p]));

export function vinesPerAcre(block) {
  const r = Number(block?.row_spacing_ft), v = Number(block?.vine_spacing_ft);
  return r > 0 && v > 0 ? 43560 / (r * v) : null;
}

// Parse "18.5 19 20.2" or "18.5, 19" into stats.
export function parseReadings(s) {
  const xs = String(s || '').split(/[\s,;]+/).filter(Boolean).map(Number).filter(Number.isFinite);
  if (!xs.length) return null;
  const n = xs.length, mean = xs.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : null;
  return { value: +mean.toFixed(4), n, sd: sd == null ? null : +sd.toFixed(4) };
}

// Sheets that fit a block now, from its growth stage and vine age.
export function suggestFor(block, stage, leaf) {
  if (block.status && block.status !== 'active') return PROTOCOLS.filter(p => ['soil_test', 'soil_physical', 'floor'].includes(p.id));
  return PROTOCOLS.filter(p => p.when.includes(stage) && (!p.minLeaf || !leaf || leaf >= p.minLeaf) && (!p.maxLeaf || !leaf || leaf <= p.maxLeaf));
}

// Disease and pest pressure: how strongly each scouting value shows on the heatmap (0 to 1).
export const PEST_METRICS = PROTOCOLS.filter(p => p.cat === 'pests').flatMap(p => p.fields.map(x => x.metric));
export function pressure(m) {
  const v = Number(m.value), u = m.unit || '';
  if (!Number.isFinite(v) || v <= 0) return 0;
  const k = /%|0–100/.test(u) ? 100 : u === 'vines' ? 10 : u === 'per leaf' ? 5 : u === 'per trap' ? 20 : 100;
  return Math.min(1, v / k);
}
