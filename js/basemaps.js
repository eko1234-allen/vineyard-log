// Base map imagery for every map in the app. Pick one with the layer button on a map.
// Keys live in Vineyard settings (stored in the database behind the login), never in this code.
//   Mapbox: free account, no card; paste the public token (pk....).
//   Google: Map Tiles API key (needs a Google Cloud billing account; light use is free).
//   Drone: an XYZ tile URL from your drone mapping app ({z}/{x}/{y}), added as the sharpest layer.

const PICK = 'vineyard-basemap';
const KEYS = 'vineyard-map-keys';
export const mapKeys = settings => ({ ...(JSON.parse(localStorage.getItem(KEYS) || '{}')), ...(settings?.map || {}) });
export const rememberKeys = k => localStorage.setItem(KEYS, JSON.stringify(k || {}));

let googleSession = null; // { key, session, expiry }
async function googleTiles(key) {
  if (googleSession?.key === key && googleSession.expiry > Date.now() / 1000 + 600) return googleSession.session;
  const r = await fetch('https://tile.googleapis.com/v1/createSession?key=' + encodeURIComponent(key), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mapType: 'satellite', language: 'en-US', region: 'US' }) });
  if (!r.ok) throw new Error('Google key was refused (' + r.status + ')');
  const j = await r.json(); googleSession = { key, session: j.session, expiry: Number(j.expiry) }; return j.session;
}

// Returns [{ id, name, make() }] for the imagery this vineyard can use, sharpest first.
export function basemaps(L, settings) {
  const k = mapKeys(settings), out = [];
  if (k.drone) out.push({ id: 'drone', name: 'Drone photo', make: () => L.tileLayer(k.drone, { maxZoom: 24, maxNativeZoom: Number(k.droneMaxZoom) || 22, attribution: 'Drone imagery' }) });
  if (k.google) out.push({ id: 'google', name: 'Google satellite', make: () => {
    const lyr = L.tileLayer('', { maxZoom: 22, maxNativeZoom: 21 });
    // Google requires its logo and the imagery credits for the area in view.
    let session = null, last = '';
    const credit = async () => {
      const m = lyr._map; if (!m || !session) return;
      const b = m.getBounds(), q = new URLSearchParams({ session, key: k.google, zoom: String(Math.min(21, Math.round(m.getZoom()))),
        north: b.getNorth(), south: b.getSouth(), east: b.getEast(), west: b.getWest() });
      try {
        const j = await (await fetch('https://tile.googleapis.com/tile/v1/viewport?' + q)).json();
        const txt = '<img src="https://maps.gstatic.com/mapfiles/api-3/images/google_white5_hdpi.png" alt="Google" style="height:14px;vertical-align:-3px;background:#0006;padding:1px 3px;border-radius:3px"> ' + (j.copyright || 'Imagery © Google');
        if (txt !== last) { m.attributionControl.removeAttribution(last); m.attributionControl.addAttribution(txt); last = txt; }
      } catch {}
    };
    lyr.on('add', () => { lyr._map.on('moveend', credit); credit(); });
    lyr.on('remove', e => { e.target._map?.off('moveend', credit); if (last) e.target._map?.attributionControl.removeAttribution(last); last = ''; });
    googleTiles(k.google).then(s => { session = s; lyr.setUrl(`https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=${encodeURIComponent(s)}&key=${encodeURIComponent(k.google)}`); credit(); })
      .catch(e => lyr.fire('keyerror', { message: e.message }));
    return lyr;
  } });
  if (k.mapbox) out.push({ id: 'mapbox', name: 'Mapbox satellite', make: () => L.tileLayer(`https://api.mapbox.com/styles/v1/mapbox/satellite-v9/tiles/512/{z}/{x}/{y}@2x?access_token=${encodeURIComponent(k.mapbox)}`,
    { tileSize: 512, zoomOffset: -1, maxZoom: 22, maxNativeZoom: 22, attribution: '© Mapbox © Maxar' }) });
  out.push({ id: 'clarity', name: 'Esri Clarity', make: () => L.tileLayer('https://clarity.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 22, maxNativeZoom: 19, attribution: 'Imagery © Esri' }) });
  out.push({ id: 'esri', name: 'Esri World Imagery', make: () => L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 22, maxNativeZoom: 19, attribution: 'Imagery © Esri' }) });
  return out;
}

// Adds the chosen imagery to a map, plus a switcher when there's more than one choice.
export function addBase(L, m, settings, onError) {
  const list = basemaps(L, settings);
  const want = localStorage.getItem(PICK);
  const layers = Object.fromEntries(list.map(b => [b.name, b.make()]));
  const first = list.find(b => b.id === want) || list[0];
  layers[first.name].addTo(m); m._vlFirst = first.id;
  m.setMaxZoom(22);
  Object.values(layers).forEach(l => l.on('keyerror', e => onError?.(e.message)));
  if (list.length > 1) L.control.layers(layers, null, { position: 'topright', collapsed: true }).addTo(m);
  m.on('baselayerchange', e => { const b = list.find(x => x.name === e.name); if (b) localStorage.setItem(PICK, b.id); });
  imageryDateBox(L, m);
  return m;
}

// Shows when the Esri photo under the map center was taken (Esri publishes this; Mapbox and Google don't).
async function esriDate(lat, lon) {
  const d = 0.002, q = new URLSearchParams({ geometry: `${lon},${lat}`, geometryType: 'esriGeometryPoint', sr: '4326', layers: 'all', tolerance: '1',
    mapExtent: `${lon - d},${lat - d},${lon + d},${lat + d}`, imageDisplay: '400,400,96', returnGeometry: 'false', f: 'json' });
  const r = await fetch('https://services.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer/identify?' + q);
  const j = await r.json();
  const hits = (j.results || []).map(x => x.attributes || {}).filter(a => a.SRC_DATE2 || a.SRC_DATE);
  const best = hits.sort((a, b) => (Number(a.SRC_RES) || 99) - (Number(b.SRC_RES) || 99))[0];
  if (!best) return null;
  const raw = best.SRC_DATE2 ?? best.SRC_DATE;
  const s = String(raw);
  const dt = /^\d{8}$/.test(s) ? new Date(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)) : new Date(Number(raw) || raw);
  if (isNaN(dt)) return null;
  return { date: dt, res: best.SRC_RES ? Number(best.SRC_RES) : null, source: best.NICE_NAME || best.SRC_DESC || '' };
}
export function imageryDateBox(L, m) {
  const box = L.control({ position: 'bottomleft' });
  box.onAdd = () => { const el = L.DomUtil.create('div', 'imgdate'); el.hidden = true; return el; };
  box.addTo(m);
  const el = box.getContainer();
  let active = localStorage.getItem(PICK) || '', t;
  const update = () => {
    clearTimeout(t);
    if (!/^(esri|clarity)$/.test(active) && active) { el.hidden = true; return; }
    t = setTimeout(async () => {
      const c = m.getCenter();
      try {
        const info = await esriDate(c.lat, c.lng);
        if (!info) { el.hidden = true; return; }
        el.textContent = `Esri photo taken ${info.date.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}${info.res ? ` · ${Math.round(info.res * 100)} cm` : ''}`;
        el.hidden = false;
      } catch { el.hidden = true; }
    }, 500);
  };
  m.on('moveend', update);
  m.on('baselayerchange', e => { active = e.name === 'Esri Clarity' ? 'clarity' : e.name === 'Esri World Imagery' ? 'esri' : 'other'; update(); });
  active = m._vlFirst || active;
  update();
}
