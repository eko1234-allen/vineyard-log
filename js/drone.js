// Drone footage import (DJI Mini 5 Pro and other DJI drones).
// Reads the date, GPS spot, height and flight path from each file in the browser,
// shrinks videos that are too big for the free Supabase plan, and gets them ready to save.
// Nothing here talks to DJI: files come from the phone (DJI Fly > Album > download) or the SD card.

import { CONFIG } from './config.js?v=2027010101';
// Largest file the storage plan takes (Supabase free plan: 50 MB). Raise maxUploadMB in config.js after upgrading.
const LIMIT = (CONFIG.maxUploadMB || 50) * 1e6;
export const MAX_UPLOAD = LIMIT * 0.9;
const SMALL_PHOTO = 4e6;
const MEDIABUNNY = 'https://cdn.jsdelivr.net/npm/mediabunny@1.66.8/dist/bundles/mediabunny.min.mjs';

const ext = n => (n.match(/\.([^.]+)$/)?.[1] || '').toLowerCase();
const base = n => n.replace(/\.[^.]+$/, '').toLowerCase();
const dayOf = d => d && !isNaN(d) ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : null;
const okSpot = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(Math.abs(lat) < 1e-6 && Math.abs(lon) < 1e-6);

export function kindOf(file) {
  const e = ext(file.name);
  if (e === 'srt') return 'srt';
  if (e === 'dng') return 'raw';
  if (e === 'glb') return 'model';
  if (file.type.startsWith('video') || ['mp4', 'mov', 'm4v'].includes(e)) return 'video';
  if (file.type.startsWith('image') || ['jpg', 'jpeg', 'png', 'heic'].includes(e)) return 'photo';
  return 'other';
}

// ---------- photos: EXIF GPS and date, plus DJI's XMP (height above takeoff, camera angle)
export async function readPhoto(file) {
  const buf = new DataView(await file.slice(0, 512 * 1024).arrayBuffer());
  const out = {};
  try { Object.assign(out, exif(buf)); } catch {}
  const text = new TextDecoder('latin1').decode(buf.buffer);
  const x = k => { const m = text.match(new RegExp('drone-dji:' + k + '="([^"]+)"')) || text.match(new RegExp('<drone-dji:' + k + '>([^<]+)<')); return m ? parseFloat(m[1]) : NaN; };
  // The camera's own direction (gimbal yaw) is what a tilted picture faces. Pointing straight down that number is unreliable
  // (it was 60 degrees off on a Mini 5 Pro, checked against the rows and the flight path), so there the aircraft's own heading is used.
  const rel = x('RelativeAltitude'), pitch = x('GimbalPitchDegree'), gy = x('GimbalYawDegree'), fy = x('FlightYawDegree'), down = pitch <= -80, yaw = down && Number.isFinite(fy) ? fy : Number.isFinite(gy) ? gy : fy;
  if (Number.isFinite(rel)) out.height_m = rel;
  if (Number.isFinite(pitch)) out.pitch = pitch;
  if (Number.isFinite(yaw)) out.heading = yaw;
  if (down && Number.isFinite(fy)) out.by = 'aircraft';
  if (!okSpot(out.lat, out.lon)) { const la = x('GpsLatitude'), lo = x('GpsLongitude') ?? x('GpsLongtitude'); if (okSpot(la, lo)) Object.assign(out, { lat: la, lon: lo }); }
  out.isDji = /drone-dji|DJI/.test(text.slice(0, 200000));
  return out;
}

function exif(v) {
  if (v.getUint16(0) !== 0xFFD8) return {};
  let p = 2;
  while (p + 4 < v.byteLength) {
    if (v.getUint8(p) !== 0xFF) return {};
    const mk = v.getUint8(p + 1), len = v.getUint16(p + 2);
    if (mk === 0xE1 && v.getUint32(p + 4) === 0x45786966) return tiff(v, p + 10);
    if (mk === 0xDA) return {};
    p += 2 + len;
  }
  return {};
}
function tiff(v, t) {
  const le = v.getUint16(t) === 0x4949;
  const u16 = o => v.getUint16(t + o, le), u32 = o => v.getUint32(t + o, le);
  const ifd = o => { const n = u16(o), e = {}; for (let i = 0; i < n; i++) { const q = o + 2 + i * 12; e[u16(q)] = { type: u16(q + 2), count: u32(q + 4), at: q + 8 }; } return e; };
  const ptr = en => en.count * ({ 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 10: 8 }[en.type] || 1) > 4 ? u32(en.at) : en.at;
  const str = en => { const o = ptr(en); let s = ''; for (let i = 0; i < en.count - 1; i++) s += String.fromCharCode(v.getUint8(t + o + i)); return s; };
  const rat = (en, i = 0) => { const o = ptr(en) + i * 8; return u32(o) / (u32(o + 4) || 1); };
  const out = {};
  const ifd0 = ifd(u32(4));
  if (ifd0[0x8769]) { const ex = ifd(u32(ifd0[0x8769].at)); const d = ex[0x9003] || ex[0x9004]; if (d) out.taken = str(d); }
  if (!out.taken && ifd0[0x0132]) out.taken = str(ifd0[0x0132]);
  if (ifd0[0x8825]) {
    const g = ifd(u32(ifd0[0x8825].at));
    const dms = en => rat(en, 0) + rat(en, 1) / 60 + rat(en, 2) / 3600;
    const ref = en => String.fromCharCode(v.getUint8(t + en.at));
    if (g[2] && g[4]) {
      out.lat = dms(g[2]) * (g[1] && ref(g[1]) === 'S' ? -1 : 1);
      out.lon = dms(g[4]) * (g[3] && ref(g[3]) === 'W' ? -1 : 1);
    }
    if (g[6]) out.alt_m = rat(g[6]) * (g[5] && v.getUint8(t + g[5].at) === 1 ? -1 : 1);
  }
  if (out.taken) { const m = out.taken.match(/(\d{4}):(\d{2}):(\d{2})/); if (m) out.date = `${m[1]}-${m[2]}-${m[3]}`; }
  return out;
}

// ---------- DJI .SRT files: one line of telemetry per video frame (turn on "Video Subtitles" in DJI Fly)
export function parseSrt(text) {
  const pts = []; let date = null, maxH = null;
  for (const blk of text.split(/\r?\n\r?\n/)) {
    const la = blk.match(/latitude\s*:\s*(-?[\d.]+)/i), lo = blk.match(/longi?t?ude\s*:\s*(-?[\d.]+)/i);
    let lat = la && parseFloat(la[1]), lon = lo && parseFloat(lo[1]);
    if (!la || !lo) { const g = blk.match(/GPS\s*\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)/); if (g) { lon = parseFloat(g[1]); lat = parseFloat(g[2]); } }
    const h = blk.match(/rel_alt\s*:\s*(-?[\d.]+)/i) || blk.match(/\bH\s*([\d.]+)\s*m/);
    const tm = blk.match(/(\d{2}):(\d{2}):(\d{2})[,.](\d{3})\s*-->/);
    if (!date) { const d = blk.match(/(\d{4})[-.](\d{2})[-.](\d{2})[ T]\d{2}:\d{2}/); if (d) date = `${d[1]}-${d[2]}-${d[3]}`; }
    if (h) maxH = Math.max(maxH ?? -Infinity, parseFloat(h[1]));
    if (okSpot(lat, lon)) pts.push({ lat, lon, t: tm ? +tm[1] * 3600 + +tm[2] * 60 + +tm[3] + +tm[4] / 1000 : pts.length / 30 });
  }
  // one point per second is plenty for a map, and keeps the saved path small
  const track = []; let last = -Infinity;
  for (const p of pts) if (p.t - last >= 1) { track.push([+p.lat.toFixed(6), +p.lon.toFixed(6)]); last = p.t; }
  if (pts.length && track.at(-1) !== pts.at(-1)) { const p = pts.at(-1); track.push([+p.lat.toFixed(6), +p.lon.toFixed(6)]); }
  return { track: track.slice(0, 1500), date, height_m: maxH, seconds: pts.length ? pts.at(-1).t : null };
}

// ---------- videos: GPS spot (ISO 6709 tag) and recording time from the MP4 header
export async function readVideo(file) {
  const out = {};
  try {
    let p = 0, moov = null;
    while (p + 8 <= file.size) {
      const h = new DataView(await file.slice(p, p + 16).arrayBuffer());
      let size = h.getUint32(0); const type = String.fromCharCode(h.getUint8(4), h.getUint8(5), h.getUint8(6), h.getUint8(7));
      if (size === 1) size = Number(h.getBigUint64(8)); else if (size === 0) size = file.size - p;
      if (size < 8) break;
      if (type === 'moov') { moov = await file.slice(p, p + Math.min(size, 32e6)).arrayBuffer(); break; }
      p += size;
    }
    if (moov) {
      const s = new TextDecoder('latin1').decode(moov);
      const g = s.match(/([+-]\d{1,2}\.\d+)([+-]\d{1,3}\.\d+)([+-]\d+(?:\.\d+)?)?\//);
      if (g && okSpot(+g[1], +g[2])) Object.assign(out, { lat: +g[1], lon: +g[2], ...(g[3] ? { alt_m: +g[3] } : {}) });
      const i = s.indexOf('mvhd');
      if (i > 0) {
        const v = new DataView(moov, i + 4), ver = v.getUint8(0);
        const created = ver === 1 ? Number(v.getBigUint64(4)) : v.getUint32(4);
        const scale = v.getUint32(ver === 1 ? 20 : 12), dur = ver === 1 ? Number(v.getBigUint64(24)) : v.getUint32(16);
        if (created > 2082844800) out.date = dayOf(new Date((created - 2082844800) * 1000));
        if (scale) out.seconds = dur / scale;
      }
      out.isDji = /DJI/.test(s);
    }
  } catch {}
  return out;
}

// ---------- which block a spot (or most of a flight path) is over
function inPoly([y, x], pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [yi, xi] = pts[i], [yj, xj] = pts[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function blockFor(blocks, item) {
  let pts = item.track?.length ? item.track : okSpot(item.lat, item.lon) ? [[item.lat, item.lon]] : [];
  // A tilted photo shows the ground ahead of the drone, not under it: follow the camera down to the vines
  if (!item.track?.length && pts.length && item.height_m > 1 && item.heading != null && item.pitch < -12 && item.pitch > -80) {
    const m = Math.min(80, item.height_m / Math.tan(-item.pitch * Math.PI / 180)), h = item.heading * Math.PI / 180, [la, lo] = pts[0];
    const aim = [la + m * Math.cos(h) / 111320, lo + m * Math.sin(h) / (111320 * Math.cos(la * Math.PI / 180))];
    if (blocks.some(b => b.polygon?.length && inPoly(aim, b.polygon))) pts = [aim];
  }
  if (!pts.length) return null;
  let best = null, bestN = 0;
  for (const b of blocks) {
    if (!b.polygon?.length) continue;
    const n = pts.filter(p => inPoly(p, b.polygon)).length;
    if (n > bestN) { best = b; bestN = n; }
  }
  return best;
}

// ---------- read a batch of picked files into items ready to review and save
// One bad file (still in iCloud, SD card pulled out) never holds up the rest: it comes back with `error` set.
const READ_WAIT = 60e3;
const inTime = (p, ms) => { let t; return Promise.race([p, new Promise((_, bad) => { t = setTimeout(() => bad(new Error('timed out')), ms); })]).finally(() => clearTimeout(t)); };
export async function readFootage(files, onProgress, wait = READ_WAIT) {
  const list = [...files], srts = new Map(), items = [];
  let n = 0;
  const unread = (f, kind) => items.push({ file: f, kind, name: f.name, size: f.size, date: dayOf(new Date(f.lastModified)), error: true });
  for (const f of list.filter(f => kindOf(f) === 'srt')) {
    onProgress?.(++n, list.length);
    try { srts.set(base(f.name), { file: f, ...parseSrt(await inTime(f.text(), wait)) }); } catch { unread(f, 'path'); }
  }
  for (const f of list) {
    const kind = kindOf(f);
    if (kind === 'srt') continue;
    onProgress?.(++n, list.length);
    const it = { file: f, kind, name: f.name, size: f.size };
    let info;
    try {
      info = await inTime((async () => {
        await f.slice(0, 16).arrayBuffer();   // fails here if the browser can't open the file at all
        return kind === 'photo' ? readPhoto(f) : kind === 'video' ? readVideo(f) : {};
      })(), wait);
    } catch { unread(f, kind); continue; }
    Object.assign(it, info);
    if (kind === 'video') {
      const s = srts.get(base(f.name));
      if (s) { srts.delete(base(f.name)); it.srt = s.file.name; if (s.track.length) { it.track = s.track; [it.lat, it.lon] = s.track[0]; } it.date ||= s.date; if (s.height_m != null) it.height_m = s.height_m; it.seconds ??= s.seconds; }
    }
    it.date ||= dayOf(new Date(f.lastModified));
    items.push(it);
  }
  // a flight path file on its own (video left on the SD card) is still worth saving
  for (const s of srts.values()) items.push({ file: s.file, kind: 'path', name: s.file.name, size: s.file.size, track: s.track,
    lat: s.track[0]?.[0], lon: s.track[0]?.[1], date: s.date || dayOf(new Date(s.file.lastModified)), height_m: s.height_m, seconds: s.seconds });
  return items.sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.name.localeCompare(b.name));
}

// What will happen to each item when saved (shown before saving)
// photoSize: 'full' keeps the photo as taken (best for zooming in); 'small' saves a 12 MP-sized copy so storage lasts longer.
export function planFor(it, cloud, photoSize = 'full') {
  if (it.error) return { ok: false, text: 'Could not open this file. If it is in iCloud, download it to this computer first. If it is on an SD card, check the card is plugged in. Then pick it again.' };
  if (it.kind === 'raw') return { ok: false, text: 'RAW (DNG) photos are too big to store. Save the JPEG copy instead (set DJI Fly to JPEG + RAW).' };
  if (it.kind === 'other') return { ok: false, text: 'Not a photo or video. Use “Add to log” for other files.' };
  if (it.kind === 'path') return { ok: true, text: 'Flight path only (no video picked with it).' };
  if (it.kind === 'model') return cloud && it.size > LIMIT ? { ok: false, text: `3D model is over ${Math.round(LIMIT / 1e6)} MB. In WebODM, export it again with a smaller texture size.` } : { ok: true, text: '3D model: saves as is and opens in a 3D viewer.' };
  if (it.kind === 'photo') {
    if (photoSize === 'small' && it.size > SMALL_PHOTO) return { ok: true, shrink: true, text: 'Saves a smaller copy (about 4000 px wide).' };
    if (cloud && it.size > MAX_UPLOAD) return { ok: true, shrink: true, full: true, text: 'Too big for the storage plan: saves the sharpest copy that fits.' };
    return { ok: true, text: 'Saves at full resolution.' };
  }
  if (!cloud || it.size <= MAX_UPLOAD) return { ok: true, text: 'Saves as is.' };
  const bps = targetBps(it.seconds || 600), mb = Math.round(bps * (it.seconds || 600) / 8e6);
  const q = bps >= 1.6e6 ? '720p' : bps >= 800e3 ? '540p' : '480p';
  return { ok: true, shrink: true, text: `Shrinks to a ${q} copy, about ${mb} MB${it.seconds > 120 ? `, which takes a few minutes. Keep the app open` : ''}. Keep the full-quality original on your SD card or a drive.` };
}

// ---------- shrinking
// full = true keeps every pixel and only lowers JPEG quality until it fits; otherwise resizes to 4000 px.
export async function shrinkPhoto(file, full = false) {
  const bmp = await createImageBitmap(file);
  const k = full ? 1 : Math.min(1, 4000 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  let blob;
  for (const q of full ? [0.92, 0.85, 0.75, 0.6] : [0.82]) { blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', q)); if (blob.size <= MAX_UPLOAD) break; }
  bmp.close?.();
  return new File([blob], file.name.replace(/\.[^.]+$/, '') + (full ? '-fit.jpg' : '-small.jpg'), { type: 'image/jpeg' });
}

// Video bitrate that fits the clip under the limit (drones record no sound, so it all goes to the picture)
const targetBps = seconds => Math.min(2.5e6, Math.max(250e3, MAX_UPLOAD * 8 / Math.max(seconds, 1) * 0.92));

let mbPromise;
const loadMediabunny = () => mbPromise ||= import(MEDIABUNNY);

// Re-encodes a video in the browser (WebCodecs) to fit under the upload limit. Drones record no sound, so audio is dropped.
export async function shrinkVideo(file, onProgress) {
  const M = await loadMediabunny();
  const codec = (await Promise.all(['avc', 'hevc', 'vp9', 'av1'].map(async c => (await M.canEncode(c).catch(() => false)) && c))).find(Boolean);
  if (!codec) throw new Error('This browser cannot re-encode video. Update Safari, or use Chrome on a computer.');
  const input = new M.Input({ source: new M.BlobSource(file), formats: M.ALL_FORMATS });
  const seconds = await input.computeDuration();
  const vt = await input.getPrimaryVideoTrack();
  if (!vt) throw new Error('No video found in this file.');
  for (const factor of [1, 0.55]) {
    const bps = targetBps(seconds) * factor;
    const width = bps >= 1.6e6 ? 1280 : bps >= 800e3 ? 960 : 854;
    const output = new M.Output({ format: new M.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new M.BufferTarget() });
    const conv = await M.Conversion.init({ input, output, audio: { discard: true },
      video: { codec, bitrate: bps, ...(vt.displayWidth > width ? { width } : {}), ...(await vt.computePacketStats(50).then(s => s.averagePacketRate > 31).catch(() => false) ? { frameRate: 30 } : {}) } });
    if (!conv.isValid) throw new Error('This video can’t be re-encoded in this browser.');
    conv.onProgress = p => onProgress?.(p);
    await conv.execute();
    const buf = output.target.buffer;
    if (buf.byteLength <= LIMIT) return { file: new File([buf], file.name.replace(/\.[^.]+$/, '') + '-small.mp4', { type: 'video/mp4' }), seconds, codec };
  }
  throw new Error(`Still over ${Math.round(LIMIT / 1e6)} MB after shrinking. Trim the clip shorter in DJI Fly or Photos and try again.`);
}

// A still frame, used when a video can't be shrunk on this device, so the entry still shows what was filmed
export async function posterFrame(file) {
  const url = URL.createObjectURL(file);
  try {
    const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
    await new Promise((ok, bad) => { v.onloadeddata = ok; v.onerror = () => bad(new Error('cannot read video')); setTimeout(() => bad(new Error('timed out')), 15000); });
    v.currentTime = Math.min(2, (v.duration || 4) / 2);
    await new Promise(ok => { v.onseeked = ok; setTimeout(ok, 4000); });
    const k = Math.min(1, 1920 / v.videoWidth);
    const c = document.createElement('canvas'); c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.85));
    if (!blob) throw new Error('no frame');
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '-still.jpg', { type: 'image/jpeg' });
  } finally { URL.revokeObjectURL(url); }
}

export const fmtDuration = s => s == null ? '' : s >= 60 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')} long` : `${Math.round(s)} s long`;
export const fmtHeight = m => m == null || !Number.isFinite(m) ? '' : `${Math.round(m * 3.281)} ft up`;

// ---------- straight-down (overview) photos laid onto the map
// Works out the ground a photo covers from the drone's spot, height above takeoff and heading,
// turns the picture so north is up, and returns a Leaflet image layer. Accurate to roughly 10 ft:
// drone GPS and height are not survey-grade, and the ground is assumed level with the takeoff spot.
const DIAG_35MM = 43.27, FOCAL_35MM = 24;   // DJI Mini 5 Pro main camera: 24 mm equivalent
export const isOverview = m => m && Number.isFinite(m.pitch) && m.pitch <= -75 && Number.isFinite(m.height_m) && m.height_m > 3;
export async function overviewLayer(L, url, lat, lon, m) {
  const img = new Image(); img.crossOrigin = 'anonymous'; img.src = url;
  await img.decode();
  const ang = Math.atan2(img.naturalHeight, img.naturalWidth);
  const wEq = DIAG_35MM * Math.cos(ang), hEq = DIAG_35MM * Math.sin(ang);
  const W = m.height_m * wEq / FOCAL_35MM, H = m.height_m * hEq / FOCAL_35MM;   // ground size in meters
  const yaw = ((m.heading || 0) % 360) * Math.PI / 180, c = Math.abs(Math.cos(yaw)), s = Math.abs(Math.sin(yaw));
  const W2 = W * c + H * s, H2 = W * s + H * c;
  const px = Math.min(2048 / Math.max(W2, H2), img.naturalWidth / W);   // pixels per meter
  const cv = document.createElement('canvas'); cv.width = Math.round(W2 * px); cv.height = Math.round(H2 * px);
  const g = cv.getContext('2d'); g.translate(cv.width / 2, cv.height / 2); g.rotate(yaw);
  g.drawImage(img, -W * px / 2, -H * px / 2, W * px, H * px);
  const blob = await new Promise(ok => cv.toBlob(ok, 'image/png'));   // PNG keeps the corners outside the photo see-through
  const dLat = H2 / 2 / 111320, dLon = W2 / 2 / (111320 * Math.cos(lat * Math.PI / 180));
  return L.imageOverlay(URL.createObjectURL(blob), [[lat - dLat, lon - dLon], [lat + dLat, lon + dLon]], { opacity: 0.95, interactive: true });
}

// Height, camera angle and heading read straight from a saved photo (first 512 KB holds the EXIF and DJI XMP),
// for entries saved before the extra column existed or from older versions of the app.
export async function photoMetaFromUrl(url) {
  let r = await fetch(url, { headers: { Range: 'bytes=0-524287' } }).catch(() => null);
  if (!r || !r.ok) r = await fetch(url);
  const blob = await r.blob();
  const m = await readPhoto(new File([blob.slice(0, 524288)], 'photo.jpg', { type: 'image/jpeg' }));
  return { height_m: m.height_m ?? null, pitch: m.pitch ?? null, heading: m.heading ?? null, ...(m.by ? { by: m.by } : {}) };
}
