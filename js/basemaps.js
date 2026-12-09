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
    const lyr = L.tileLayer('', { maxZoom: 22, maxNativeZoom: 21, attribution: 'Imagery © Google' });
    googleTiles(k.google).then(s => lyr.setUrl(`https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=${encodeURIComponent(s)}&key=${encodeURIComponent(k.google)}`))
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
  layers[first.name].addTo(m);
  m.setMaxZoom(22);
  Object.values(layers).forEach(l => l.on('keyerror', e => onError?.(e.message)));
  if (list.length > 1) L.control.layers(layers, null, { position: 'topright', collapsed: true }).addTo(m);
  m.on('baselayerchange', e => { const b = list.find(x => x.name === e.name); if (b) localStorage.setItem(PICK, b.id); });
  return m;
}
