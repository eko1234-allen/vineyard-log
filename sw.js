// Lets Vineyard Log install as an app and open without a connection.
// Always asks the network first, so a new release shows up right away;
// the saved copy is used only when the network can't be reached.
// Supabase, weather and map tiles are other sites, so they are never cached here.
const CACHE = 'vineyard-log-2027010101';
const SHELL = ['./', 'index.html', 'css/style.css', 'js/app.js', 'js/data.js', 'js/config.js', 'js/weather.js', 'js/guide.js',
  'js/basemaps.js', 'js/photos.js', 'js/protocols.js', 'js/install.js', 'js/drone.js', 'js/gallery.js',
  'js/season.js', 'js/sim.js', 'js/simulate.js', 'js/vines.js', 'splat.html', 'js/cellar.js', 'js/kit3d.js', 'js/near.js', 'js/terrain.js', 'js/field3d.js', 'js/vine3d.js', 'css/sim.css', 'css/field.css', 'css/cellar.css', 'manifest.webmanifest', 'icons/icon-192.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.endsWith('version.json')) return;   // update check always asks the network
  e.respondWith(fetch(req).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || (req.mode === 'navigate' ? caches.match('./') : Response.error()))));
});
