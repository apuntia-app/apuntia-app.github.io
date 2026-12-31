// Apuntia Studio · servidor de los avisos (Supabase Edge Function "push").
// La base de datos la llama sola cuando hay avisos que enviar (supabase/avisos.sql).
// No necesita secretos: crea sus claves la primera vez. En sus ajustes, "Verify JWT" tiene que estar APAGADO:
// quien la llama se identifica con un secreto propio que solo conoce la base de datos.
const te = new TextEncoder();
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const un64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length } return o };
const EC = { name: "ECDH", namedCurve: "P-256" }, DS = { name: "ECDSA", namedCurve: "P-256" };

async function hkdf(salt: Uint8Array, key: Uint8Array, info: Uint8Array, n: number) {
  const k = await crypto.subtle.importKey("raw", key, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, n * 8));
}

// Cifra el aviso para ese aparato (RFC 8291): ni Google ni Apple pueden leerlo por el camino.
export async function cifra(texto: string, p256dh: string, auth: string, fijo?: { salt: Uint8Array; par: CryptoKeyPair }) {
  const ua = un64(p256dh), salt = fijo?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const par = fijo?.par ?? await crypto.subtle.generateKey(EC, true, ["deriveBits"]) as CryptoKeyPair;
  const as = new Uint8Array(await crypto.subtle.exportKey("raw", par.publicKey));
  const suya = await crypto.subtle.importKey("raw", ua, EC, false, []);
  const comun = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: suya }, par.privateKey, 256));
  const ikm = await hkdf(un64(auth), comun, cat(te.encode("WebPush: info\0"), ua, as), 32);
  const cek = await hkdf(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);
  const k = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const dentro = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, k, cat(te.encode(texto), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0, as.length]), as, dentro); // tamaño de registro: 4096
}

// Firma que demuestra que el aviso viene de Apuntia (VAPID, RFC 8292).
export async function firma(endpoint: string, v: { pub: string; jwk: JsonWebKey }, ahora = Date.now()) {
  const k = await crypto.subtle.importKey("jwk", { ...v.jwk, key_ops: ["sign"], ext: true }, DS, false, ["sign"]);
  const j = (o: unknown) => b64(te.encode(JSON.stringify(o)));
  const t = j({ typ: "JWT", alg: "ES256" }) + "." + j({ aud: new URL(endpoint).origin, exp: Math.floor(ahora / 1000) + 12 * 3600, sub: "https://apuntia-app.github.io" });
  return `vapid t=${t}.${b64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k, te.encode(t)))}, k=${v.pub}`;
}

export async function claves() {
  const p = await crypto.subtle.generateKey(DS, true, ["sign", "verify"]) as CryptoKeyPair;
  const { kty, crv, x, y, d } = await crypto.subtle.exportKey("jwk", p.privateKey);
  return { pub: b64(await crypto.subtle.exportKey("raw", p.publicKey)), jwk: { kty, crv, x, y, d } };
}

type Rpc = (fn: string, args: Record<string, unknown>) => Promise<any>;
export function haz(rpc: Rpc, enviar: typeof fetch = fetch) {
  return async (req: Request) => {
    const p_secreto = req.headers.get("x-apuntia") || "";
    if (req.method !== "POST" || !/^[0-9a-f]{64}$/.test(p_secreto)) return new Response("No", { status: 401 });
    let v: any;
    try { v = await rpc("push_vapid", { p_secreto }) } catch { return new Response("No", { status: 401 }) }
    if (!v) v = await rpc("push_vapid", { p_secreto, p_nuevo: await claves() });
    let ok = 0, mal = 0;
    for (let vuelta = 0; vuelta < 10; vuelta++) {
      const L = await rpc("push_claim", { p_secreto, p_max: 200 });
      const envios = L.flatMap((x: any) => (x.subs || []).map((s: any) => ({ x, s }))), fuera: string[] = [];
      for (let i = 0; i < envios.length; i += 25) {
        await Promise.all(envios.slice(i, i + 25).map(async ({ x, s }: any) => {
          try {
            const r = await enviar(s.endpoint, {
              method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
              headers: { "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "1800", Urgency: "high", Authorization: await firma(s.endpoint, v) },
              body: await cifra(JSON.stringify({ id: x.id, title: x.title, body: x.body, ir: x.ir }), s.p256dh, s.auth),
            });
            if (r.status === 404 || r.status === 410) fuera.push(s.endpoint); // ese aparato ya no existe
            if (r.ok) ok++; else { mal++; console.warn("aviso no enviado", r.status, new URL(s.endpoint).host) }
            await r.body?.cancel();
          } catch (e) { mal++; console.warn("aviso no enviado", (e as Error).name) }
        }));
      }
      if (fuera.length) await rpc("push_gone", { p_secreto, p_endpoints: fuera });
      if (L.length < 200) break;
    }
    return Response.json({ ok, mal });
  };
}

const D = (globalThis as any).Deno;
if (D?.serve) {
  const url = D.env.get("SUPABASE_URL");
  let key = D.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!key) key = JSON.parse(D.env.get("SUPABASE_SECRET_KEYS") || "{}").default || "";
  const rpc: Rpc = async (fn, args) => {
    const r = await fetch(`${url}/rest/v1/rpc/${fn}`, {
      method: "POST", body: JSON.stringify(args),
      headers: { "Content-Type": "application/json", apikey: key, ...(key.startsWith("eyJ") ? { Authorization: `Bearer ${key}` } : {}) },
    });
    if (!r.ok) throw new Error(`${fn} ${r.status}`);
    return r.status === 204 ? null : await r.json();
  };
  D.serve(haz(rpc));
}
