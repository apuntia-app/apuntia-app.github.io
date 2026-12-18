/* Baluki Studio · Service Worker
 * La app pide los archivos (fotos, PDFs) a la dirección /_blob/<id>.
 * Aquí los traemos de Supabase Storage con la sesión de quien ha entrado,
 * así solo cada persona puede ver sus archivos.
 */
let auth = null; // { url, key, token }

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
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

async function blob(req, id) {
  if (!auth?.token) auth = await askClient();
  if (!auth?.token) return new Response('Sin sesión', { status: 401 });
  const get = () => fetch(auth.url + '/storage/v1/object/authenticated/files/' + id.split('/').map(encodeURIComponent).join('/'),
    { headers: { Authorization: 'Bearer ' + auth.token, apikey: auth.key } });
  let r = await get();
  if (r.status === 400 || r.status === 401 || r.status === 403) { // la sesión puede haber caducado
    const a = await askClient(); if (a?.token && a.token !== auth.token) { auth = a; r = await get() }
  }
  return r;
}

self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin === location.origin && u.pathname.includes('/_blob/')) {
    const id = decodeURIComponent(u.pathname.split('/_blob/')[1] || '');
    e.respondWith(blob(e.request, id));
  }
});
