/* Baluki Studio · versión web
 * Este archivo hace de "puente": la app se escribió para funcionar dentro de Claude
 * (window.claude.use('db'), 'user', 'assets', 'downloads', 'dictation'…).
 * Aquí damos esas mismas piezas, pero usando Supabase (cuentas y datos)
 * y el propio navegador (descargas y dictado). Así el código de la app no cambia.
 * La IA ('sample') va por nuestro servidor (supabase/functions/ai), que guarda la clave de Anthropic.
 */
(function () {
  if (window.claude) return; // dentro de Claude no hace falta el puente

  const CFG = window.BALUKI_CONFIG || {};
  const SB_VER = '2.120.1';
  const SB_SRC = [
    'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@' + SB_VER + '/dist/umd/supabase.min.js',
    'https://unpkg.com/@supabase/supabase-js@' + SB_VER + '/dist/umd/supabase.min.js',
  ];
  const configured = CFG.supabaseUrl && CFG.supabaseAnonKey && !/TU-PROYECTO|TU-CLAVE/.test(CFG.supabaseUrl + CFG.supabaseAnonKey);

  function loadScript(src) {
    return new Promise((ok, ko) => {
      const s = document.createElement('script');
      s.src = src; s.onload = ok; s.onerror = ko;
      document.head.appendChild(s);
    });
  }
  async function loadSupabase() {
    if (window.supabase?.createClient) return window.supabase;
    for (const src of SB_SRC) { try { await loadScript(src); if (window.supabase?.createClient) return window.supabase } catch (e) {} }
    throw new Error('No se pudo cargar Supabase');
  }

  /* ---------- cliente y sesión ---------- */
  let sb = null, session = null;
  const ready = (async () => {
    if (!configured) return null;
    const lib = await loadSupabase();
    sb = lib.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
    session = (await sb.auth.getSession()).data.session;
    sb.auth.onAuthStateChange((ev, s) => {
      const before = session?.user?.id;
      session = s; tellSW();
      if (s && !before) { hideLogin(); loginWaiters.splice(0).forEach(f => f(s)) }
      if (!s && before) location.reload(); // al cerrar sesión, empezar de cero
    });
    tellSW();
    return sb;
  })().catch(e => { console.error(e); return null });

  const loginWaiters = [];
  async function needSession() {
    const c = await ready; if (!c) return null;
    if (session) return session;
    showLogin();
    return new Promise(ok => loginWaiters.push(ok));
  }

  /* ---------- pantalla de entrar ---------- */
  let loginEl = null;
  function showLogin() {
    if (loginEl) return;
    loginEl = document.createElement('div');
    loginEl.id = 'bk-login';
    loginEl.innerHTML = `<style>
      #bk-login{position:fixed;inset:0;z-index:99999;display:grid;place-items:center;background:var(--bg,#f6f5fb);font:16px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--ink,#1d1b26);padding:20px}
      #bk-login .bx{width:min(380px,100%);background:var(--card,#fff);border-radius:22px;padding:28px 24px;box-shadow:0 10px 40px rgba(40,30,90,.12);text-align:center}
      #bk-login h1{font-size:26px;margin:0 0 4px}#bk-login p{margin:6px 0 18px;color:var(--mut,#6b6880)}
      #bk-login input{width:100%;box-sizing:border-box;font:inherit;padding:12px 14px;border-radius:12px;border:1.5px solid rgba(0,0,0,.15);background:transparent;color:inherit}
      #bk-login button{width:100%;font:inherit;font-weight:600;padding:12px;border-radius:12px;border:0;margin-top:10px;cursor:pointer}
      #bk-login .pri{background:var(--acc,#6c4cf1);color:#fff}#bk-login .gh{background:transparent;border:1.5px solid rgba(0,0,0,.15);color:inherit}
      #bk-login .or{margin:16px 0 6px;font-size:13px;color:var(--mut,#6b6880)}#bk-login .msg{min-height:1.4em;margin-top:12px;font-size:14px}
      #bk-login .legal{font-size:12px;margin-top:16px;color:var(--mut,#6b6880)}
    </style>
    <form class="bx" novalidate>
      <h1>Baluki Studio</h1>
      <p>Entra para guardar tus apuntes y verlos en todos tus aparatos.</p>
      <input type="email" name="email" placeholder="Tu correo" autocomplete="email" required>
      <button class="pri" type="submit">Enviarme un enlace para entrar</button>
      <div class="or">o bien</div>
      <button class="gh" type="button" data-g>Entrar con Google</button>
      <div class="msg" aria-live="polite"></div>
      <div class="legal">Si tienes menos de 14 años, necesitas el permiso de tu padre, madre o tutor para crear una cuenta.</div>
    </form>`;
    document.body.appendChild(loginEl);
    const f = loginEl.querySelector('form'), msg = loginEl.querySelector('.msg');
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const email = f.email.value.trim();
      if (!/^\S+@\S+\.\S+$/.test(email)) { msg.textContent = 'Escribe un correo válido.'; return }
      msg.textContent = 'Enviando…';
      const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
      msg.textContent = error ? 'No se pudo enviar: ' + error.message : '¡Listo! Mira tu correo y pulsa el enlace para entrar.';
    });
    loginEl.querySelector('[data-g]').addEventListener('click', async () => {
      const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname } });
      if (error) msg.textContent = 'No se pudo entrar con Google: ' + error.message;
    });
  }
  function hideLogin() { loginEl?.remove(); loginEl = null }

  /* ---------- db: imita collection().doc().set/delete y onSnapshot ---------- */
  function makeCollection(uid) {
    const map = new Map();
    const subs = new Set();
    let loaded = false;
    const emit = () => {
      if (!loaded) return;
      const snap = { metadata: { fromCache: false }, docs: [...map].map(([id, v]) => ({ id, data: () => structuredClone(v) })) };
      subs.forEach(s => { try { s.next(snap) } catch (e) { console.error(e) } });
    };
    let emitT = 0;
    const emitSoon = () => { clearTimeout(emitT); emitT = setTimeout(emit, 30) };

    async function loadAll() {
      const rows = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await sb.from('docs').select('id,data').eq('user_id', uid).range(from, from + 999);
        if (error) throw error;
        rows.push(...data);
        if (data.length < 1000) break;
      }
      map.clear(); rows.forEach(r => map.set(r.id, r.data));
      loaded = true; emit();
    }

    let channel = null, first = true;
    function listen() {
      channel = sb.channel('docs-' + uid)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'docs', filter: 'user_id=eq.' + uid }, p => { map.set(p.new.id, p.new.data); emitSoon() })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'docs', filter: 'user_id=eq.' + uid }, p => { map.set(p.new.id, p.new.data); emitSoon() })
        // Los borrados no admiten filtro en Supabase: se filtran aquí.
        .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'docs' }, p => { if (p.old?.user_id === uid && map.delete(p.old.id)) emitSoon() })
        .subscribe(status => {
          if (status === 'SUBSCRIBED') { if (!first) loadAll().catch(() => {}); first = false } // al volver la conexión, recargar
        });
    }

    const quota = e => { const x = new Error(e?.message || 'error'); x.code = /quota|limit|too large|payload/i.test(e?.message || '') ? 'quota_exceeded' : (e?.code || 'error'); return x };

    return {
      doc(id) {
        return {
          async set(obj) {
            const v = structuredClone(obj); map.set(id, v);
            const { error } = await sb.from('docs').upsert({ user_id: uid, id, data: v, updated_at: new Date().toISOString() });
            if (error) throw quota(error);
          },
          async delete() {
            map.delete(id);
            const { error } = await sb.from('docs').delete().eq('user_id', uid).eq('id', id);
            if (error) throw quota(error);
          },
        };
      },
      onSnapshot(next, err) {
        const s = { next, err }; subs.add(s);
        if (loaded) emit();
        else if (!channel) { listen(); loadAll().catch(e => { console.error(e); err && err(e) }) }
        return () => subs.delete(s);
      },
    };
  }

  const db = {
    _cols: new Map(),
    collection(path) {
      const uid = session.user.id;
      if (!this._cols.has(uid)) this._cols.set(uid, makeCollection(uid));
      return this._cols.get(uid);
    },
  };

  /* ---------- assets: archivos en Supabase Storage ---------- */
  const assets = {
    async upload(file) {
      const uid = session.user.id;
      const ext = (file.name || '').match(/\.[a-z0-9]{1,6}$/i)?.[0]?.toLowerCase() || '';
      const path = uid + '/' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8) + ext;
      const { error } = await sb.storage.from('files').upload(path, file, { contentType: file.type || 'application/octet-stream', upsert: false });
      if (error) throw Object.assign(new Error(error.message), { code: /exceed|large|quota/i.test(error.message) ? 'quota_exceeded' : 'upload' });
      return { id: path, sizeBytes: file.size, contentType: file.type };
    },
    async delete(id) { await sb.storage.from('files').remove([id]) },
  };

  /* ---------- Service Worker: sirve /_blob/<id> con tu sesión ---------- */
  function tellSW() {
    if (!navigator.serviceWorker?.controller) return;
    navigator.serviceWorker.controller.postMessage({ type: 'bk-auth', url: CFG.supabaseUrl, key: CFG.supabaseAnonKey, token: session?.access_token || null });
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW', e));
    navigator.serviceWorker.addEventListener('controllerchange', tellSW);
    navigator.serviceWorker.addEventListener('message', e => {
      if (e.data?.type === 'bk-need-auth') {
        ready.then(() => e.ports[0]?.postMessage({ url: CFG.supabaseUrl, key: CFG.supabaseAnonKey, token: session?.access_token || null }));
      }
    });
  }

  // Esperar (como mucho 3 s) a que el Service Worker controle la página, para que los archivos carguen bien.
  function swReady() {
    if (!('serviceWorker' in navigator) || navigator.serviceWorker.controller) return Promise.resolve();
    return new Promise(ok => { navigator.serviceWorker.addEventListener('controllerchange', ok, { once: true }); setTimeout(ok, 3000) });
  }

  /* ---------- descargas: guardar un archivo ---------- */
  const downloads = {
    async save({ filename, data }) {
      const blob = data instanceof Blob ? data : new Blob([data]);
      const url = URL.createObjectURL(blob), a = document.createElement('a');
      a.href = url; a.download = filename || 'archivo'; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      return { ok: true };
    },
  };

  /* ---------- dictado con el micrófono del navegador ---------- */
  function makeDictation() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return null;
    const P = new Set(), F = new Set(), S = new Set();
    let rec = null, on = false;
    const fire = (set, x) => set.forEach(f => { try { f(x) } catch (e) {} });
    const sub = set => f => { set.add(f); return () => set.delete(f) };
    return {
      onPartial: sub(P), onFinal: sub(F), onState: sub(S),
      active: () => on,
      start() {
        if (on) return Promise.resolve();
        rec = new SR(); rec.lang = document.documentElement.lang || 'es-ES'; rec.interimResults = true; rec.continuous = true;
        // Igual que el dictado de Claude: onPartial = lo que se está diciendo ahora,
        // onFinal = cada trozo ya terminado (la app los va sumando).
        rec.onresult = e => {
          let interim = '';
          for (let i = e.resultIndex; i < e.results.length; i++) {
            const t = e.results[i][0].transcript;
            if (e.results[i].isFinal) { if (t.trim()) fire(F, { text: t }) } else interim += t;
          }
          if (interim) fire(P, { text: interim });
        };
        rec.onerror = e => { on = false; fire(S, { state: 'idle', reason: e.error === 'not-allowed' ? 'denied' : 'error' }) };
        rec.onend = () => { on = false; fire(S, { state: 'idle', reason: 'stopped' }) };
        try { rec.start(); on = true; fire(S, { state: 'listening' }) } catch (e) { fire(S, { state: 'idle', reason: 'error' }) }
        return Promise.resolve();
      },
      async stop() { try { rec?.stop() } catch (e) {} },
    };
  }
  const dictation = makeDictation();

  /* ---------- sample: la IA, a través de nuestro servidor (supabase/functions/ai) ---------- */
  const OK_IMG = /^image\/(jpeg|png|webp|gif)$/;
  async function toB64(blob) {
    if (!OK_IMG.test(blob.type || '')) { // otros formatos → JPEG
      const bm = await createImageBitmap(blob), c = document.createElement('canvas');
      c.width = bm.width; c.height = bm.height; c.getContext('2d').drawImage(bm, 0, 0);
      blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.88));
    }
    const buf = new Uint8Array(await blob.arrayBuffer());
    let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return { media_type: blob.type, data: btoa(bin) };
  }
  const fail = (code, text) => Object.assign(new Error(code), { code, text: text || '' });

  async function sample(input, opts = {}) {
    const messages = (typeof input === 'string' ? [{ role: 'user', content: input }] : input)
      .map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content ?? '') }));
    const images = opts.images?.length ? await Promise.all(opts.images.slice(0, 8).map(toB64)) : [];
    let r;
    try {
      r = await fetch(CFG.supabaseUrl + '/functions/v1/ai', {
        method: 'POST', signal: opts.signal,
        headers: { 'content-type': 'application/json', apikey: CFG.supabaseAnonKey, authorization: 'Bearer ' + (session?.access_token || '') },
        body: JSON.stringify({ messages, images }),
      });
    } catch (e) { throw fail(opts.signal?.aborted ? 'cancelled' : 'network') }
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      throw fail(r.status === 401 ? 'session_expired' : r.status === 429 ? 'rate_limited' : j.code || 'error');
    }
    const rd = r.body.getReader(), dec = new TextDecoder();
    let buf = '', text = '', stop = null;
    try {
      for (;;) {
        const { value, done } = await rd.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 2);
          if (!line.startsWith('data: ')) continue;
          const ev = JSON.parse(line.slice(6));
          if (ev.t) { text += ev.t; opts.onText?.({ text }) }
          if (ev.error) throw fail(ev.error === 'image_rejected_or_bad' ? (images.length ? 'image_rejected' : 'error') : ev.error, text);
          if (ev.done) stop = ev.stop;
        }
      }
    } catch (e) { if (e.code) throw e; throw fail(opts.signal?.aborted ? 'cancelled' : 'network', text) }
    if (stop === 'refusal') throw fail('refused', text);
    if (!stop) throw fail('network', text);
    return { text, truncated: stop === 'max_tokens' };
  }
  sample.json = async (prompt, opts = {}) => {
    const r = await sample(String(prompt) + '\n\nResponde SOLO con JSON válido: sin texto antes ni después y sin bloques de código.', opts);
    const t = r.text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    try { return JSON.parse(t) } catch (e) {
      const m = t.match(/[\[{][\s\S]*[\]}]/); if (m) { try { return JSON.parse(m[0]) } catch (e2) {} }
      throw fail('bad_json');
    }
  };
  sample.limits = async () => ({ images: { maxCount: 8 } });

  /* ---------- window.claude ---------- */
  window.claude = {
    async use(name) {
      switch (name) {
        case 'db': { const s = await needSession(); if (!s) return null; await swReady(); return db }
        case 'user': { const s = await needSession(); return s ? { id: async () => s.user.id, email: async () => s.user.email, signOut: () => sb.auth.signOut() } : null }
        case 'assets': return (await needSession()) ? assets : null;
        case 'downloads': return downloads;
        case 'dictation': return dictation;
        case 'sample': return (await needSession()) ? sample : null;
        default: return null;
      }
    },
  };
  window.balukiSignOut = () => sb?.auth.signOut();
})();
