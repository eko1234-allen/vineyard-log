// Photos page: every photo in one place as quick-loading thumbnails, a full-screen viewer with zoom,
// and a then-and-now slider to compare two dates. Small thumbnails are made once per photo (see store.thumbs).
import { readPhoto, blockFor } from './drone.js?v=2026122201';
import { photosDue, PHOTO_ANYTIME } from './photos.js?v=2026122201';
import { leafYear, calendarStage } from './guide.js?v=2026122201';

const isPic = r => r.file_path && (r.file_type?.startsWith('image') || /\.(jpe?g|png|webp|heic)$/i.test(r.file_name || ''));
const KINDS = [['', 'All'], ['drone', 'Drone'], ['scouting', 'Problems'], ['photo-point', 'Same spot'], ['photo-list', 'Season checklist']];
const keep = { tab: 'all', block: '', kind: '', a: null, b: null };

export async function photoChecklist(ctx) {
  const since = new Date(Date.now() - 130 * 864e5).toISOString().slice(0, 10);
  const done = await ctx.store.records({ kind: 'photo', from: since, limit: 1000 }).catch(() => []);
  return photosDue(ctx.S.blocks, b => b.stage_override || calendarStage(), b => leafYear(b.planted_year), done);
}
export function checklistHtml(ctx, list) {
  const { esc } = ctx;
  return `<div class="phlist">${list.map((p, i) => `<button type="button" class="ph${p.done ? ' done' : ''}" data-i="${i}"><span class="ck" aria-hidden="true">${p.done ? '✓' : ''}</span><span style="flex:1"><b>${esc(p.title)}</b>${p.block ? ` <span class="muted">· ${esc(p.block.name)}</span>` : ''}<span class="muted small" style="display:block">${esc(p.why)}</span></span></button>`).join('')}</div>`;
}
export function bindChecklist(ctx, el, list) {
  el.querySelectorAll('.ph').forEach(btn => btn.onclick = () => {
    if (!ctx.canEdit()) return ctx.toast('Only editors can add photos');
    const p = list[btn.dataset.i];
    ctx.openEditor({ kind: 'photo', block_id: p.block?.id || null, title: p.title + (p.block ? ' – ' + p.block.name : ''), tags: ['photo-list', p.id] });
  });
}

export async function renderPhotos(ctx, el, params = []) {
  const { esc, store, S, toast } = ctx, $ = s => el.querySelector(s);
  if (['all', 'compare', 'take'].includes(params[0])) keep.tab = params[0];
  el.innerHTML = `<div class="row head"><h2>Photos</h2><span class="spacer"></span>${ctx.canEdit() ? '<label class="btn primary filebtn">Add photos<input type="file" id="gadd" accept="image/*" multiple></label>' : ''}</div>
    <div id="gmsg" class="banner" role="status" hidden></div>
    <div class="seg" role="group" aria-label="Photo views">${[['all', 'All photos'], ['compare', 'Then and now'], ['take', 'To take']].map(([k, n]) => `<button type="button" data-t="${k}">${n}</button>`).join('')}</div>
    <div id="gbody" style="margin-top:14px"><p class="muted">Loading…</p></div>`;
  let recs = [], alive = true;
  const load = async () => { recs = (await store.records({ limit: 1000 })).filter(isPic); };
  try { await load(); } catch (e) { $('#gbody').innerHTML = `<div class="card">Photos could not load: ${esc(e.message)}</div>`; return; }
  if (!el.isConnected || !$('#gbody')) return;

  const paint = (root, list) => {   // fill thumbnails as they scroll into view
    const io = new IntersectionObserver(async es => {
      const seen = es.filter(e => e.isIntersecting).map(e => { io.unobserve(e.target); return e.target; }); if (!seen.length) return;
      const rs = seen.map(x => list.find(r => r.id === x.dataset.id)).filter(Boolean);
      const urls = await store.thumbs(rs).catch(() => ({}));
      if (alive) seen.forEach(x => { const u = urls[x.dataset.id], im = x.querySelector('img'); if (!u) return x.classList.add('bad'); im.onload = () => x.classList.add('ok'); im.onerror = () => x.classList.add('bad'); im.src = u; });
    }, { rootMargin: '300px' });
    root.querySelectorAll('[data-id]').forEach(x => io.observe(x));
    return io;
  };
  const tile = r => `<button type="button" class="gt" data-id="${esc(r.id)}"><img alt="${esc(r.title)}"><span class="cap">${esc(ctx.fmtDate(r.record_date))}${r.tags?.includes('scouting') ? `<b>${esc(r.title.replace(/^Scouting: /, ''))}</b>` : r.block_id ? `<b>${esc(ctx.blockName(r.block_id))}</b>` : ''}</span></button>`;
  const chips = (l, cur, k) => l.map(([v, n]) => `<button type="button" class="btn small" data-${k}="${esc(v)}" aria-pressed="${v === cur}">${esc(n)}</button>`).join('');
  const blocks = [['', 'All blocks'], ...S.blocks.map(b => [b.id, b.name])];
  const filtered = () => recs.filter(r => (!keep.block || r.block_id === keep.block) && (!keep.kind || r.tags?.includes(keep.kind)));
  let io;

  const draw = async () => {
    io?.disconnect();
    el.querySelectorAll('[data-t]').forEach(b => b.setAttribute('aria-pressed', b.dataset.t === keep.tab));
    const body = $('#gbody');
    if (keep.tab === 'take') {
      const list = await photoChecklist(ctx); if (!body.isConnected || keep.tab !== 'take') return;
      const got = list.filter(p => p.done).length;
      body.innerHTML = `<section class="card"><h3>For this time of year</h3><p class="muted small">${list.length ? `${got} of ${list.length} done.` : 'Nothing due right now.'} Tap one to take it. It is saved to the log and checked off.</p>${checklistHtml(ctx, list)}
        <h3 style="margin-top:18px">Any time</h3><ul class="small">${PHOTO_ANYTIME.map(t => `<li>${esc(t)}</li>`).join('')}</ul></section>`;
      return bindChecklist(ctx, body, list);
    }
    if (keep.tab === 'compare') return compare(body);
    const l = filtered(), months = {};
    l.forEach(r => (months[r.record_date.slice(0, 7)] ||= []).push(r));
    body.innerHTML = `<div class="chips scrollx">${chips(blocks, keep.block, 'b')}</div><div class="chips scrollx">${chips(KINDS, keep.kind, 'k')}</div>
      ${l.length ? Object.entries(months).map(([m, rs]) => `<h3 class="gm">${esc(new Date(m + '-15T12:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' }))} <span class="muted small">${rs.length}</span></h3><div class="gg">${rs.map(tile).join('')}</div>`).join('')
        : `<div class="card empty">${recs.length ? 'No photos match that choice.' : 'No photos yet. Tap Add photos, or see To take for what helps most right now.'}</div>`}`;
    body.querySelectorAll('[data-b]').forEach(b => b.onclick = () => { keep.block = b.dataset.b; draw(); });
    body.querySelectorAll('[data-k]').forEach(b => b.onclick = () => { keep.kind = b.dataset.k; draw(); });
    body.querySelectorAll('.gt').forEach(b => b.onclick = () => openViewer(ctx, l, l.findIndex(r => r.id === b.dataset.id)));
    io = paint(body, l);
  };

  function compare(body) {
    const bid = keep.block || S.blocks.map(b => b.id).sort((a, b) => recs.filter(r => r.block_id === b).length - recs.filter(r => r.block_id === a).length)[0] || '';
    const l = recs.filter(r => r.block_id === bid && !r.tags?.includes('scouting')).sort((a, b) => a.record_date < b.record_date ? -1 : 1);
    const pts = l.filter(r => r.tags?.includes('photo-point')), base = pts.length > 1 ? pts : l;
    if (!l.some(r => r.id === keep.a)) keep.a = base[0]?.id; if (!l.some(r => r.id === keep.b)) keep.b = base.at(-1)?.id;
    const opt = cur => l.map(r => `<option value="${esc(r.id)}"${r.id === cur ? ' selected' : ''}>${esc(ctx.fmtDate(r.record_date) + ' · ' + r.title)}</option>`).join('');
    body.innerHTML = `<div class="chips scrollx">${chips(blocks.slice(1), bid, 'b')}</div>${l.length < 2 ? '<div class="card empty">Two photos of this block are needed to compare. Take the "Same-spot photo of the block" each month and this shows the change.</div>'
      : `<div class="f2"><div><label for="ca">Then</label><select id="ca">${opt(keep.a)}</select></div><div><label for="cb">Now</label><select id="cb">${opt(keep.b)}</select></div></div>
        <div class="thennow"><img id="ia" alt="Earlier photo"><div class="top"><img id="ib" alt="Later photo"></div><i class="bar2"></i><span class="tl">Then</span><span class="tr">Now</span></div>
        <label for="cs">Slide to compare</label><input type="range" id="cs" min="0" max="100" value="50"><p class="muted small">Works best with photos from the same spot, facing the same way.</p>`}`;
    body.querySelectorAll('[data-b]').forEach(b => b.onclick = () => { keep.block = b.dataset.b; keep.a = keep.b = null; draw(); });
    if (l.length < 2) return;
    const box = $('.thennow'), set = v => box.style.setProperty('--x', v + '%'); set(50); $('#cs').oninput = e => set(e.target.value);
    box.onpointerdown = box.onpointermove = e => { if (e.type === 'pointermove' && !(e.buttons & 1)) return; const r = box.getBoundingClientRect(), v = Math.max(0, Math.min(100, (e.clientX - r.left) / r.width * 100)); set(v); $('#cs').value = v; };
    const put = async (img, id) => { const r = l.find(x => x.id === id); const u = await store.fileUrl(r.file_path).catch(() => ''); if (u) $(img).src = u; };
    put('#ia', keep.a); put('#ib', keep.b);
    $('#ca').onchange = e => { keep.a = e.target.value; put('#ia', keep.a); }; $('#cb').onchange = e => { keep.b = e.target.value; put('#ib', keep.b); };
  }

  // several photos at once, straight from the phone: date, map spot and block come from the photo itself
  $('#gadd')?.addEventListener('change', async e => {
    const files = [...e.target.files]; e.target.value = ''; if (!files.length) return;
    const msg = $('#gmsg'); msg.hidden = false; let n = 0, bad = 0, spots = 0;
    for (const f of files) {
      msg.textContent = `Saving photo ${n + bad + 1} of ${files.length}…`;
      try {
        const m = await readPhoto(f).catch(() => ({})), b = blockFor(S.blocks, m), d = m.date || new Date(f.lastModified || Date.now()).toLocaleDateString('en-CA');
        const bid = b?.id || keep.block || null; if (m.lat != null) spots++;
        await store.saveRecord({ kind: 'photo', record_date: d > ctx.todayStr() ? ctx.todayStr() : d, block_id: bid, title: `${m.isDji ? 'Drone photo' : 'Photo'}${bid ? ' – ' + ctx.blockName(bid) : ''}`, body: null, tags: m.isDji ? ['drone', 'flight-' + d] : [],
          lat: m.lat != null ? +(+m.lat).toFixed(7) : null, lon: m.lon != null ? +(+m.lon).toFixed(7) : null, ...(m.pitch != null || m.height_m != null ? { extra: { drone: { height_m: m.height_m ?? null, pitch: m.pitch ?? null, heading: m.heading ?? null } } } : {}) }, f); n++;
      } catch { bad++; }
    }
    if (!el.isConnected) return;
    await load().catch(() => {}); if (!$('#gmsg')) return;
    msg.textContent = `Saved ${n} photo${n === 1 ? '' : 's'}${spots ? `, ${spots} placed on the map from the photo's own location` : ''}.${bad ? ` ${bad} could not be saved. Files over 50 MB are too big.` : ''}`;
    keep.tab = 'all'; draw();
  });
  el.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { keep.tab = b.dataset.t; draw(); });
  draw();
  return () => { alive = false; io?.disconnect(); };
}

// Full-screen viewer: swipe or arrow keys to move, pinch, wheel or double-tap to zoom, drag to pan.
export function openViewer(ctx, list, i) {
  const { esc, store } = ctx, v = document.createElement('dialog'); v.className = 'viewer';
  v.innerHTML = `<div class="vimg"><img alt=""><p class="vwait">Loading full size…</p></div><div class="vbar"><button type="button" class="btn small" data-g="-1" aria-label="Newer photo">‹</button><div class="vcap"></div><button type="button" class="btn small" data-g="1" aria-label="Older photo">›</button></div>
    <div class="vact"><button type="button" class="btn small" data-a="info">Details</button>${ctx.canEdit() ? '<button type="button" class="btn small" data-a="flag">Flag a problem</button>' : ''}<button type="button" class="btn small primary" data-a="close">Close</button></div>`;
  document.body.append(v); v.showModal();
  const img = v.querySelector('img'), box = v.querySelector('.vimg'), wait = v.querySelector('.vwait'); let z = 1, x = 0, y = 0, tok = 0;
  const put = () => { const mx = box.clientWidth * (z - 1) / 2, my = box.clientHeight * (z - 1) / 2; x = Math.max(-mx, Math.min(mx, x)); y = Math.max(-my, Math.min(my, y)); img.style.transform = `translate(${x}px,${y}px) scale(${z})`; };
  const zoom = (k, cx, cy) => { const r = box.getBoundingClientRect(), px = cx - r.left - r.width / 2, py = cy - r.top - r.height / 2, n = Math.max(1, Math.min(10, z * k)); x = px - (px - x) * n / z; y = py - (py - y) * n / z; z = n; put(); };
  const show = async () => {
    const r = list[i], me = ++tok; z = 1; x = y = 0; put(); img.removeAttribute('src'); wait.hidden = false; wait.textContent = 'Loading full size…';
    v.querySelector('.vcap').innerHTML = `<b>${esc(r.title)}</b><span class="small">${esc([ctx.fmtDate(r.record_date), ctx.blockName(r.block_id), `${i + 1} of ${list.length}`].filter(Boolean).join(' · '))}</span>`;
    v.querySelector('[data-g="-1"]').disabled = i === 0; v.querySelector('[data-g="1"]').disabled = i === list.length - 1;
    const t = await store.thumbs([r], false).catch(() => ({})); if (me !== tok) return; if (t[r.id]) img.src = t[r.id];
    const full = await store.fileUrl(r.file_path).catch(() => ''); if (me !== tok) return;
    const big = new Image(); big.onload = () => { if (me === tok) { img.src = full; wait.hidden = true; } }; big.onerror = () => { if (me === tok) wait.textContent = 'This photo could not be opened.'; }; big.src = full;
  };
  const go = d => { const n = i + d; if (n >= 0 && n < list.length) { i = n; show(); } };
  const close = () => v.close(); v.onclose = () => v.remove();
  const ps = new Map(); let gap0 = 0, sx = 0, sy = 0, tap = 0;
  box.onpointerdown = e => { box.setPointerCapture(e.pointerId); ps.set(e.pointerId, e); sx = e.clientX; sy = e.clientY; gap0 = 0; };
  box.onpointermove = e => { const p = ps.get(e.pointerId); if (!p) return; const o = [...ps.values()].find(q => q.pointerId !== e.pointerId);
    if (o) { const g = Math.hypot(e.clientX - o.clientX, e.clientY - o.clientY); if (gap0) zoom(g / gap0, (e.clientX + o.clientX) / 2, (e.clientY + o.clientY) / 2); gap0 = g; } else if (z > 1) { x += e.clientX - p.clientX; y += e.clientY - p.clientY; put(); }
    ps.set(e.pointerId, e); };
  box.onpointerup = box.onpointercancel = e => { const solo = ps.size === 1; ps.delete(e.pointerId); if (!solo || e.type === 'pointercancel') return; const dx = e.clientX - sx, dy = e.clientY - sy;
    if (z === 1 && !gap0 && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) return go(dx < 0 ? 1 : -1);
    if (Math.hypot(dx, dy) < 8) { if (e.timeStamp - tap < 320) { z > 1 ? (z = 1, x = y = 0, put()) : zoom(3, e.clientX, e.clientY); tap = 0; } else tap = e.timeStamp; } };
  box.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(-e.deltaY * .003), e.clientX, e.clientY); }, { passive: false });
  v.onkeydown = e => { if (e.key === 'ArrowRight') go(1); if (e.key === 'ArrowLeft') go(-1); };
  v.onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.g) return go(+b.dataset.g); const r = list[i]; close();
    if (b.dataset.a === 'info') ctx.openRecord(r);
    if (b.dataset.a === 'flag') ctx.openReport({ lat: r.lat, lon: r.lon, block_id: r.block_id, date: r.record_date, from: `From “${r.title}”, ${ctx.fmtDate(r.record_date)}`, note: `Seen in photo ${r.file_name || r.title}` }); };
  show();
}
