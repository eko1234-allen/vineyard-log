// Data layer. Uses Supabase when js/config.js has keys; otherwise a local demo
// store in this browser (for trying the app out before Supabase is set up).
import { CONFIG } from './config.js?v=2026122103';

const BUCKET = 'vineyard-files';
const uid = () => crypto.randomUUID();
const safeName = n => n.normalize('NFKD').replace(/[^\w.\-]+/g, '_').slice(-80);

function supabaseStore() {
  const sb = window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey);
  const chk = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
  return {
    mode: 'cloud',
    async session() { return (await sb.auth.getSession()).data.session; },
    onAuth(cb) { sb.auth.onAuthStateChange((_e, s) => cb(s)); },
    async signIn(email, password) { chk(await sb.auth.signInWithPassword({ email, password })); },
    async signUp(email, password) {
      const d = chk(await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } }));
      return !!d.session; // false = confirmation email sent
    },
    async signOut() { await sb.auth.signOut(); },
    async me() {
      const s = await this.session(); if (!s) return null;
      const role = chk(await sb.rpc('claim_first_member'));
      return { email: s.user.email, role: role || null };
    },
    async settings() { return chk(await sb.from('settings').select('*').eq('id', 1).maybeSingle()); },
    async saveSettings(s) { chk(await sb.from('settings').upsert({ ...s, id: 1 })); },
    async blocks() { return chk(await sb.from('blocks').select('*').order('name')); },
    async saveBlock(b) { return chk(await sb.from('blocks').upsert(b).select().single()); },
    async deleteBlock(id) { chk(await sb.from('blocks').delete().eq('id', id)); },
    async records({ q, kind, block, from, to, tag, limit = 200 } = {}) {
      let r = sb.from('records').select('*').order('record_date', { ascending: false }).order('created_at', { ascending: false }).limit(limit);
      if (q) r = r.textSearch('search', q, { type: 'websearch', config: 'english' });
      if (kind) r = r.eq('kind', kind);
      if (block) r = r.eq('block_id', block);
      if (from) r = r.gte('record_date', from);
      if (to) r = r.lte('record_date', to);
      if (tag) r = r.contains('tags', [tag]);
      return chk(await r);
    },
    async saveRecord(rec, file, onProgress) {
      if (file) {
        const path = `${rec.record_date.slice(0, 4)}/${uid()}-${safeName(file.name)}`;
        onProgress?.('Uploading ' + file.name);
        chk(await sb.storage.from(BUCKET).upload(path, file, { contentType: file.type || 'application/octet-stream' }));
        Object.assign(rec, { file_path: path, file_name: file.name, file_type: file.type, file_size: file.size });
      }
      const { measurements = [], ...row } = rec;
      let up = await sb.from('records').upsert(row).select().single();
      // Drone details need the extra column, and map spots the lat/lon columns (see supabase/schema.sql):
      // save without them until that SQL is run.
      if (up.error && /column|schema cache/i.test(up.error.message) && 'extra' in row) {
        const { extra, ...rest } = row; up = await sb.from('records').upsert(rest).select().single();
        if (!up.error) up.data._noTrack = true;
      }
      if (up.error && /column|schema cache/i.test(up.error.message) && ('lat' in row || 'lon' in row)) {
        const { lat, lon, extra, ...rest } = row; up = await sb.from('records').upsert(rest).select().single();
        if (!up.error) up.data._noSpot = true;
      }
      const saved = chk(up);
      if (measurements.length) {
        chk(await sb.from('measurements').delete().eq('record_id', saved.id));
        const rows = measurements.map(m => ({ ...m, record_id: saved.id, block_id: saved.block_id, measured_on: saved.record_date }));
        let res = await sb.from('measurements').insert(rows);
        // Before the measurement-sheets SQL is run, the extra columns don't exist yet: save the basics.
        if (res.error && /column|schema cache/i.test(res.error.message))
          res = await sb.from('measurements').insert(rows.map(({ record_id, block_id, measured_on, metric, value, unit }) => ({ record_id, block_id, measured_on, metric, value, unit })));
        chk(res);
      }
      return saved;
    },
    async deleteRecord(rec) {
      if (rec.file_path) await sb.storage.from(BUCKET).remove([rec.file_path]);
      chk(await sb.from('records').delete().eq('id', rec.id));
    },
    async fileUrl(path, download) {
      return chk(await sb.storage.from(BUCKET).createSignedUrl(path, 3600, download ? { download } : undefined)).signedUrl;
    },
    async hasColumn(col) { const r = await sb.from('records').select(col).limit(1); return !r.error; },
    async measurements() { return chk(await sb.from('measurements').select('*').order('measured_on')); },
    async spots() {
      const r = await sb.from('records').select('id,lat,lon').not('lat', 'is', null).limit(5000);
      return r.error ? [] : r.data;
    },
    async recordMeasurements(id) { return chk(await sb.from('measurements').select('*').eq('record_id', id)); },
    async saveWeather(rows) {
      if (!rows.length) return;
      await sb.from('weather_daily').upsert(rows.map(d => ({ day: d.date, tmax_f: d.tmax, tmin_f: d.tmin, precip_in: d.precip, et0_in: d.et0 ?? null, wind_mph: d.wind ?? null, updated_at: new Date().toISOString() })));
    },
    async weatherHistory() { return chk(await sb.from('weather_daily').select('*').order('day')); },
  };
}

// ---- Demo store: localStorage, files kept only until the page reloads
function demoStore() {
  const K = 'vineyard-demo-v1';
  const load = () => { try { return JSON.parse(localStorage.getItem(K)) || null; } catch { return null; } };
  let db = load() || { settings: { vineyard_name: 'Demo Vineyard', lat: 38.5, lon: -122.8, timezone: 'America/Los_Angeles' },
    blocks: [], records: [], measurements: [], weather: [] };
  const save = () => { try { localStorage.setItem(K, JSON.stringify(db)); } catch {} };
  const blobs = new Map();
  return {
    mode: 'demo',
    async session() { return { user: { email: 'demo' } }; }, onAuth() {}, async signIn() {}, async signUp() {}, async signOut() {},
    async me() { return { email: 'demo', role: 'editor' }; },
    async settings() { return db.settings; },
    async saveSettings(s) { db.settings = { ...db.settings, ...s }; save(); },
    async blocks() { return [...db.blocks].sort((a, b) => a.name.localeCompare(b.name)); },
    async saveBlock(b) { b.id ||= uid(); db.blocks = db.blocks.filter(x => x.id !== b.id).concat(b); save(); return b; },
    async deleteBlock(id) { db.blocks = db.blocks.filter(b => b.id !== id); save(); },
    async records({ q, kind, block, from, to, tag } = {}) {
      const words = (q || '').toLowerCase().split(/\s+/).filter(Boolean);
      return db.records.filter(r => {
        const hay = [r.title, r.body, r.file_name, r.extracted_text, ...(r.tags || [])].join(' ').toLowerCase();
        return words.every(w => hay.includes(w)) && (!kind || r.kind === kind) && (!block || r.block_id === block) &&
          (!from || r.record_date >= from) && (!to || r.record_date <= to) && (!tag || r.tags?.includes(tag));
      }).sort((a, b) => b.record_date.localeCompare(a.record_date) || b.created_at.localeCompare(a.created_at));
    },
    async saveRecord(rec, file) {
      rec.id ||= uid(); rec.created_at ||= new Date().toISOString();
      if (file) { const p = 'demo/' + uid(); blobs.set(p, URL.createObjectURL(file)); Object.assign(rec, { file_path: p, file_name: file.name, file_type: file.type, file_size: file.size }); }
      const { measurements = [], ...row } = rec;
      db.records = db.records.filter(x => x.id !== row.id).concat(row);
      db.measurements = db.measurements.filter(m => m.record_id !== row.id)
        .concat(measurements.map(m => ({ ...m, id: uid(), record_id: row.id, block_id: row.block_id, measured_on: row.record_date })));
      save(); return row;
    },
    async deleteRecord(rec) { db.records = db.records.filter(r => r.id !== rec.id); db.measurements = db.measurements.filter(m => m.record_id !== rec.id); save(); },
    async fileUrl(p) { return blobs.get(p) || ''; },
    async hasColumn() { return true; },
    async measurements() { return [...db.measurements].sort((a, b) => a.measured_on.localeCompare(b.measured_on)); },
    async spots() { return db.records.filter(r => r.lat != null).map(({ id, lat, lon }) => ({ id, lat, lon })); },
    async recordMeasurements(id) { return db.measurements.filter(m => m.record_id === id); },
    async saveWeather() {}, async weatherHistory() { return []; },
  };
}

export const store = CONFIG.supabaseUrl && CONFIG.supabaseAnonKey ? supabaseStore() : demoStore();
