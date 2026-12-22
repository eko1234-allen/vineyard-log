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
const SEEN = 'vl-version';
let last = 0;
// '20261222' + '02' reads as "Dec 22, 2026, release 2"
const label = v => new Date(+v.slice(0, 4), v.slice(4, 6) - 1, +v.slice(6, 8)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) + ', release ' + +v.slice(8);

function showBar(text, button, act) {
  document.getElementById('updbar')?.remove();
  const bar = document.createElement('div');
  bar.id = 'updbar'; bar.className = 'updbar'; bar.setAttribute('role', 'status');
  bar.innerHTML = `<span>${text}</span><button class="btn primary small" type="button">${button}</button>`;
  bar.querySelector('button').onclick = () => act(bar);
  document.body.append(bar);
  return bar;
}
async function update(bar, version) {
  bar.querySelector('button').disabled = true; bar.querySelector('span').textContent = 'Updating…';
  try { const reg = await navigator.serviceWorker?.getRegistration(); await reg?.update(); } catch {}
  location.replace(location.pathname + '?u=' + version + location.hash);
}
// Answers 'new', 'current' or 'offline'.
async function checkUpdate() {
  if (!RUNNING) return 'current';
  last = Date.now();
  try {
    const r = await fetch('version.json?t=' + last, { cache: 'no-store' });
    if (!r.ok) return 'offline';
    const { version } = await r.json();
    if (!version || version <= RUNNING) return 'current';
    if (document.getElementById('updbar')?.dataset.v !== version) showBar('A new version of Vineyard Log is ready.', 'Update now', b => update(b, version)).dataset.v = version;
    return 'new';
  } catch { return 'offline'; }
}
// Reopening or reloading the app can load a release without the bar ever showing, so say that it happened.
function sayUpdated() {
  if (!RUNNING) return;
  try {
    const before = localStorage.getItem(SEEN), used = before || localStorage.length > 0;
    localStorage.setItem(SEEN, RUNNING);
    if (!used || before === RUNNING) return;
  } catch { return; }
  const bar = showBar('You have the newest version.', 'OK', b => b.remove());
  setTimeout(() => { if (!bar.dataset.v) bar.remove(); }, 20e3);
}
function versionLine() {
  const el = document.getElementById('version');
  if (!el || !RUNNING) return;
  el.innerHTML = `<span>Version ${label(RUNNING)}</span><button class="btn small" type="button">Check for updates</button><span role="status"></span>`;
  const [, btn, msg] = el.children;
  btn.onclick = async () => {
    btn.disabled = true; msg.textContent = 'Checking…';
    const r = await checkUpdate();
    msg.textContent = { new: 'A new version is ready. Tap Update now at the top.', current: 'You have the newest version.', offline: 'Could not check. Try again when you are online.' }[r];
    btn.disabled = false;
  };
}
export function watchUpdates() {
  versionLine(); sayUpdated(); checkUpdate();
  setInterval(checkUpdate, 5 * 60e3);
  // On a Mac, a window left open beside others never counts as hidden, so also check when it is clicked or reopened.
  const soon = () => { if (document.visibilityState === 'visible' && Date.now() - last > 15e3) checkUpdate(); };
  document.addEventListener('visibilitychange', soon);
  for (const e of ['focus', 'pageshow', 'online']) addEventListener(e, soon);
}
