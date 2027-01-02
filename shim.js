/* Apuntia Studio · versión web
 * Este archivo hace de "puente": la app se escribió para funcionar dentro de Claude
 * (window.claude.use('db'), 'user', 'assets', 'downloads', 'dictation'…).
 * Aquí damos esas mismas piezas, pero usando Supabase (cuentas y datos)
 * y el propio navegador (descargas y dictado). Así el código de la app no cambia.
 * La IA ('sample') va por nuestro servidor (supabase/functions/ai), que guarda la clave de Anthropic.
 */
(function () {
  if (window.claude) return; // dentro de Claude no hace falta el puente

  const CFG = window.BALUKI_CONFIG || {};
  /* ---------- app de Android (Play Store) ----------
   * La app de Android abre esta misma web con ?app=play. Aquí se nota para enseñar la versión de la tienda (bloque «Play Store» de index.html).
   * La marca va por pestaña; la de localStorage solo cuenta si se ve sin la barra del navegador, porque Chrome comparte ese almacén. */
  const tienda = (() => {
    try {
      const u = new URL(location.href), solo = matchMedia('(display-mode: standalone),(display-mode: fullscreen)').matches;
      if (u.searchParams.get('app') === 'play' || /^android-app:\/\/com\.apuntia\.studio/.test(document.referrer)) {
        sessionStorage.setItem('ap-tda', '1'); localStorage.setItem('ap-tda', '1');
        u.searchParams.delete('app'); history.replaceState(history.state, '', u.pathname + u.search + u.hash);
      }
      return sessionStorage.getItem('ap-tda') === '1' || (solo && localStorage.getItem('ap-tda') === '1');
    } catch (e) { return false }
  })();
  if (tienda) { document.documentElement.classList.add('tda'); window.apTienda = true }
  const sinCuenta = () => { try { return tienda && localStorage.getItem('ap-sin') === '1' } catch (e) { return false } };
  const SB_VER = '2.120.1';
  const SB_SRC = [
    'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@' + SB_VER + '/dist/umd/supabase.min.js',
    'lib/supabase.js', // copia propia, por si falla lo de arriba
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
    // Sin internet no se puede renovar la sesión: se entra con la que había guardada y se renueva al volver la conexión.
    const SK = sb.auth.storageKey || 'sb-' + new URL(CFG.supabaseUrl).hostname.split('.')[0] + '-auth-token';
    const vieja = () => { try { const j = JSON.parse(localStorage.getItem(SK)); return j?.user?.id && j.refresh_token ? j : null } catch (e) { return null } };
    const antes = vieja(), pide = sb.auth.getSession().then(x => x.data.session || (x.error ? vieja() : null));
    session = antes ? await Promise.race([pide, new Promise(ok => setTimeout(() => ok(antes), navigator.onLine === false ? 0 : 3500))]) : await pide;
    sb.auth.onAuthStateChange((ev, s) => {
      if (!s && ev !== 'SIGNED_OUT') return; // sin conexión no es lo mismo que sin sesión
      const before = session?.user?.id;
      session = s; tellSW();
      if (s && !before) { hideLogin(); loginWaiters.splice(0).forEach(f => f(s)) }
      if (!s && before) { // al cerrar sesión, empezar de cero (y sin dejar aquí el chat: está guardado en la cuenta)
        try { ['pe-chat', 'pe-chatts', 'ap-push'].forEach(k => localStorage.removeItem(k)) } catch (e) {}
        Promise.race([Promise.all([pushCorta(), borraCopia()]), new Promise(ok => setTimeout(ok, 1500))]).finally(() => location.reload()); // este aparato deja de recibir avisos
      }
    });
    // Al volver la conexión se renueva la sesión al momento (la librería, tras un fallo, esperaría un rato).
    addEventListener('online', () => { try { sb.auth.lastRefreshFailure = null } catch (e) {} });
    tellSW();
    return sb;
  })().catch(e => { console.error(e); return null });

  const loginWaiters = [];
  async function needSession() {
    const c = await ready; if (!c) return null;
    if (tienda) await edadOk();
    if (session) return session;
    if (sinCuenta()) return null;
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
      #bk-login{position:fixed;inset:0;z-index:99999;overflow:hidden auto;overscroll-behavior:contain;font:16px/1.45 Lexend,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--i);
        --i:#1d1b26;--m:#5c5870;--c:#fff;--l:#dcd7f3;--f:#f6f4ff;--a:#4f46e5;--b1:#4338ca;--b2:#6d5cf0;--b3:#a78bfa;--er:#b91c1c;--ok:#15803d;background:var(--b1)}
      .dark #bk-login{--i:#f1effa;--m:#b4b0c8;--c:#1c1b2b;--l:#3a3856;--f:#25243a;--a:#6d63f0;--b1:#17153a;--b2:#2a2566;--b3:#463c9c;--er:#fca5a5;--ok:#86efac}
      #bk-login *{box-sizing:border-box}#bk-login [hidden]{display:none!important}#bk-login svg{display:block}
      #bk-login .sea{position:fixed;inset:0;overflow:hidden;pointer-events:none;background:#4338ca}
      #bk-login .wd{position:absolute;inset:0;opacity:0;transition:opacity .9s ease}#bk-login[data-m=k] .wd.k,#bk-login[data-m=j] .wd.j,#bk-login[data-m=p] .wd.p{opacity:1}
      #bk-login .wd.k{background:radial-gradient(90% 55% at 50% 0,#a78bfa,transparent 70%),linear-gradient(180deg,#6d5cf0,#4338ca)}
      #bk-login .wd.j{background:radial-gradient(80% 46% at 50% 100%,#d946a066,transparent 72%),radial-gradient(90% 50% at 50% 0,#4f6bf0,transparent 70%),linear-gradient(180deg,#2f35b4,#1d1a63)}
      #bk-login .wd.p{background:radial-gradient(90% 55% at 50% 0,#6a64b4,transparent 72%),linear-gradient(180deg,#3d3873,#1a1738)}
      .dark #bk-login .wd.k{background:radial-gradient(90% 55% at 50% 0,#463c9c,transparent 70%),linear-gradient(180deg,#2a2566,#17153a)}.dark #bk-login .wd.j{background:radial-gradient(80% 46% at 50% 100%,#a21c7a55,transparent 72%),linear-gradient(180deg,#1b1f63,#0e0d2b)}.dark #bk-login .wd.p{background:radial-gradient(90% 55% at 50% 0,#3a3570,transparent 72%),linear-gradient(180deg,#211e42,#0e0c20)}
      #bk-login .wd.j::before,#bk-login .wd.p::before{content:"";position:absolute;inset:0;background:#fff;opacity:.13;-webkit-mask:var(--jcv,linear-gradient(transparent,transparent)) 50% 30%/cover;mask:var(--jcv,linear-gradient(transparent,transparent)) 50% 30%/cover}#bk-login .wd.p::before{opacity:.2;-webkit-mask-position:90% 70%;mask-position:90% 70%}
      #bk-login .wd svg{position:absolute;left:0;right:0;bottom:0;width:100%;height:92px;color:#0f0c3a}.dark #bk-login .wd svg{color:#070616}
      #bk-login .sea i{position:absolute;bottom:-48px;border-radius:50%;border:1.5px solid rgba(255,255,255,.34);background:radial-gradient(circle at 32% 28%,rgba(255,255,255,.42),rgba(255,255,255,.05) 46%);animation:bkup 16s linear infinite}
      @keyframes bkup{0%{transform:translate3d(0,0,0);opacity:0}8%{opacity:.8}50%{transform:translate3d(14px,-55vh,0)}88%{opacity:.6}100%{transform:translate3d(-8px,-112vh,0);opacity:0}}
      #bk-login .w{position:relative;min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:max(16px,env(safe-area-inset-top)) 16px max(16px,env(safe-area-inset-bottom))}
      #bk-login .he{width:min(428px,100%);text-align:center;color:#fff}
      #bk-login .lg{margin:0;font:800 44px/1 'Baloo 2',Lexend,sans-serif;letter-spacing:-.02em;color:#fff}#bk-login .lg i{font-style:normal;color:#facc15}
      #bk-login .sl{margin:4px auto 0;max-width:19em;font-size:16.5px;font-weight:500;line-height:1.35;text-wrap:balance;color:#fff}
      #bk-login .st{margin:12px auto 16px}
      #bk-login .tr{display:flex;align-items:flex-end;justify-content:center;gap:2px;height:122px}
      #bk-login .tr>span{position:relative;width:112px;height:112px;cursor:pointer;opacity:.78;transform:scale(.72);transform-origin:50% 88%;transition:transform .6s cubic-bezier(.3,1.35,.5,1),opacity .5s ease}
      #bk-login .tr>span::before{content:"";position:absolute;inset:-22px;border-radius:50%;background:radial-gradient(closest-side,rgba(255,255,255,.62),rgba(255,255,255,.2) 55%,transparent);opacity:0;transition:opacity .6s ease}.dark #bk-login .tr>span::before{background:radial-gradient(closest-side,rgba(255,255,255,.34),rgba(255,255,255,.1) 55%,transparent)}
      #bk-login[data-m=k] .tr .k,#bk-login[data-m=j] .tr .j,#bk-login[data-m=p] .tr .p{opacity:1;transform:scale(1.08)}#bk-login[data-m=k] .tr .k::before,#bk-login[data-m=j] .tr .j::before,#bk-login[data-m=p] .tr .p::before{opacity:1}
      #bk-login .tr .p{--tk2:#5d55d0;--tk1:#a7a2f0;--tk0:#37309a;--tk3:#dcdafc}
      #bk-login .tr b{position:absolute;inset:0;animation:bkfl 4.6s ease-in-out infinite}#bk-login .tr .j b{animation-delay:-1.6s}#bk-login .tr .p b{animation-delay:-3.1s}#bk-login .tr :is(svg,img){width:100%;height:100%}
      @keyframes bkfl{50%{transform:translate3d(0,-6px,0)}}
      #bk-login .lb{position:relative;height:42px;margin-top:10px;color:#fff}#bk-login .lb span{position:absolute;inset:0;opacity:0;transition:opacity .45s ease;font-size:14px;font-weight:500;line-height:1.35}#bk-login .lb b{display:block;font-size:17px;font-weight:700}#bk-login[data-m=k] .lb .k,#bk-login[data-m=j] .lb .j,#bk-login[data-m=p] .lb .p{opacity:1}
      #bk-login .bf{display:none}
      #bk-login .bx{position:relative;width:min(428px,100%);background:var(--c);border-radius:28px;padding:26px 22px 20px;box-shadow:0 24px 60px rgba(20,12,80,.34)}
      #bk-login h2{margin:0;font-size:23px;line-height:1.2;font-weight:700;letter-spacing:-.01em}#bk-login p{margin:5px 0 16px;max-width:none;text-wrap:pretty;color:var(--m);font-size:15.5px}#bk-login .s2 p b{color:var(--i);overflow-wrap:anywhere}
      #bk-login label{display:block;margin:0 0 6px;font-size:14px;font-weight:600}
      #bk-login .fi{position:relative}#bk-login .fi svg{position:absolute;left:15px;top:50%;width:22px;height:22px;margin-top:-11px;color:var(--m);pointer-events:none}
      #bk-login input{width:100%;height:54px;font:inherit;font-size:17px;padding:0 16px 0 48px;border-radius:16px;border:2px solid var(--l);background:var(--f);color:var(--i);outline:0;-webkit-appearance:none;appearance:none}
      #bk-login input::placeholder{color:var(--m);opacity:1}#bk-login input:focus{border-color:var(--a);background:var(--c)}
      #bk-login #bk-code{padding:0 12px;height:62px;text-align:center}#bk-login #bk-code.n{font-size:28px;font-weight:700;letter-spacing:.2em;padding-left:calc(12px + .2em);font-variant-numeric:tabular-nums}
      #bk-login button{display:flex;align-items:center;justify-content:center;gap:9px;width:100%;min-height:54px;margin-top:12px;padding:8px 14px;font:inherit;font-weight:700;border:0;border-radius:16px;cursor:pointer;transition:transform .15s}#bk-login button:active{transform:scale(.975)}
      #bk-login button svg{width:21px;height:21px}#bk-login .pri{background:var(--a);color:#fff;font-size:17px;box-shadow:0 8px 20px color-mix(in srgb,var(--a) 34%,transparent)}
      #bk-login button,#bk-login input{clip-path:none!important;border-radius:16px!important}#bk-login .pri.pri{background:var(--a)!important;transition:transform .15s,background-color .9s ease}#bk-login[data-m=k]{--a:#5b4bea}#bk-login[data-m=j]{--a:#3a45cf}#bk-login[data-m=p]{--a:#3b3580}.dark #bk-login[data-m=j]{--a:#5563ee}.dark #bk-login[data-m=p]{--a:#6a62c8}
      #bk-login .bz .pri{opacity:.7;pointer-events:none}
      #bk-login .gh{background:var(--f);color:var(--i);font-size:15px;min-height:46px}#bk-login :is(button,a):focus-visible{outline:3px solid #facc15;outline-offset:2px}
      #bk-login .two{display:flex;gap:8px}#bk-login .two button{margin-top:10px;font-weight:600}
      #bk-login .or{margin:14px 0 2px;text-align:center;font-size:14px;color:var(--m)}
      #bk-login .msg{margin:12px 0 0;max-width:none;padding:0;border:0;background:none;text-wrap:balance;font-size:14.5px;font-weight:600;line-height:1.4;text-align:center;color:var(--m)}#bk-login .msg:empty{display:none}#bk-login .msg.er{color:var(--er)}#bk-login .msg.ok{color:var(--ok)}
      #bk-login .legal{margin-top:14px;padding-top:13px;border-top:1px solid var(--l);font-size:12.5px;line-height:1.45;color:var(--m)}#bk-login .legal a{color:inherit;font-weight:600}
      #bk-login .he>*,#bk-login .bx{animation:bkin .6s cubic-bezier(.2,.9,.3,1) both}#bk-login .st{animation-delay:.06s}#bk-login .bx{animation-delay:.12s}@keyframes bkin{from{transform:translate3d(0,26px,0);opacity:0}}
      @media(max-width:359px){#bk-login .tr{gap:0}#bk-login .tr>span{width:100px;height:100px}#bk-login .tr{height:108px}#bk-login .bx{padding:20px 16px 16px;border-radius:24px}#bk-login h2{font-size:20px}#bk-login .two button{font-size:14px;padding:6px}}
      @media(max-width:819px) and (max-height:700px){#bk-login .st{margin:6px auto 12px}#bk-login .tr{height:104px}#bk-login .tr>span{width:96px;height:96px}#bk-login .lb{margin-top:7px}#bk-login .w:has(.s1[hidden]) .tr{height:84px}#bk-login .w:has(.s1[hidden]) .tr>span{width:78px;height:78px}#bk-login .w:has(.s1[hidden]) .st{margin:2px auto 8px}#bk-login .lg{font-size:34px}#bk-login .sl{display:none}#bk-login p{margin-bottom:12px}#bk-login #bk-code{height:54px}}
      @media(max-width:819px) and (max-height:600px){#bk-login .w .st.st{display:none}#bk-login .lg{font-size:30px;margin-bottom:8px}#bk-login .w{padding-top:10px;padding-bottom:10px}#bk-login input,#bk-login #bk-code{height:48px}#bk-login button{min-height:46px;margin-top:9px}#bk-login .two button{min-height:42px;margin-top:8px}#bk-login .legal{margin-top:10px;padding-top:9px;font-size:12px;line-height:1.35}#bk-login .msg{margin-top:8px;font-size:13.5px}}
      @media(max-width:819px){#bk-login .w:has(.s1[hidden]) :is(.sl,.lb){display:none}}
      @media(min-width:820px){#bk-login .w{flex-direction:row;gap:clamp(28px,5vw,84px);padding:28px 36px}#bk-login .he{width:min(470px,46%);text-align:left}#bk-login .lg{font-size:62px}#bk-login .sl{margin:8px 0 0;max-width:17em;font-size:21px}
        #bk-login .st{margin:26px 0 26px}#bk-login .tr{height:168px;justify-content:flex-start;gap:4px}#bk-login .tr>span{width:152px;height:152px}#bk-login .lb{height:50px;margin-top:14px}#bk-login .lb span{font-size:16px}#bk-login .lb b{font-size:20px}
        #bk-login .bf{display:grid;gap:11px;margin:0;padding:0;list-style:none}#bk-login .bf li{display:flex;align-items:center;gap:13px;font-size:16px;font-weight:500;line-height:1.35}#bk-login .bf svg{flex:none;width:40px;height:40px;padding:9px;border-radius:13px;background:rgba(255,255,255,.17)}
        #bk-login .bx{width:min(428px,48%);padding:34px 30px 24px}#bk-login h2{font-size:26px}}
      @media(min-width:820px) and (max-height:640px){#bk-login .st{margin:8px 0 14px}#bk-login .tr{height:112px}#bk-login .tr>span{width:104px;height:104px}#bk-login .lg{font-size:48px}#bk-login .sl{font-size:18px}}
      @media(prefers-reduced-motion:reduce){#bk-login *{animation:none!important;transition:none!important}#bk-login .sea i{bottom:auto;top:calc(var(--n,1)*11%);opacity:.5}}
    </style>
    <div class="sea" aria-hidden="true"><div class="wd p"></div><div class="wd j"><svg><defs><pattern id="bk-sky" width="400" height="92" patternUnits="userSpaceOnUse"><path fill="currentColor" opacity=".45" d="M-6 92V24h30V92zM29 92V24h30V92zM59 92V24h22V92zM86 92V58h22V92zM113 92V50h26V92zM139 92V24h18V92zM162 92V16h30V92zM192 92V24h18V92zM210 92V58h18V92zM228 92V24h22V92zM250 92V42h30V92zM285 92V24h22V92zM307 92V34h26V92zM333 92V34h18V92zM353 92V24h30V92zM383 92V42h26V92z"/><path fill="currentColor" d="M-6 92V62h32V92zM26 92V76h32V92zM63 92V54h32V92zM95 92V76h20V92zM120 92V44h20V92zM140 92V44h26V92zM166 92V62h26V92zM192 92V68h20V92zM214 92V44h26V92zM240 92V68h32V92zM277 92V44h26V92zM308 92V44h26V92zM334 92V76h32V92zM366 92V62h20V92zM391 92V44h26V92z"/><path fill="#ffd58a" opacity=".75" d="M-1 70h3v4h-3zM15 70h3v4h-3zM-1 80h3v4h-3zM15 80h3v4h-3zM31 84h3v4h-3zM47 84h3v4h-3zM84 62h3v4h-3zM68 82h3v4h-3zM100 84h3v4h-3zM125 52h3v4h-3zM145 62h3v4h-3zM145 82h3v4h-3zM171 70h3v4h-3zM227 72h3v4h-3zM219 82h3v4h-3zM245 76h3v4h-3zM282 52h3v4h-3zM290 52h3v4h-3zM282 62h3v4h-3zM313 52h3v4h-3zM313 62h3v4h-3zM339 84h3v4h-3zM371 80h3v4h-3zM404 52h3v4h-3zM396 62h3v4h-3zM404 62h3v4h-3zM404 82h3v4h-3z"/></pattern></defs><rect width="100%" height="92" fill="url(#bk-sky)"/></svg></div><div class="wd k"><i style="left:6%;width:16px;height:16px;animation-duration:13s;animation-delay:-2s"></i><i style="left:17%;width:34px;height:34px;animation-duration:19s;animation-delay:-9s"></i><i style="left:31%;width:10px;height:10px;animation-duration:11s;animation-delay:-6s"></i><i style="left:46%;width:22px;height:22px;animation-duration:17s;animation-delay:-13s"></i><i style="left:62%;width:12px;height:12px;animation-duration:12s;animation-delay:-4s"></i><i style="left:74%;width:40px;height:40px;animation-duration:21s;animation-delay:-16s"></i><i style="left:86%;width:18px;height:18px;animation-duration:14s;animation-delay:-8s"></i><i style="left:94%;width:28px;height:28px;animation-duration:18s;animation-delay:-1s"></i></div></div>
    <div class="w">
      <section class="he">
        <h1 class="lg" aria-label="Apuntia Studio">apuntia<i>.</i></h1>
        <div class="sl">Tu app de estudio, a la medida de tu curso.</div>
        <div class="st" aria-hidden="true">
          <div class="tr"><span class="k" data-w="k"><b></b></span><span class="j" data-w="j"><b></b></span><span class="p" data-w="p"><b></b></span></div>
          <div class="lb"><span class="k"><b>Divertido</b>${tienda ? 'Con Tinta y sus islas' : 'De 5.º de Primaria a 2.º de ESO'}</span><span class="j"><b>Intermedio</b>3.º y 4.º de ESO</span><span class="p"><b>Atlas</b>Bachillerato, FP y universidad</span></div>
        </div>
        <ul class="bf"><li><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="7" y="4" width="13" height="13" rx="3"/><path d="M4 8v9a3 3 0 0 0 3 3h9"/></svg>Tarjetas que vuelven justo cuando toca repasarlas</li><li><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M8.500 3v4M15.500 3v4M9 15l2 2 4-4"/></svg>Un plan para cada semana, según tus exámenes</li><li><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.500"/><path d="M12 7.500V12l3 2"/></svg>Modo focus para estudiar sin distracciones</li></ul>
      </section>
      <form class="bx" novalidate>
        <div class="in"><h2>Entra o crea tu cuenta</h2><p>Sin contraseñas: te mandamos un código al correo y ya está.</p></div>
        <div class="s1">
          <label for="bk-mail">Tu correo</label>
          <div class="fi"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7.500 8 6 8-6"/></svg><input id="bk-mail" type="email" name="email" placeholder="nombre@correo.com" autocomplete="email" required></div>
          <button class="pri" type="submit">Enviarme el código <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button>
          <div class="or">o bien</div>
          <button class="gh" type="button" data-g>Entrar con Google</button>
        </div>
        <div class="s2" hidden>
          <h2>Mira tu correo</h2>
          <p>Te hemos enviado un código a <b></b>. Si el correo trae un enlace, púlsalo y entras directamente.</p>
          <label for="bk-code">Escribe el código</label>
          <input id="bk-code" name="code" type="text" autocomplete="one-time-code" autocapitalize="off" autocorrect="off" spellcheck="false" inputmode="numeric" placeholder="Los números del correo">
          <button class="pri" type="submit">Entrar <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button>
          <div class="two"><button class="gh" type="button" data-re>Enviar otro</button><button class="gh" type="button" data-back>Cambiar correo</button></div>
        </div>
        <div class="msg" aria-live="polite"></div>
        ${tienda ? '<button class="gh sin" type="button">Usar sin cuenta</button>' : ''}
        <div class="legal">${tienda ? 'Sin cuenta, todo se guarda solo en este dispositivo. Puedes crearla más adelante.' : 'Si tienes menos de 14 años, necesitas el permiso de tu padre, madre o tutor para crear una cuenta.'} Al entrar aceptas la <a href="privacidad.html" target="_blank" rel="noopener">política de privacidad</a>.</div>
      </form>
    </div>`;
    document.body.appendChild(loginEl);
    const f = loginEl.querySelector('form'), msg = loginEl.querySelector('.msg');
    const s1 = f.querySelector('.s1'), s2 = f.querySelector('.s2'), KEY = 'bk-otp';
    let email = '', busy = false;
    const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
    // Las tres Tintas (una por modo) ponen una cara distinta según lo que pasa.
    const MD = ['k', 'j', 'p'], fig = [...loginEl.querySelectorAll('.tr>span')];
    const face = m => fig.forEach(x => { const b = x.firstChild; try { b.innerHTML = window.tintaDe(m, x.dataset.w) } catch (e) { if (!b.firstChild && x.dataset.w === 'k') b.innerHTML = '<img src="icons/icon-192.png" alt="" style="border-radius:50%">' } });
    face('happy');
    // Se van turnando, y el fondo cambia al mundo de cada una. Al escribir se quedan quietas, para no distraer.
    let turn = 0, tick = 0;
    const show = m => { loginEl.dataset.m = m };
    const rest = () => { clearInterval(tick); tick = 0 };
    show('k');
    if (!calm) tick = setInterval(() => { if (!loginEl) return rest(); if (!document.hidden) show(MD[turn = (turn + 1) % 3]) }, 3800);
    fig.forEach(x => x.addEventListener('click', () => { rest(); show(x.dataset.w) }));
    f.addEventListener('focusin', e => { if (e.target.matches('input')) rest() });
    const say = (t, k = '') => {
      msg.textContent = t; msg.className = 'msg ' + k;
      if (k === 'er') { face('oops'); if (!calm) f.animate([{ transform: 'none' }, { transform: 'translateX(-7px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(-3px)' }, { transform: 'none' }], 320) }
    };
    const work = b => { busy = b; f.classList.toggle('bz', b) };
    const move = go => { // la tarjeta cambia de tamaño: se desliza en vez de dar un salto
      const L = [loginEl.querySelector('.he'), f], y = L.map(x => x.getBoundingClientRect().top); go(); if (calm) return;
      const o = { duration: 380, easing: 'cubic-bezier(.2,.9,.3,1)' };
      L.forEach((x, i) => { const d = y[i] - x.getBoundingClientRect().top; if (d) x.animate([{ transform: `translate3d(0,${d}px,0)` }, { transform: 'none' }], o) });
      for (const x of f.querySelectorAll(email ? '.s2>*' : '.in,.s1>*')) x.animate([{ transform: `translate3d(${email ? 30 : -30}px,0,0)`, opacity: 0 }, { transform: 'none', opacity: 1 }], o);
    };
    // Se recuerda el correo: al ir a mirar el buzón, el móvil puede cerrar la app.
    const step = to => {
      email = to; s1.hidden = f.querySelector('.in').hidden = !!to; s2.hidden = !to; f.code.value = ''; f.code.className = ''; s2.querySelector('p b').textContent = to;
      try { to ? localStorage.setItem(KEY, JSON.stringify({ email: to, t: Date.now() })) : localStorage.removeItem(KEY) } catch (e) {}
    };
    const why = er => {
      const t = (er.code || '') + ' ' + (er.message || '');
      if (/not.authorized/i.test(t)) return 'De momento, Apuntia solo puede enviar correos a los miembros del equipo.';
      if (/rate.limit|security purposes/i.test(t)) return 'Se han pedido demasiados correos. Espera un rato y prueba otra vez.';
      if (/expired|invalid/i.test(t)) return 'Ese código no vale: puede estar mal escrito o haber caducado. Míralo bien o pide otro.';
      if (/fetch|network/i.test(t)) return 'No hay conexión. Prueba otra vez.';
      return 'No se pudo: ' + er.message;
    };
    async function send(to) {
      if (busy) return; work(true); say('Enviando…');
      const { error } = await sb.auth.signInWithOtp({ email: to, options: { emailRedirectTo: location.origin + location.pathname } });
      work(false);
      if (error) { say(why(error), 'er'); return }
      const nuevo = email !== to; nuevo ? move(() => step(to)) : step(to);
      say('¡Enviado! Si no lo ves, mira en spam.', 'ok'); face('party'); if (matchMedia('(pointer:fine)').matches) f.code.focus({ preventScroll: true });
    }
    // Saca del enlace del correo su clave de un solo uso (algunos correos envuelven el enlace en otro).
    function readCode(v) {
      const digits = v.replace(/[\s-]/g, '');
      if (/^\d{6,10}$/.test(digits)) return { email, token: digits, type: 'email' };
      for (let i = 0; i < 3; i++) {
        const k = v.match(/[?&]token(?:_hash)?=([\w-]+)/), ty = v.match(/[?&]type=(magiclink|signup|email|invite)\b/);
        if (k && ty) return { token_hash: k[1], type: ty[1] };
        try { v = decodeURIComponent(v) } catch (e) { break }
      }
      return null;
    }
    async function enter() {
      if (busy) return;
      const c = readCode(f.code.value.trim());
      if (!c) { say('Escribe el código del correo, con todos sus números.', 'er'); return }
      work(true); say('Entrando…');
      const { error } = await sb.auth.verifyOtp(c);
      work(false);
      if (error) { say(why(error), 'er'); f.code.value = ''; f.code.className = ''; return }
      try { localStorage.removeItem(KEY) } catch (e) {}
    }
    f.addEventListener('submit', e => {
      e.preventDefault();
      if (email) return enter();
      const to = f.email.value.trim();
      if (!/^\S+@\S+\.\S+$/.test(to)) { say('Escribe un correo válido.', 'er'); return }
      send(to);
    });
    f.code.addEventListener('input', () => { f.code.className = /^[\d\s-]{1,12}$/.test(f.code.value) ? 'n' : '' });
    f.code.addEventListener('paste', () => setTimeout(() => { if (readCode(f.code.value.trim())) enter() }, 0));
    f.querySelector('[data-re]').addEventListener('click', () => send(email));
    f.querySelector('[data-back]').addEventListener('click', () => { f.email.value = email; move(() => step('')); say(''); face('happy'); f.email.focus({ preventScroll: true }) });
    try { if (sessionStorage.getItem('bk-gone')) { sessionStorage.removeItem('bk-gone'); say('Tu cuenta y todos tus datos se han borrado.', 'ok') } } catch (e) {}
    try { const p = JSON.parse(localStorage.getItem(KEY)); if (p && Date.now() - p.t < 36e5) step(p.email) } catch (e) {}
    loginEl.querySelector('.sin')?.addEventListener('click', () => {
      try { localStorage.setItem('ap-sin', '1') } catch (e) {}
      hideLogin(); loginWaiters.splice(0).forEach(ok => ok(null));
    });
    // «Entrar con Google» solo se ve cuando está activado en Supabase (google: true en config.js)
    if (!CFG.google) for (const x of loginEl.querySelectorAll('.or,[data-g]')) x.style.display = 'none';
    loginEl.querySelector('[data-g]').addEventListener('click', async () => {
      const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname } });
      if (error) say('No se pudo entrar con Google: ' + error.message, 'er');
    });
  }
  /* ---------- edad (solo en la app de Android) ----------
   * Se pregunta de forma neutra y solo se guarda si puede pasar o no: ni el mes ni el año. */
  let edadP = null;
  function edadOk() {
    const K = 'ap-edad'; let v = null; try { v = localStorage.getItem(K) } catch (e) {}
    if (v === 'si') return Promise.resolve();
    if (v && Date.now() - +v.split(':')[1] > 31 * 864e5) v = null; // quien no llegaba puede volver a contestar al mes siguiente
    return edadP ||= new Promise(ok => {
      const d = document.createElement('div'); d.id = 'bk-edad'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-labelledby', 'bk-edad-h');
      const hoy = new Date(), Y = hoy.getFullYear(), M = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
      d.innerHTML = `<style>
        #bk-edad{position:fixed;inset:0;z-index:99999;display:grid;place-items:center;padding:20px;overflow:auto;background:radial-gradient(90% 55% at 50% 0,#8b7cf6,transparent 70%),linear-gradient(180deg,#5b4bea,#3730a3);font:16px/1.45 Lexend,system-ui,Roboto,sans-serif;color:#1d1b26}
        #bk-edad *{box-sizing:border-box}#bk-edad .c{width:min(420px,100%);padding:26px 22px 22px;border-radius:28px;background:#fff;text-align:center;box-shadow:0 24px 60px rgba(15,10,60,.35)}
        #bk-edad .t{width:112px;height:112px;margin:0 auto 6px}#bk-edad .t svg{width:100%;height:100%}#bk-edad h1{margin:0 0 6px;font-size:23px;line-height:1.2}#bk-edad p{margin:0 0 16px;color:#5c5870;max-width:none}
        #bk-edad .f{display:grid;grid-template-columns:1.3fr 1fr;gap:10px;text-align:left}#bk-edad label{font-size:14px;font-weight:600}#bk-edad select{display:block;width:100%;height:54px;margin-top:6px;padding:0 12px;border:1.5px solid #dcd7f3;border-radius:16px;background:#f6f4ff;color:inherit;font:inherit;font-size:17px}
        #bk-edad button{width:100%;min-height:54px;margin-top:16px;border:0;border-radius:16px;background:#4f46e5;color:#fff;font:inherit;font-size:17px;font-weight:700}#bk-edad button:disabled{opacity:.45}
        #bk-edad :is(select,button):focus-visible{outline:3px solid #facc15;outline-offset:2px}#bk-edad small{display:block;margin-top:14px;font-size:13px;color:#5c5870}
        .dark #bk-edad{background:radial-gradient(90% 55% at 50% 0,#463c9c,transparent 70%),linear-gradient(180deg,#2a2566,#17153a);color:#f1effa}.dark #bk-edad .c{background:#1c1b2b}.dark #bk-edad :is(p,small){color:#b4b0c8}.dark #bk-edad select{background:#25243a;border-color:#3a3856}.dark #bk-edad button{background:#6d63f0}
      </style><div class="c"></div>`;
      const c = d.querySelector('.c'), cara = m => { try { return window.tintaDe(m, 'j') } catch (e) { return '' } };
      const no = () => { c.innerHTML = `<div class="t" aria-hidden="true">${cara('wink')}</div><h1 id="bk-edad-h" tabindex="-1">Todavía no puedes usarla</h1><p>Apuntia es para estudiantes un poco más mayores. ¡Te esperamos dentro de un tiempo!</p>`; c.querySelector('h1').focus() };
      if (v) no();
      else {
        c.innerHTML = `<div class="t" aria-hidden="true">${cara('happy')}</div><h1 id="bk-edad-h">¿Cuándo naciste?</h1><p>Lo necesitamos para saber si puedes usar la app.</p>
          <form><div class="f"><label>Mes<select name="m" required><option value="">Elige</option>${M.map((x, i) => `<option value="${i}">${x}</option>`).join('')}</select></label><label>Año<select name="y" required><option value="">Elige</option>${Array.from({ length: 90 }, (_, i) => `<option>${Y - i}</option>`).join('')}</select></label></div>
          <button disabled>Continuar</button></form><small>No guardamos tu fecha: solo si puedes entrar o no.</small>`;
        const f = c.querySelector('form'), b = f.querySelector('button');
        f.addEventListener('change', () => { b.disabled = !(f.m.value && f.y.value) });
        f.addEventListener('submit', e => {
          e.preventDefault(); if (!f.m.value || !f.y.value) return;
          // sin el día no se sabe si ya los ha cumplido este mes: se cuenta desde el mes siguiente
          const si = (Y - +f.y.value) * 12 + hoy.getMonth() - +f.m.value > 14 * 12;
          try { localStorage.setItem(K, si ? 'si' : 'no:' + Date.now()) } catch (e) {}
          if (!si) return no();
          d.remove(); ok();
        });
      }
      document.body.appendChild(d);
    });
  }
  function hideLogin() {
    const x = loginEl; loginEl = null; if (!x) return;
    if (matchMedia('(prefers-reduced-motion:reduce)').matches) return x.remove();
    x.style.pointerEvents = 'none'; x.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 320, easing: 'ease', fill: 'forwards' }).onfinish = () => x.remove();
    setTimeout(() => x.remove(), 600);
  }

  /* El menú de la cuenta se abre por encima de todo: la cabecera recorta lo que sobresale. */
  function menuCuenta(w, btn, pop) {
    const alto = typeof pop.showPopover === 'function'; if (alto) pop.popover = 'manual';
    const ver = v => {
      if (v === !pop.hidden) return;
      pop.hidden = !v; btn.setAttribute('aria-expanded', String(v));
      if (!alto) return;
      if (v) { const r = btn.getBoundingClientRect(); pop.style.cssText = `position:fixed;inset:${Math.round(r.bottom + 8)}px ${Math.max(10, Math.round(document.documentElement.clientWidth - r.right))}px auto auto;margin:0;height:auto`; pop.showPopover() }
      else try { pop.hidePopover() } catch (e) {}
    };
    btn.addEventListener('click', e => { e.stopPropagation(); ver(pop.hidden) });
    document.addEventListener('click', e => { if (!w.contains(e.target)) ver(false) });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !pop.hidden) { e.preventDefault(); e.stopImmediatePropagation(); ver(false); btn.focus() } }, true);
    addEventListener('scroll', () => ver(false), { passive: true }); addEventListener('resize', () => ver(false));
    return ver;
  }
  window.apMenuCuenta = menuCuenta;
  // Con el botón de la cuenta, en móviles estrechos el nombre de la app no cabe al lado: se queda solo el logo.
  function cabeceraCuenta() {
    const e = document.createElement('style'), H = '.hrow.hrow.hrow:has(#bk-acct)', no = '{position:absolute!important;opacity:0!important;pointer-events:none}';
    e.textContent = `@media(max-width:410px){html:not(.pro) body.inner ${H} .brand .bn${no}}@media(max-width:376px){html.pro ${H} .brand .bn{font-size:28px!important}html:not(.pro) ${H} .hello{display:block!important;padding:5px 11px!important}html:not(.pro) ${H} .hello svg{display:none}${H} .hello{font-size:12px!important;text-overflow:ellipsis}}@media(max-width:350px){html.pro ${H} .brand .bn{font-size:22px!important}html.pro body.inner ${H} .brand .bn${no}}`;
    document.head.append(e);
  }
  window.apCabeceraCuenta = cabeceraCuenta;
  /* ---------- botón de cuenta (correo + cerrar sesión) ---------- */
  function accountButton() {
    if (document.getElementById('bk-acct') || !session) return;
    const host = document.querySelector('.hrow') || document.body;
    const w = document.createElement('div');
    w.id = 'bk-acct';
    w.innerHTML = `<style>
      .hacts:has(#bk-acct){z-index:50}
      @media(min-width:561px){.hrow.hrow:has(#bk-acct)>div:not(.hacts){padding-right:250px}}
      @media(max-width:560px){.hrow.hrow:has(#bk-acct) .hello{max-width:calc(100% - 184px)}}
      #bk-acct{position:relative;flex:none}
      #bk-acct>button{box-sizing:border-box;flex:none;width:38px;height:38px;min-width:0;min-height:0;padding:0;display:grid;place-items:center;border-radius:50%;border:1.5px solid var(--line,#dcd5f2);background:var(--card,#fff);color:var(--ink,#16141f);font:600 15px system-ui,sans-serif;cursor:pointer}
      #bk-acct .pop{position:absolute;right:0;top:46px;min-width:230px;background:var(--card,#fff);color:var(--ink,#16141f);border:1px solid var(--line,#dcd5f2);border-radius:14px;padding:12px;box-shadow:0 12px 30px rgba(30,20,60,.18);font:14px/1.4 system-ui,sans-serif}
      #bk-acct .pop[hidden]{display:none}
      #bk-acct .pop p{margin:0 0 10px;color:var(--mut,#5f5a70);word-break:break-all}
      #bk-acct .pop a,#bk-acct .pop button{display:block;width:100%;box-sizing:border-box;min-height:42px;text-align:left;padding:9px 10px;border-radius:10px;border:0;background:transparent;color:inherit;font:inherit;text-decoration:none;cursor:pointer}
      #bk-acct .pop a:hover,#bk-acct .pop button:hover{background:var(--pan,#ece7ff)}
      #bk-acct .pop .out{font-weight:600}
      #bk-acct .pop .del{color:#c0264f;margin-top:6px;border-top:1px solid var(--line,#dcd5f2);border-radius:0 0 10px 10px}
      .dark #bk-acct .pop .del{color:#ff8aa5}
    </style>
    <button type="button" aria-haspopup="true" aria-expanded="false" aria-label="Tu cuenta"></button>
    <div class="pop" hidden role="menu">
      <p></p>
      <button type="button" class="mp" role="menuitem">Mi plan</button>
      <a href="privacidad.html" target="_blank" rel="noopener" role="menuitem">Privacidad</a>
      <button type="button" class="out" role="menuitem">Cerrar sesión</button>
      <button type="button" class="del" role="menuitem">Borrar mi cuenta</button>
    </div>`;
    const email = session.user.email || '';
    const btn = w.querySelector('button'), pop = w.querySelector('.pop');
    btn.textContent = (email[0] || '?').toUpperCase();
    pop.querySelector('p').textContent = email;
    const ver = menuCuenta(w, btn, pop);
    pop.querySelector('.mp').addEventListener('click', () => { ver(false); planDialog(btn) });
    pop.querySelector('.out').addEventListener('click', () => { if (confirm('¿Cerrar sesión en este aparato?')) signOut() });
    pop.querySelector('.del').addEventListener('click', () => { ver(false); deleteDialog(btn) });
    cabeceraCuenta();
    // Se pone con los demás botones de arriba a la derecha (sin taparlos).
    const ha = document.querySelector('.hacts');
    if (ha) ha.appendChild(w); else host.appendChild(w);
  }

  /* ---------- «Borrar mi cuenta»: archivos, datos y cuenta, para siempre ---------- */
  function deleteDialog(back) {
    if (document.getElementById('bk-del')) return;
    const d = document.createElement('dialog'); d.id = 'bk-del'; d.setAttribute('aria-labelledby', 'bk-del-h');
    d.innerHTML = `<style>
      #bk-del{box-sizing:border-box;width:min(420px,calc(100vw - 28px));max-height:calc(100dvh - 28px);overflow:auto;margin:auto;padding:22px;border:0;border-radius:22px;background:var(--card,#fff);color:var(--ink,#16141f);font:15px/1.5 system-ui,sans-serif;box-shadow:0 24px 60px rgba(20,10,50,.35)}
      #bk-del::backdrop{background:rgba(20,12,45,.5)}
      #bk-del h2{margin:0 0 8px;font-size:21px}#bk-del p{margin:0 0 12px;max-width:none}
      #bk-del .who{overflow-wrap:anywhere}#bk-del label{display:block;margin:0 0 6px}
      #bk-del input{box-sizing:border-box;width:100%;padding:12px 14px;border-radius:12px;border:1.5px solid var(--mut,#5f5a70);background:transparent;color:inherit;font:16px system-ui,sans-serif}
      #bk-del .msg{min-height:1.5em;margin:10px 0}
      #bk-del .two{display:flex;gap:10px}#bk-del .two button{flex:1;min-height:46px;padding:10px;border-radius:12px;border:1.5px solid var(--line,#dcd5f2);background:transparent;color:inherit;font:600 15px system-ui,sans-serif;cursor:pointer}
      #bk-del .two .yes{background:#c0264f;border-color:#c0264f;color:#fff}#bk-del button:disabled,#bk-del input:disabled{opacity:.45;cursor:default}
    </style>
    <form novalidate>
      <h2 id="bk-del-h">Borrar mi cuenta</h2>
      <p class="who">Vas a borrar la cuenta <b></b> y todo lo que tiene: asignaturas, apuntes, fotos, PDF, tarjetas, calendario, chats y tu progreso, en todos tus aparatos.</p>
      <p><b>No se puede deshacer.</b> Si quieres guardar algún apunte, descárgalo antes.</p>
      <label for="bk-del-i">Para confirmar, escribe <b>BORRAR</b>:</label>
      <input id="bk-del-i" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false">
      <p class="msg" role="status"></p>
      <div class="two"><button type="button" class="no">Cancelar</button><button type="submit" class="yes" disabled>Borrar todo</button></div>
    </form>`;
    document.body.append(d);
    const q = x => d.querySelector(x), inp = q('input'), yes = q('.yes'), no = q('.no'), msg = q('.msg');
    let busy = false;
    q('.who b').textContent = session.user.email || '';
    const okWord = () => inp.value.trim().toUpperCase() === 'BORRAR';
    inp.addEventListener('input', () => { yes.disabled = !okWord() });
    no.onclick = () => d.close();
    d.addEventListener('cancel', e => { if (busy) e.preventDefault() });
    d.addEventListener('close', () => { d.remove(); back?.focus() });
    q('form').addEventListener('submit', async e => {
      e.preventDefault(); if (busy || !okWord()) return;
      busy = yes.disabled = no.disabled = inp.disabled = true; msg.textContent = 'Borrando… No cierres la app.';
      let touched = false;
      try {
        const run = async p => { const { error } = await p; if (error) throw error };
        // 1) Se pregunta antes si el servidor puede hacerlo: así nunca se borra a medias.
        await run(sb.rpc('delete_my_account', { confirmar: false }));
        // 2) Los archivos hay que quitarlos con la API (con SQL se quedarían guardados).
        const uid = session.user.id, box = sb.storage.from('files');
        for (;;) {
          const { data, error } = await box.list(uid, { limit: 500 }); if (error) throw error;
          if (!data.length) break;
          touched = true;
          const { data: gone, error: e2 } = await box.remove(data.map(f => uid + '/' + f.name)); if (e2) throw e2;
          if (!gone?.length) throw new Error('files');
        }
        // 3) La cuenta; con ella se van todos sus datos.
        touched = true;
        await run(sb.rpc('delete_my_account', { confirmar: true }));
      } catch (er) {
        console.error(er);
        busy = no.disabled = inp.disabled = false; yes.disabled = !okWord();
        msg.textContent = er.code === 'PGRST202' ? 'Esta opción todavía no está activada. No se ha borrado nada.'
          : touched ? 'No se ha podido terminar y puede que falte algo por borrar. Comprueba tu conexión y pulsa otra vez.'
          : 'No se ha podido borrar. Comprueba tu conexión y prueba otra vez. No se ha borrado nada.';
        return;
      }
      // 4) Lo que quede en este aparato (menos lo que se guardó aquí sin cuenta).
      try {
        Object.keys(localStorage).filter(k => k.startsWith('pe-') && k !== 'pe-data' && k !== 'pe-dx' && k !== 'pe-dj').forEach(k => localStorage.removeItem(k));
        Object.keys(localStorage).filter(k => k.startsWith('ap-cola-')).forEach(k => localStorage.removeItem(k));
        sessionStorage.setItem('bk-gone', '1');
      } catch (e) {}
      await sb.auth.signOut({ scope: 'local' }).catch(() => {});
      location.reload();
    });
    d.showModal();
  }

  /* ---------- «Mi plan»: qué te queda hoy de cada cosa ---------- */
  async function planDialog(back) {
    if (document.getElementById('bk-plan')) return;
    const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e };
    const d = el('dialog'); d.id = 'bk-plan'; d.setAttribute('aria-labelledby', 'bk-plan-h');
    const css = el('style', '', `
      #bk-plan{box-sizing:border-box;width:min(440px,calc(100vw - 28px));max-height:min(86dvh,720px);overflow:auto;margin:auto;padding:20px;border:0;border-radius:22px;background:var(--card,#fff);color:var(--ink,#16141f);font:15px/1.45 system-ui,sans-serif;box-shadow:0 24px 60px rgba(20,10,50,.35)}
      #bk-plan::backdrop{background:rgba(20,12,45,.5)}
      #bk-plan .hd{display:flex;align-items:center;gap:10px;margin-bottom:4px}
      #bk-plan h2{margin:0;font-size:21px;flex:1}
      #bk-plan .tag{padding:4px 11px;border-radius:99px;font-weight:700;font-size:13px;background:var(--pan,#ece7ff);color:var(--ink,#16141f)}
      #bk-plan .x{width:44px;height:44px;margin:-8px -10px -8px 0;border:0;background:transparent;color:inherit;font-size:20px;cursor:pointer;border-radius:50%}
      #bk-plan p{margin:0 0 14px;color:var(--mut,#5f5a70)}
      #bk-plan ul{list-style:none;margin:0 0 14px;padding:0;display:grid;gap:12px}
      #bk-plan li>div:first-child{display:flex;justify-content:space-between;gap:12px;margin-bottom:5px}
      #bk-plan li span{flex:1;min-width:0}
      #bk-plan li b{flex:none;white-space:nowrap;font-variant-numeric:tabular-nums}
      #bk-plan li small{display:block;margin-top:5px;font-size:13px;color:var(--mut,#5f5a70)}
      #bk-plan .bar{height:8px;border-radius:99px;background:var(--pan,#ece7ff);overflow:hidden}
      #bk-plan .bar i{display:block;height:100%;border-radius:99px;background:#7c5cf0}
      #bk-plan li.no{color:var(--mut,#5f5a70)}
      #bk-plan .warn{padding:10px 12px;border-radius:12px;background:var(--pan,#ece7ff);color:inherit}
      #bk-plan .free{margin:0;font-size:14px}`);
    const h = el('div', 'hd'), t = el('h2', '', 'Mi plan'), tag = el('span', 'tag'), x = el('button', 'x', '✕'); t.id = 'bk-plan-h'; tag.hidden = true; x.type = 'button'; x.setAttribute('aria-label', 'Cerrar');
    h.append(t, tag, x);
    const body = el('div'); body.append(el('p', '', 'Mirando lo que te queda…'));
    d.append(css, h, body); document.body.append(d);
    x.onclick = () => d.close(); d.addEventListener('click', e => { if (e.target === d) d.close() });
    d.addEventListener('close', () => { d.remove(); back?.focus() }); d.showModal();
    try {
      const r = await fetch(CFG.supabaseUrl + '/functions/v1/ai', { headers: { apikey: CFG.supabaseAnonKey, authorization: 'Bearer ' + (session?.access_token || '') } });
      if (!r.ok) throw 0;
      const j = await r.json(), ul = el('ul');
      tag.textContent = j.plan === 'pro' ? '⭐ Pro' : 'Gratis'; tag.hidden = false;
      for (const u of j.uses) {
        const left = j.stopped ? 0 : Math.max(0, u.max - u.used), li = el('li', left ? '' : 'no'), row = el('div'), bar = el('div', 'bar'), i = el('i');
        row.append(el('span', '', u.name), el('b', '', left ? `quedan ${left} de ${u.max}` : j.stopped === 'month' ? 'hasta el día 1' : 'hasta mañana'));
        i.style.width = 100 * left / u.max + '%'; bar.append(i); bar.setAttribute('aria-hidden', 'true'); li.append(row, bar);
        if (!j.stopped && left && u.good) li.append(el('small', '', u.good.left ? (u.kind === 'ejercicio' ? '⭐ El primero con foto lo resuelve la IA más lista' : `⭐ ${u.good.left} con la IA más lista`) : 'Ahora, con la IA normal. Mañana vuelves a tener la más lista'));
        if (!j.stopped && u.earn) li.append(el('small', '', `🎁 Termina una lección y ganas otra (puedes ganar ${u.earn} más hoy)`));
        ul.append(li);
      }
      body.replaceChildren(el('p', '', 'Lo que te queda hoy con la IA. Se renueva cada noche a las 12.'));
      if (j.stopped) body.append(el('p', 'warn', limitMsg({ plan: j.plan, why: j.stopped })));
      body.append(ul, el('p', 'free', 'Todo lo que no usa IA no tiene límite: apuntes, calendario, agenda, repasar tarjetas, lecciones ya creadas, focus y tu isla.'));
    } catch (e) { body.replaceChildren(el('p', '', 'No he podido mirar tu plan. Comprueba tu conexión y vuelve a probar.')) }
  }

  /* ---------- copia en este aparato: para abrir la app y seguir estudiando sin internet ---------- */
  function copia(modo, fn) {
    return new Promise((ok, ko) => {
      const r = indexedDB.open('apuntia-copia', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('c'); r.onerror = () => ko(r.error);
      r.onsuccess = () => { const d = r.result, t = d.transaction('c', modo), q = fn(t.objectStore('c')); t.oncomplete = () => { d.close(); ok(q?.result) }; t.onerror = t.onabort = () => { d.close(); ko(t.error) } };
    });
  }
  const borraCopia = () => Promise.all([copia('readwrite', o => o.clear()).catch(() => {}), window.caches?.delete('archivos').catch(() => {})]);

  /* ---------- db: imita collection().doc().set/delete y onSnapshot ---------- */
  function makeCollection(uid) {
    const map = new Map();
    const subs = new Set();
    let loaded = false, fresco = false, rec = null; // rec: lo que se toca mientras llega la lista del servidor
    const emit = () => {
      if (!loaded) return;
      const snap = { metadata: { fromCache: false }, docs: [...map].map(([id, v]) => ({ id, data: () => structuredClone(v) })) };
      subs.forEach(s => { try { s.next(snap) } catch (e) { console.error(e) } });
    };
    let emitT = 0;
    const emitSoon = () => { clearTimeout(emitT); emitT = setTimeout(emit, 30) };
    let copiaT = 0;
    const copiaYa = () => { clearTimeout(copiaT); copiaT = 0; if (loaded && session?.user?.id === uid) copia('readwrite', o => o.put([...map], uid)).catch(() => {}) };
    const copiaSoon = () => { if (!copiaT) copiaT = setTimeout(copiaYa, 1500) };
    addEventListener('pagehide', () => { if (copiaT) copiaYa() });

    /* Cola: todo cambio se apunta aquí antes de mandarlo y se quita cuando el servidor lo tiene. */
    const cola = new Map(), KC = 'ap-cola-' + uid; // id → { v (null = borrado), w: quien espera }
    try { const L = JSON.parse(localStorage.getItem(KC) || '[]'); L.forEach(([id, v]) => cola.set(id, { v, w: [] })) } catch (e) {}
    let grande = false;
    const colaLista = copia('readonly', o => o.get('cola-' + uid)).then(L => { (L || []).forEach(([id, v]) => { grande = true; if (!cola.has(id)) cola.set(id, { v, w: [] }) }) }).catch(() => {});
    function apunta() {
      const L = [...cola].map(([id, e]) => [id, e.v]);
      try { L.length ? localStorage.setItem(KC, JSON.stringify(L)) : localStorage.removeItem(KC); if (grande) { grande = false; copia('readwrite', o => o.delete('cola-' + uid)).catch(() => {}) } }
      catch (e) { grande = true; copia('readwrite', o => o.put(L, 'cola-' + uid)).then(() => localStorage.removeItem(KC)).catch(() => {}) }
    }
    const encima = () => { for (const M of [rec, cola]) if (M) for (const [id, e] of M) { const v = M === cola ? e.v : e; v ? map.set(id, v) : map.delete(id) } };
    const luego = r => !r.status || r.status >= 500 || [401, 408, 429].includes(r.status); // fallo de conexión: se reintenta
    let subiendo = null, colaT = 0, parado = false;
    const hecho = (L, err) => { for (const [id, e] of L) { if (cola.get(id) === e) { cola.delete(id); if (!err) rec?.set(id, e.v) } /* subido mientras llegaba la lista: la lista puede traerlo aún como estaba */ e.w.forEach(([ok, ko]) => err ? ko(err) : ok()); e.w = [] } apunta() };
    function sube() {
      clearTimeout(colaT);
      return subiendo ||= (async () => {
        await colaLista;
        let solo = false;
        while (cola.size) {
          const T = [...cola], U = T.filter(x => x[1].v).slice(0, solo ? 1 : 50), L = U.length ? U : T.slice(0, 1);
          // Sin la sesión renovada se mandaría sin permiso, y un borrado parecería hecho sin estarlo.
          let r; try { if ((await sb.auth.getSession()).data.session?.user?.id !== uid) throw new Error('sin sesión renovada'); r = U.length ? await sb.from('docs').upsert(U.map(([id, e]) => ({ user_id: uid, id, data: e.v, updated_at: new Date().toISOString() }))) : await sb.from('docs').delete().eq('user_id', uid).eq('id', L[0][0]) } catch (e) { r = { error: e, status: 0 } }
          if (!r.error) { hecho(L); if (!U.length || !solo) solo = false; continue }
          if (luego(r)) { // sin conexión: se queda guardado aquí y se sube solo cuando vuelva
            cola.forEach(e => { e.w.forEach(([ok]) => ok()); e.w = [] });
            if (!parado) { parado = true; try { window.apRed?.('sin') } catch (e) {} }
            colaT = setTimeout(sube, 8000); return;
          }
          if (U.length > 1) { solo = true; continue } // uno de ellos no cabe: se mandan de uno en uno
          hecho(L, quota(r.error));
        }
        if (parado) { parado = false; try { window.apRed?.('ya') } catch (e) {} }
      })().finally(() => { subiendo = null; if (cola.size && !parado) sube() });
    }
    addEventListener('online', () => sube());

    async function loadAll() {
      await colaLista;
      rec = new Map(); const rows = [];
      if (!(await sb.auth.getSession()).data.session) throw new Error('sin sesión renovada'); // sin ella el servidor respondería «no hay nada»
      for (let from = 0; ; from += 1000) {
        const { data, error } = await sb.from('docs').select('id,data').eq('user_id', uid).range(from, from + 999);
        if (error) throw error;
        rows.push(...data);
        if (data.length < 1000) break;
      }
      map.clear(); rows.forEach(r => map.set(r.id, r.data)); encima(); rec = null;
      loaded = fresco = true; emit(); copiaSoon(); if (cola.size) sube();
    }

    let channel = null, first = true;
    function listen() {
      const llega = p => { if (cola.has(p.new.id)) return; map.set(p.new.id, p.new.data); rec?.set(p.new.id, p.new.data); emitSoon(); copiaSoon() };
      channel = sb.channel('docs-' + uid)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'docs', filter: 'user_id=eq.' + uid }, llega)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'docs', filter: 'user_id=eq.' + uid }, llega)
        // Los borrados no admiten filtro en Supabase: se filtran aquí.
        .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'docs' }, p => { if (p.old?.user_id === uid && !cola.has(p.old.id) && map.delete(p.old.id)) { rec?.set(p.old.id, null); emitSoon(); copiaSoon() } })
        .subscribe(status => {
          if (status === 'SUBSCRIBED') { if (!first) loadAll().catch(() => {}); first = false } // al volver la conexión, recargar
        });
    }

    const quota = e => { const x = new Error(e?.message || 'error'); x.code = /quota|limit|too large|payload/i.test(e?.message || '') ? 'quota_exceeded' : (e?.code || 'error'); return x };
    const cambia = (id, v) => {
      v ? map.set(id, v) : map.delete(id); rec?.set(id, v);
      return new Promise((ok, ko) => { cola.set(id, { v, w: [...(cola.get(id)?.w || []), [ok, ko]] }); apunta(); copiaSoon(); if (parado) { cola.get(id).w = []; ok() } else sube() });
    };

    return {
      cola, sube, olvida() { cola.clear(); apunta() },
      doc(id) { return { set: async obj => cambia(id, structuredClone(obj)), delete: async () => cambia(id, null) } },
      onSnapshot(next, err) {
        const s = { next, err }; subs.add(s);
        if (loaded) emit();
        else if (!channel) {
          listen();
          // Sin conexión: se abre con la copia de este aparato y se sigue intentando hasta que vuelva.
          let T = 0;
          const tryLoad = () => { clearTimeout(T); loadAll().catch(e => { rec = null; console.warn('Sin conexión con los datos, reintento…', e); clearTimeout(T); T = setTimeout(tryLoad, 5000) }) };
          tryLoad();
          Promise.all([copia('readonly', o => o.get(uid)).catch(() => null), colaLista]).then(([L]) => {
            if (L?.length) setTimeout(() => { if (loaded) return; map.clear(); L.forEach(([k, v]) => map.set(k, v)); encima(); loaded = true; emit() }, navigator.onLine === false ? 0 : 1200);
          });
          addEventListener('online', () => { if (!fresco) tryLoad() });
        }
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

  /* ---------- assets sin cuenta: archivos guardados en este navegador (IndexedDB) ---------- */
  // Mientras la app no esté conectada a Supabase, los archivos se guardan solo en este aparato.
  // El Service Worker los lee de aquí cuando la app pide _blob/local-...
  function idb() {
    return new Promise((ok, ko) => {
      const r = indexedDB.open('apuntia-files', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('f');
      r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error);
    });
  }
  async function idbDo(mode, fn) {
    const d = await idb();
    return new Promise((ok, ko) => {
      const tx = d.transaction('f', mode), req = fn(tx.objectStore('f'));
      tx.oncomplete = () => { d.close(); ok(req?.result) };
      tx.onerror = tx.onabort = () => { d.close(); ko(tx.error) };
    });
  }
  // Cuando lo de «sin cuenta» no cabe en localStorage, la app lo pasa a esta base de datos.
  function datosGrandes() {
    return new Promise((ok, ko) => {
      const r = indexedDB.open('apuntia-datos', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('d'); r.onerror = () => ko(r.error);
      r.onsuccess = () => { const d = r.result, q = d.transaction('d').objectStore('d').get('data'); q.onsuccess = () => { d.close(); const M = new Map(q.result || []); try { JSON.parse(localStorage.getItem('pe-dj') || '[]').forEach(([k, v]) => v ? M.set(k, v) : M.delete(k)) } catch (e) {} ok([...M]) }; q.onerror = () => { d.close(); ko(q.error) } };
    });
  }
  const localAssets = {
    local: true,
    async upload(file) {
      const ext = (file.name || '').match(/\.[a-z0-9]{1,6}$/i)?.[0]?.toLowerCase() || '';
      const id = 'local-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8) + ext;
      const type = file.type || 'application/octet-stream';
      try { navigator.storage?.persist?.() } catch (e) {}
      try { await idbDo('readwrite', st => st.put({ blob: new Blob([file], { type }), type }, id)) }
      catch (e) { throw Object.assign(new Error(String(e?.message || e)), { code: /quota/i.test(String(e?.name) + e?.message) ? 'quota_exceeded' : 'upload' }) }
      return { id, sizeBytes: file.size, contentType: type };
    },
    async delete(id) { await idbDo('readwrite', st => st.delete(id)) },
  };

  /* ---------- Service Worker: sirve /_blob/<id> con tu sesión ---------- */
  function tellSW() {
    if (!navigator.serviceWorker?.controller) return;
    navigator.serviceWorker.controller.postMessage({ type: 'bk-auth', url: CFG.supabaseUrl, key: CFG.supabaseAnonKey, token: session?.access_token || null });
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(e => console.warn('SW', e));
    // La app se abre con la copia guardada. Si mientras llega una versión nueva, se avisa con un botón (y si no, entra sola la próxima vez).
    let hadCtrl = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadCtrl) try { window.apNueva?.() } catch (e) {} hadCtrl = true });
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
      return { ok: true, status: 'saved' };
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

  // Mensaje claro cuando se acaba lo del día (o del mes). Los límites los pone el servidor (functions/ai/limits.ts).
  function limitMsg(j) {
    const plan = j.plan === 'pro' ? 'plan Pro' : 'plan gratis';
    if (j.why === 'month') return `Has llegado al máximo de IA de este mes en el ${plan}. El día 1 vuelves a tener. Todo lo que no usa IA sigue funcionando.`;
    if (j.why === 'kind' && j.max && j.name) return `Por hoy ya no te quedan usos de «${j.name}» (${j.max} hoy en el ${plan}). ${j.earn > 0 ? 'Termina una lección de La Travesía y ganas otro ahora mismo, o espera a mañana.' : 'Mañana vuelves a tener.'}`;
    return `Por hoy ya has usado toda la IA del ${plan}. Mañana vuelves a tener. Todo lo que no usa IA sigue funcionando.`;
  }
  async function sample(input, opts = {}) {
    const messages = (typeof input === 'string' ? [{ role: 'user', content: input }] : input)
      .map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content ?? '') }));
    const images = opts.images?.length ? await Promise.all(opts.images.slice(0, 8).map(toB64)) : [];
    let r;
    try {
      r = await fetch(CFG.supabaseUrl + '/functions/v1/ai', {
        method: 'POST', signal: opts.signal,
        headers: { 'content-type': 'application/json', apikey: CFG.supabaseAnonKey, authorization: 'Bearer ' + (session?.access_token || '') },
        body: JSON.stringify({ messages, images, kind: opts.kind, more: opts.more || undefined }),
      });
    } catch (e) { throw fail(opts.signal?.aborted ? 'cancelled' : 'network') }
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      if (r.status === 429) throw Object.assign(fail('rate_limited'), { msg: limitMsg(j), why: j.why });
      throw fail(r.status === 401 ? 'session_expired' : j.code || 'error');
    }
    const rd = r.body.getReader(), dec = new TextDecoder();
    let buf = '', text = '', stop = null, good; // good: ¿ha contestado la IA más lista? (solo si ese uso puede llevarla)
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
          if (ev.error === 'busy') throw Object.assign(fail('busy', text), { msg: 'Ahora mismo hay mucha gente usando la IA. Prueba otra vez en un minuto: este intento no te ha gastado ningún uso.' });
          if (ev.error) throw fail(ev.error === 'image_rejected_or_bad' ? (images.length ? 'image_rejected' : 'error') : ev.error, text);
          if (ev.done) { stop = ev.stop; good = ev.good }
        }
      }
    } catch (e) { if (e.code) throw e; throw fail(opts.signal?.aborted ? 'cancelled' : 'network', text) }
    if (stop === 'refusal') throw fail('refused', text);
    if (!stop) throw fail('network', text);
    return { text, truncated: stop === 'max_tokens', good };
  }
  sample.json = async (prompt, opts = {}) => {
    const r = await sample(String(prompt) + '\n\nResponde SOLO con JSON válido: sin texto antes ni después y sin bloques de código.', opts);
    const t = r.text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    try { return JSON.parse(t) } catch (e) {
      const m = t.match(/[\[{][\s\S]*[\]}]/); if (m) { try { return JSON.parse(m[0]) } catch (e2) {} }
      throw fail('bad_json');
    }
  };
  // Al terminar una lección: gana un uso extra. Devuelve { got, left } o null si no se ha podido.
  sample.earn = async () => {
    try {
      const r = await fetch(CFG.supabaseUrl + '/functions/v1/ai', {
        method: 'POST', body: JSON.stringify({ earn: true }),
        headers: { 'content-type': 'application/json', apikey: CFG.supabaseAnonKey, authorization: 'Bearer ' + (session?.access_token || '') },
      });
      return r.ok ? await r.json() : null;
    } catch (e) { return null }
  };
  // sample.as('chat') = la misma IA, diciendo para qué se usa (cada tipo tiene su límite diario).
  sample.as = (kind, more) => {
    const f = (input, opts = {}) => sample(input, { ...opts, kind, more });
    f.json = (prompt, opts = {}) => sample.json(prompt, { ...opts, kind, more });
    return f;
  };
  sample.limits = async () => ({ images: { maxCount: 8 } });

  /* ---------- avisos con la app cerrada (el servidor está en supabase/avisos.sql y supabase/functions/push) ---------- */
  const pushSirve = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const esIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1);
  const enInicio = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  let pushClave = null;
  const pushMio = () => { try { return localStorage.getItem('ap-push') === session?.user?.id } catch (e) { return false } };
  const pushReg = () => Promise.race([navigator.serviceWorker.ready, new Promise((_, ko) => setTimeout(ko, 6000))]);
  async function pushCorta() { // quita los avisos de este aparato (en el navegador)
    if (!pushSirve) return null;
    try { const u = await (await pushReg()).pushManager.getSubscription(); if (u) { const e = u.endpoint; await u.unsubscribe(); return e } } catch (e) {}
    return null;
  }
  async function signOut() {
    const col = session && db._cols.get(session.user.id);
    if (col?.cola.size) {
      await Promise.race([col.sube(), new Promise(ok => setTimeout(ok, 4000))]);
      if (col.cola.size && !confirm('Hay cambios que todavía no se han guardado en tu cuenta, porque no hay internet. Si cierras la sesión ahora, los perderás. ¿Cerrar de todas formas?')) return;
      col.olvida();
    }
    if (pushMio()) { const e = await pushCorta(); if (e) await Promise.race([sb.rpc('push_off', { p_endpoint: e }), new Promise(ok => setTimeout(ok, 2500))]).catch(() => {}) }
    const r = await sb.auth.signOut().catch(error => ({ error }));
    if (!r.error) return r;
    // Sin internet el servidor no contesta, pero de este aparato se sale igual.
    try { const K = sb.auth.storageKey || 'sb-' + new URL(CFG.supabaseUrl).hostname.split('.')[0] + '-auth-token'; [K, 'pe-chat', 'pe-chatts', 'ap-push'].forEach(k => localStorage.removeItem(k)) } catch (e) {}
    await borraCopia(); location.reload();
  }
  async function pushAlta() {
    const reg = await pushReg(), b = Uint8Array.from(atob(pushClave.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    let u = await reg.pushManager.getSubscription();
    const suya = u?.options?.applicationServerKey;
    if (u && suya && String(new Uint8Array(suya)) !== String(b)) { await u.unsubscribe(); u = null } // era de otra clave
    if (!u) u = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b });
    const { endpoint, keys } = u.toJSON();
    const { error } = await sb.rpc('push_on', { p_endpoint: endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth });
    if (error) throw error;
    localStorage.setItem('ap-push', session.user.id);
  }
  window.apPush = {
    // 'nada' (no se puede o el servidor no está listo), 'inicio' (iPhone sin instalar), 'negado', 'no' o 'si'
    async estado() {
      if (!(await ready) || !session) return 'nada';
      if (!pushClave) { const { data } = await sb.rpc('push_key').then(r => r, () => ({})); pushClave = typeof data === 'string' && data.length > 80 ? data : null }
      if (!pushClave) return 'nada';
      if (!pushSirve) return esIOS && !enInicio() ? 'inicio' : 'nada';
      if (Notification.permission === 'denied') return 'negado';
      if (Notification.permission !== 'granted' || !pushMio()) return 'no';
      try { await pushAlta(); return 'si' } catch (e) { console.warn('avisos', e?.message); return 'no' }
    },
    // Hay que llamarla desde un toque: el navegador pregunta si dejas que la app te avise.
    async pon() {
      const p = await Notification.requestPermission();
      if (p !== 'granted') return p === 'denied' ? 'negado' : 'no';
      await pushAlta(); return 'si';
    },
    async quita() {
      try { localStorage.removeItem('ap-push') } catch (e) {}
      const e = await pushCorta(); if (e) await sb.rpc('push_off', { p_endpoint: e });
      return 'no';
    },
    async guarda(lista) { const { data, error } = await sb.rpc('push_set', { p_jobs: lista }); if (error) throw error; return data },
  };

  /* ---------- de «sin cuenta» a tener cuenta ----------
   * Antes de abrir la app se sube lo que había en este dispositivo. Lo que ya tenga la cuenta manda.
   * Si algo falla se queda aquí guardado y se vuelve a intentar la próxima vez. */
  async function subeLocal() {
    let L; try { if (!localStorage.getItem('ap-sube')) return; L = localStorage.getItem('pe-dx') === '1' ? await datosGrandes() : JSON.parse(localStorage.getItem('pe-data') || '[]') } catch (e) { return }
    const uid = session.user.id, fin = () => { for (const k of ['ap-sube', 'pe-data', 'pe-dx', 'pe-dj']) localStorage.removeItem(k); try { indexedDB.deleteDatabase('apuntia-files'); indexedDB.deleteDatabase('apuntia-datos') } catch (e) {} };
    if (!L.length) return fin();
    let mal = false; const w = document.createElement('div'); w.setAttribute('role', 'status');
    w.style.cssText = 'position:fixed;inset:0;z-index:99998;display:grid;place-items:center;align-content:center;gap:10px;padding:24px;text-align:center;background:linear-gradient(180deg,#5b4bea,#3730a3);color:#fff;font:600 18px/1.4 Lexend,system-ui,sans-serif';
    let cara = ''; try { cara = window.tintaDe('focus', 'j') } catch (e) {}
    w.innerHTML = `<div style="width:120px" aria-hidden="true">${cara}</div><div>Guardando lo tuyo en tu cuenta…</div>`; document.body.append(w);
    try {
      const ya = new Set();
      for (let i = 0; ; i += 1000) { const { data, error } = await sb.from('docs').select('id').eq('user_id', uid).range(i, i + 999); if (error) throw error; data.forEach(r => ya.add(r.id)); if (data.length < 1000) break }
      const falta = [], listo = [];
      for (const [id, v] of L) {
        if (ya.has(id)) continue;
        const x = structuredClone(v);
        try {
          for (const o of [x, ...(Array.isArray(x?.slides) ? x.slides : [])]) if (/^local-/.test(o?.aid || '')) {
            const f = await idbDo('readonly', st => st.get(o.aid)); if (!f?.blob) continue;
            o.aid = (await assets.upload(new File([f.blob], o.aid, { type: f.type || f.blob.type }))).id;
          }
          listo.push([id, v, x]);
        } catch (e) { falta.push([id, v]) }
      }
      for (let i = 0; i < listo.length; i += 100) {
        const T = listo.slice(i, i + 100), { error } = await sb.from('docs').upsert(T.map(([id, , data]) => ({ user_id: uid, id, data, updated_at: new Date().toISOString() })));
        if (error) falta.push(...T.map(([id, v]) => [id, v]));
      }
      if (falta.length) { mal = true; if (localStorage.getItem('pe-dx') !== '1') localStorage.setItem('pe-data', JSON.stringify(falta)) } else fin();
    } catch (e) { mal = true; console.warn('No se pudo subir lo de este dispositivo; se reintenta al volver a abrir.', e) }
    if (mal) { // que nadie piense que lo ha perdido
      const otra = await new Promise(ok => {
        w.lastElementChild.innerHTML = '<b style="display:block;font-size:22px;margin-bottom:6px">No he podido subirlo todo</b><span style="font-weight:500">Tranquilidad: no se ha perdido nada, sigue en este dispositivo. Mira que tengas internet.</span><div style="display:grid;gap:10px;margin-top:22px;min-width:min(300px,82vw)"><button type="button" style="min-height:52px;border:0;border-radius:16px;background:#fff;color:#3730a3;font:700 17px Lexend,system-ui,sans-serif">Volver a intentarlo</button><button type="button" style="min-height:48px;border:0;background:none;color:#fff;font:600 16px Lexend,system-ui,sans-serif">Seguir y probar luego</button></div>';
        const B = w.querySelectorAll('button'); B[0].onclick = () => ok(true); B[1].onclick = () => ok(false); B[0].focus();
      });
      w.remove(); return otra ? subeLocal() : undefined;
    }
    w.remove();
  }

  /* ---------- window.claude ---------- */
  window.claude = {
    async use(name) {
      switch (name) {
        case 'db': { const s = await needSession(); if (!s) return null; await subeLocal(); accountButton(); return db } // sin esperar al Service Worker: solo hace falta para los archivos
        case 'user': { const s = await needSession(); return s ? { id: async () => s.user.id, email: async () => s.user.email, signOut } : null }
        case 'assets': { if (!configured || (await ready, !session && sinCuenta())) { await swReady(); return localAssets } if (!(await needSession())) return null; await swReady(); return assets }
        case 'downloads': return downloads;
        case 'dictation': return dictation;
        case 'sample': return CFG.ia && !tienda && (await needSession()) ? sample : null; // en la app de Android, de momento, sin IA
        default: return null;
      }
    },
  };
  // «Algo ha fallado»: se manda sin la sesión, para no saber de quién es (supabase/fallos.sql).
  if (configured) window.apFallo = async d => {
    const r = await fetch(CFG.supabaseUrl + '/rest/v1/rpc/fallo_nuevo', { method: 'POST', credentials: 'omit', headers: { apikey: CFG.supabaseAnonKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ p: { t: d.t, x: d.x, ap: d.ap, pa: d.pa, es: d.es, si: d.si, er: d.er } }) });
    if (!r.ok) throw new Error('fallo ' + r.status);
  };
  window.balukiSignOut = () => sb && signOut();
  // Pasar de «sin cuenta» a tener cuenta: se vuelve a la pantalla de entrar y, al entrar, se sube lo de este móvil (bloque «Play Store» de index.html).
  window.apSinCuenta = sinCuenta;
  window.apCrearCuenta = () => { try { localStorage.removeItem('ap-sin'); localStorage.setItem('ap-sube', '1') } catch (e) {} location.reload() };
})();
