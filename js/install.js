// "Install as an app" card, like the garden log's. Each browser installs a little differently:
// Chrome and Edge give a real Install button; Safari needs the Share or File menu, so we say where to tap.
const KEY = 'vl-install-hidden';
let deferred = null;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

export function registerApp() {
  if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; fill(); });
  addEventListener('appinstalled', () => { deferred = null; fill(); });
}

function how() {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const safari = /Safari/.test(ua) && !/Chrome|CriOS|FxiOS|EdgiOS|Edg\//.test(ua);
  if (deferred) return { button: true, text: 'Opens Vineyard Log in its own window with its own icon, like any other app.' };
  if (ios) return { text: safari ? 'To put Vineyard Log on your home screen, tap the Share button, then <b>Add to Home Screen</b>.' : 'To put Vineyard Log on your home screen, open this page in Safari, tap Share, then <b>Add to Home Screen</b>.' };
  if (safari && /Macintosh/.test(ua)) return { text: 'To keep Vineyard Log in your Dock as its own app, choose <b>File</b>, then <b>Add to Dock</b> in Safari’s menu bar.' };
  return null;
}

function hidden() { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } }

// Call after the Today page is drawn; it fills <section id="install"> if this browser can install.
export function fill() {
  const el = document.getElementById('install');
  if (!el) return;
  const h = !standalone() && !hidden() && how();
  el.hidden = !h;
  if (!h) return;
  el.innerHTML = `<div class="install"><img src="icons/icon-192.png" alt="" width="52" height="52"><div style="flex:1">
    <h3>Use Vineyard Log as an app</h3><p class="muted small" style="margin:4px 0 0">${h.text}</p></div>
    <div class="row">${h.button ? '<button class="btn primary" id="doInstall">Install as an app</button>' : ''}<button class="btn small" id="noInstall">Not now</button></div></div>`;
  el.querySelector('#doInstall')?.addEventListener('click', async () => {
    const d = deferred; if (!d) return; deferred = null;
    try { await d.prompt(); await d.userChoice; } catch { /* the browser refused; card refills below */ }
    fill();
  });
  el.querySelector('#noInstall').addEventListener('click', () => { try { localStorage.setItem(KEY, '1'); } catch {} el.hidden = true; });
}

// "Update now" bar, like the garden log's. version.json holds the newest release stamp;
// this copy of the app knows its own from the ?v= it was loaded with. Bump both on every release.
const RUNNING = new URL(import.meta.url).searchParams.get('v');
async function checkUpdate() {
  if (!RUNNING || document.getElementById('updbar')) return;
  try {
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
    const { version } = await r.json();
    if (!version || version <= RUNNING) return;
    const bar = document.createElement('div');
    bar.id = 'updbar'; bar.className = 'updbar'; bar.setAttribute('role', 'status');
    bar.innerHTML = '<span>A new version of Vineyard Log is ready.</span><button class="btn primary small" type="button">Update now</button>';
    bar.querySelector('button').onclick = async () => {
      bar.querySelector('button').disabled = true; bar.querySelector('span').textContent = 'Updating…';
      try { const reg = await navigator.serviceWorker?.getRegistration(); await reg?.update(); } catch {}
      location.replace(location.pathname + '?u=' + version + location.hash);
    };
    document.body.append(bar);
  } catch { /* offline: try again later */ }
}
export function watchUpdates() {
  checkUpdate();
  setInterval(checkUpdate, 30 * 60e3);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && checkUpdate());
}
