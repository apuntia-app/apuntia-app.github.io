/* Apuntia Studio · Service Worker
 * 1) La app pide los archivos (fotos, PDFs) a la dirección _blob/<id>: aquí los traemos
 *    de Supabase Storage con la sesión de quien ha entrado (solo cada persona ve los suyos).
 * 2) Guarda una copia de la app: se abre con ella al momento, y la versión nueva se baja por detrás.
 *    Ojo: al cambiar cualquier archivo de SHELL hay que subir VERSION, o nadie verá el cambio.
 * 3) Enseña los avisos que llegan con la app cerrada.
 */
const VERSION = 'v40';
const SHELL = ['./', 'index.html', 'shim.js', 'config.js', 'lib/supabase.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/favicon.svg'];
const CDN = /^https:\/\/(cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net)\//;
let auth = null; // { url, key, token }

self.addEventListener('install', e => {
  // Se baja todo de una vez y sin copias viejas. Si algo falla, sigue la versión anterior y se prueba otro día.
  e.waitUntil(caches.open('shell-' + VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== 'shell-' + VERSION && k !== 'cdn' && k !== 'archivos') await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('message', e => { if (e.data?.type === 'bk-auth') auth = e.data });

async function askClient() {
  const cs = await self.clients.matchAll({ type: 'window' });
  for (const c of cs) {
    const a = await new Promise(ok => {
      const ch = new MessageChannel();
      ch.port1.onmessage = m => ok(m.data);
      c.postMessage({ type: 'bk-need-auth' }, [ch.port2]);
      setTimeout(() => ok(null), 3000);
    });
    if (a?.token) return a;
  }
  return null;
}

// Archivos guardados en este navegador (sin cuenta): están en IndexedDB.
function localBlob(id) {
  return new Promise(ok => {
    const r = indexedDB.open('apuntia-files', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('f');
    r.onerror = () => ok(new Response('No encontrado', { status: 404 }));
    r.onsuccess = () => {
      const d = r.result, g = d.transaction('f').objectStore('f').get(id);
      g.onsuccess = () => { d.close(); const v = g.result; ok(v ? new Response(v.blob, { headers: { 'Content-Type': v.type || 'application/octet-stream' } }) : new Response('No encontrado', { status: 404 })) };
      g.onerror = () => { d.close(); ok(new Response('No encontrado', { status: 404 })) };
    };
  });
}

async function blob(id) {
  if (id.startsWith('local-')) return localBlob(id);
  // Un archivo subido no cambia nunca: con la copia se abre al momento y también sin internet. Se borra al cerrar sesión.
  const ca = await caches.open('archivos').catch(() => null), ck = new URL('./_blob/' + encodeURIComponent(id), self.location).href, ya = await ca?.match(ck); if (ya) return ya;
  if (!auth?.token) auth = await askClient();
  if (!auth?.token) return new Response('Sin sesión', { status: 401 });
  const get = () => fetch(auth.url + '/storage/v1/object/authenticated/files/' + id.split('/').map(encodeURIComponent).join('/'),
    { headers: { Authorization: 'Bearer ' + auth.token, apikey: auth.key } });
  let r = await get();
  if (r.status === 400 || r.status === 401 || r.status === 403) { // la sesión puede haber caducado
    const a = await askClient(); if (a?.token && a.token !== auth.token) { auth = a; r = await get() }
  }
  if (r.ok && ca && +(r.headers.get('content-length') || 0) < 20e6) { const d = r.clone(); ca.put(ck, d).then(async () => { const K = await ca.keys(); for (const k of K.slice(0, Math.max(0, K.length - 80))) await ca.delete(k) }).catch(() => {}) }
  return r;
}

// La app en sí: la copia guardada, toda de la misma versión. Si falta, se va a internet.
const RAIZ = new URL('./', self.location).pathname;
const deLaApp = u => { const p = u.pathname.startsWith(RAIZ) ? u.pathname.slice(RAIZ.length) : null; return p === '' || p === 'index.html' ? './' : SHELL.includes(p) ? p : null };
async function shellFirst(req, f) {
  const hit = await (await caches.open('shell-' + VERSION)).match(f);
  return hit || networkFirst(req);
}
// Lo demás, primero internet (para tener siempre la última versión); si no hay, la copia guardada.
async function networkFirst(req) {
  const c = await caches.open('shell-' + VERSION);
  try {
    // no-cache: pregunta siempre al servidor si hay versión nueva (GitHub Pages guarda copias 10 min)
    const r = await fetch(req, { cache: 'no-cache' });
    if (r.ok) c.put(req, r.clone());
    return r;
  } catch (e) {
    return (await c.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' && await c.match('index.html')) || Response.error();
  }
}
// Librerías de los CDN (versiones fijas): la copia guardada vale para siempre.
async function cacheFirst(req) {
  const c = await caches.open('cdn');
  const hit = await c.match(req);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok) c.put(req, r.clone());
  return r;
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin === location.origin && u.pathname.includes('/_blob/')) {
    e.respondWith(blob(decodeURIComponent(u.pathname.split('/_blob/')[1] || '')));
  } else if (u.origin === location.origin && deLaApp(u) !== null) {
    e.respondWith(shellFirst(req, deLaApp(u)));
  } else if (u.origin === location.origin) {
    e.respondWith(networkFirst(req));
  } else if (CDN.test(req.url)) {
    e.respondWith(cacheFirst(req));
  }
});

/* ---------- avisos ---------- */
self.addEventListener('push', e => {
  let d = {}; try { d = e.data.json() } catch (x) {}
  e.waitUntil((async () => {
    // Con la app delante, los bloques del horario ya los avisa ella. (Safari obliga a enseñar siempre el aviso.)
    const safari = /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Android/.test(navigator.userAgent);
    if (!safari && /^s\|/.test(d.id || '')) {
      const cs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (cs.some(c => c.visibilityState === 'visible')) return;
    }
    await self.registration.showNotification(d.title || 'Apuntia', { body: d.body || '', icon: 'icons/icon-192.png', badge: 'icons/aviso.png', tag: d.id || 'apuntia', lang: 'es', data: { ir: d.ir || '' } });
  })());
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const ir = e.notification.data?.ir || '';
  e.waitUntil((async () => {
    const cs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const c = cs.find(x => x.visibilityState === 'visible') || cs[0];
    if (c) { try { await c.focus(); c.postMessage({ type: 'ap-ir', ir }); return } catch (x) {} }
    await self.clients.openWindow('./' + (ir ? '?ir=' + encodeURIComponent(ir) : ''));
  })());
});
