// Photos to take: a reminder list that keeps the photo record complete, by growth stage and vine age.
// `days` = how long a photo counts as done before it's due again. `perBlock` = one per block.
// Tap one in the app and the photo is saved with the item's tag, so the list knows it's done.

const ALL = ['dormant', 'budbreak', 'shoot_growth', 'bloom', 'berry_growth', 'veraison', 'harvest', 'postharvest'];

export const PHOTO_LIST = [
  { id: 'photo-point', title: 'Same-spot photo of the block', why: 'Stand in the same spot each month, same direction. Over the years it shows how the block grows.', when: ALL, days: 30, perBlock: true, fallow: true },
  { id: 'budbreak', title: 'Buds breaking', why: 'Dates budbreak and shows frost damage.', when: ['budbreak'], days: 21, perBlock: true },
  { id: 'shoots', title: 'Shoots and training', why: 'Shows shoot growth and how the young vines are being trained.', when: ['shoot_growth'], days: 21, perBlock: true },
  { id: 'bloom', title: 'Flowers at bloom', why: 'Dates bloom; bloom weather sets this year\'s crop.', when: ['bloom'], days: 30, perBlock: true, minLeaf: 2 },
  { id: 'fruit-set', title: 'Clusters after fruit set', why: 'Shows how well the clusters set (shatter, hens and chicks).', when: ['bloom', 'berry_growth'], days: 30, perBlock: true, minLeaf: 2 },
  { id: 'canopy', title: 'Canopy from the row middle, both sides', why: 'Shows canopy density and fruit exposure before and after leaf pulling.', when: ['berry_growth', 'veraison'], days: 30, perBlock: true },
  { id: 'veraison', title: 'Clusters at veraison', why: 'Dates veraison and shows how evenly the fruit colors.', when: ['veraison'], days: 21, perBlock: true, minLeaf: 2 },
  { id: 'pre-harvest', title: 'Clusters before harvest, next to a ruler', why: 'Cluster size, rot and sunburn at harvest.', when: ['harvest'], days: 14, perBlock: true, minLeaf: 2 },
  { id: 'harvest-tags', title: 'Bins and weigh tags', why: 'Keeps the yield numbers with their proof.', when: ['harvest'], days: 30, minLeaf: 2 },
  { id: 'fall-leaves', title: 'Leaf color after harvest (virus check)', why: 'Leafroll and red blotch show best in fall leaves. Photograph any red or rolled leaves.', when: ['veraison', 'harvest', 'postharvest'], days: 30, perBlock: true },
  { id: 'pruning', title: 'Vines before and after pruning', why: 'Records the pruning choices (canes or spurs, bud count) each winter.', when: ['dormant'], days: 60, perBlock: true },
  { id: 'trunks', title: 'Trunks and graft unions of young vines', why: 'Tracks trunk growth and catches graft or trunk problems early.', when: ['dormant', 'postharvest'], days: 90, perBlock: true, maxLeaf: 4 },
  { id: 'floor', title: 'Cover crop and vineyard floor', why: 'Shows cover crop stand, weeds and erosion.', when: ['dormant', 'budbreak', 'shoot_growth'], days: 45, perBlock: true, fallow: true },
  { id: 'infrastructure', title: 'Posts, wires and irrigation lines', why: 'Find leaks and broken posts before the season.', when: ['dormant', 'budbreak'], days: 120 },
];
// Always-on reminders (no due date): shown as tips under the list.
export const PHOTO_ANYTIME = [
  'Any disease, pest or damage you find (use Report what I see on the Scout map)',
  'After frost, hail, a heat wave, a big storm or a fire',
  'Each spray, with the product label',
  'Soil pits and anything you dig up',
];

export function photosDue(blocks, stageOf, leafOf, done, today = new Date()) {
  const out = [];
  const seen = (id, bid, days) => done.some(r => r.tags?.includes(id) && (!bid || r.block_id === bid) && (today - new Date(r.record_date + 'T12:00:00')) / 864e5 < days);
  const active = blocks.filter(b => !b.status || b.status === 'active'), fallow = blocks.filter(b => b.status === 'fallow');
  for (const p of PHOTO_LIST) {
    if (p.perBlock) {
      for (const b of [...active, ...(p.fallow ? fallow : [])]) {
        const isFallow = b.status === 'fallow', st = stageOf(b), leaf = leafOf(b);
        if (!isFallow && (!p.when.includes(st) || (p.minLeaf && leaf && leaf < p.minLeaf) || (p.maxLeaf && leaf && leaf > p.maxLeaf))) continue;
        out.push({ ...p, block: b, done: seen(p.id, b.id, p.days) });
      }
    } else if (active.some(b => p.when.includes(stageOf(b)))) out.push({ ...p, block: null, done: seen(p.id, null, p.days) });
  }
  return out;
}
