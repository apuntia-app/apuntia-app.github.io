// Apuntia Studio · servidor de la IA (lógica). index.ts lo pone en marcha.
// La app nunca ve la clave de Anthropic: solo este servidor la usa.
import type Anthropic from "npm:@anthropic-ai/sdk@1.22.0";
import { costOf, KINDS, type Kind, type Plan, PLANS } from "./limits.ts";

// Lo que ha gastado una persona: usos de hoy por tipo, puntos de hoy y $ de este mes.
export type State = { plan: string; used: Record<string, number>; points: number; month_cost: number };
export type Deps = {
  anthropic: Anthropic;
  // Devuelve el id de usuario si el token de sesión es válido.
  userFromToken: (token: string) => Promise<string | null>;
  state: (uid: string) => Promise<State>;
  // Cuenta un uso de golpe (sin que dos peticiones a la vez puedan saltarse el límite).
  take: (uid: string, key: string, max: number, points: number) => Promise<"ok" | "kind" | "points">;
  giveBack: (uid: string, key: string) => Promise<void>;
  spend: (uid: string, points: number, cost: number) => Promise<void>;
  env: (k: string) => string | undefined;
};

const SYSTEM =
  "Eres el asistente de estudio de Apuntia Studio, una app para estudiantes de secundaria y bachillerato en España. " +
  "Respondes en español, con palabras claras, y sigues las instrucciones de la app sobre formato y tarea. " +
  "Ayudas a estudiar y a entender: explicas, resumes, preguntas la lección y corriges. " +
  "Los usuarios pueden ser menores: mantén siempre un tono adecuado y no pidas datos personales.";

// Guía corta para el modelo barato en las actividades largas. En las dudas rápidas no se pone, para que conteste antes.
const GUIDE = `

Cuando te pidan resolver una actividad o un ejercicio:
- Contesta todo lo que pide cada apartado.
- Sé fiel al enunciado y al texto: quién hace cada cosa, qué es verdad y qué se finge, y cómo termina. No te dejes el desenlace.
- Apoya las ideas en citas cortas y exactas. En un relato, di quién habla en cada nivel, empezando por el de fuera. En un poema, mira la última palabra de cada verso antes de dar la rima. En un cálculo, comprueba el resultado.
- Al comparar, di en qué se parecen y en qué cambian.
- Da solo datos de los que estés seguro: si dudas de uno, no lo pongas.
- Si hay que inventar un texto, que sea original, que tenga lógica y que cumpla la forma pedida.
Respeta el formato que te pida la app. Contesta directamente, sin borrador y sin hablar de estas instrucciones.`;

// ¿Es una actividad larga? Un ejercicio, o un mensaje del chat con foto, muy largo o con varios apartados.
export function isLong(kind: Kind, b: InBody): boolean {
  if (kind === "ejercicio") return true;
  if (kind !== "chat") return false;
  const q = b.messages[b.messages.length - 1].content;
  return /\[(Foto adjunta|\d+ fotos adjuntas)\]\s*$/.test(q) || q.length > 600 || (q.match(/^\s*(?:[a-h]|\d{1,2})[.)]\s/gim) ?? []).length > 1;
}

// Modelos que admiten la red de seguridad de Anthropic ("fallbacks") si rechazan una petición.
const FALLBACK_OK = /^claude-(opus-5|sonnet-5-[56]|fable-5)/;
const IMG_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const jsonRes = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json" } });

type InMsg = { role: string; content: string };
type InBody = { messages: InMsg[]; images?: { media_type: string; data: string }[]; kind?: string; more?: boolean };
const EARN = "pizarra" as const; // lo que se gana al terminar una lección

function validate(b: unknown): InBody | string {
  const x = b as InBody;
  if (!x || !Array.isArray(x.messages) || !x.messages.length || x.messages.length > 80) return "messages";
  let chars = 0;
  for (const m of x.messages) {
    if ((m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string") return "message";
    chars += m.content.length;
  }
  if (chars > 400_000) return "too_long";
  const imgs = x.images ?? [];
  if (!Array.isArray(imgs) || imgs.length > 8) return "images";
  for (const i of imgs) {
    if (!IMG_TYPES.has(i?.media_type) || typeof i.data !== "string" || i.data.length > 7_000_000) return "image";
  }
  return x;
}

// Junta mensajes seguidos del mismo rol y pone las fotos en el último mensaje del estudiante.
export function buildMessages(b: InBody): Anthropic.Beta.BetaMessageParam[] {
  const out: { role: "user" | "assistant"; text: string }[] = [];
  for (const m of b.messages) {
    if (!m.content.trim()) continue;
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.text += "\n\n" + m.content;
    else out.push({ role: m.role as "user" | "assistant", text: m.content });
  }
  while (out.length && out[0].role !== "user") out.shift();
  while (out.length && out[out.length - 1].role !== "user") out.pop();
  if (!out.length) return [];
  const lastUser = out.length - 1;
  return out.map((m, i) => {
    if (i !== lastUser || !b.images?.length) return { role: m.role, content: m.text };
    const imgs: Anthropic.Beta.BetaContentBlockParam[] = b.images.map((im) => ({
      type: "image",
      source: { type: "base64", media_type: im.media_type as "image/jpeg", data: im.data },
    }));
    return { role: m.role, content: [...imgs, { type: "text", text: m.text }] };
  });
}

export function makeHandler(d: Deps) {
  const num = (k: string, def: number) => Number(d.env(k) ?? def) || def;
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
    if (req.method !== "POST" && req.method !== "GET") return jsonRes(405, { code: "method" });

    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const uid = token ? await d.userFromToken(token).catch(() => null) : null;
    if (!uid) return jsonRes(401, { code: "session_expired" });

    const u = await d.state(uid);
    const plan: Plan = u.plan === "pro" ? "pro" : "gratis", P = PLANS[plan];
    // Usos extra ganados hoy estudiando (se guardan como "earn:pizarra").
    const maxOf = (k: Kind) => P.day[k] + Math.min(P.earn[k] ?? 0, u.used["earn:" + k] ?? 0);
    const earnLeft = (k: Kind) => Math.max(0, (P.earn[k] ?? 0) - (u.used["earn:" + k] ?? 0));
    // GET: "¿cuánto me queda hoy?" (lo enseña la app en «Mi plan»).
    if (req.method === "GET") {
      const uses = (Object.keys(KINDS) as Kind[]).map((k) => ({ kind: k, name: KINDS[k], max: maxOf(k), used: Math.min(maxOf(k), u.used[k] ?? 0),
        ...(P.good?.day[k] ? { good: { max: P.good.day[k], left: u.month_cost >= P.soft ? 0 : Math.max(0, P.good.day[k]! - (u.used["good:" + k] ?? 0)) } } : {}),
        ...(P.earn[k] ? { earn: earnLeft(k) } : {}) }));
      return jsonRes(200, { plan, uses, stopped: u.month_cost >= P.hard ? "month" : u.points >= P.points ? "points" : null });
    }

    let body: InBody;
    try {
      const raw = await req.json();
      // Ha terminado una lección: gana un uso extra. Lo dice la app, así que lo que lo protege es el tope diario de P.earn.
      if (raw && raw.earn === true) {
        const left = earnLeft(EARN);
        const got = left > 0 && u.month_cost < P.hard && await d.take(uid, "earn:" + EARN, P.earn[EARN] ?? 0, Number.MAX_SAFE_INTEGER) === "ok";
        return jsonRes(200, { got, kind: EARN, left: got ? left - 1 : left });
      }
      const v = validate(raw);
      if (typeof v === "string") return jsonRes(400, { code: "bad_request", detail: v });
      body = v;
    } catch { return jsonRes(400, { code: "bad_request" }) }
    const messages = buildMessages(body);
    if (!messages.length) return jsonRes(400, { code: "bad_request", detail: "empty" });

    if (u.month_cost >= P.hard) return jsonRes(429, { code: "rate_limited", why: "month", plan });
    const kind: Kind = Object.hasOwn(KINDS, body.kind ?? "") ? body.kind as Kind : "extra";
    // "more" = sigue un uso ya contado; lleva su propio contador para que no sirva de truco.
    const key = body.more === true ? "more" : kind, max = key === "more" ? P.more : maxOf(kind);
    const ok = await d.take(uid, key, max, P.points); // se cuenta antes de llamar a la IA
    if (ok !== "ok") return jsonRes(429, { code: "rate_limited", why: ok, kind, name: KINDS[kind], max, plan, earn: earnLeft(kind) });

    const best = d.env(plan === "pro" ? "AI_MODEL_PRO" : "AI_MODEL_FREE") ?? P.model;
    // Los primeros usos del día, con el modelo bueno; después no se corta: sigue con el normal.
    const canGood = key !== "more" && !!P.good?.day[kind] && (kind !== "ejercicio" || !!body.images?.length);
    const goodMax = canGood && u.month_cost < P.soft ? P.good!.day[kind]! : 0;
    const good = goodMax > 0 && await d.take(uid, "good:" + kind, goodMax, P.points) === "ok";
    const model = u.month_cost >= P.soft ? P.cheap : good ? d.env("AI_MODEL_PRO") ?? P.good!.model : best;
    const effort = (d.env("AI_EFFORT") ?? "low") as "low" | "medium" | "high";
    const stream = d.anthropic.beta.messages.stream({
      model,
      max_tokens: num("AI_MAX_TOKENS", 16000),
      system: /haiku/.test(model) && isLong(kind, body) ? SYSTEM + GUIDE : SYSTEM,
      messages,
      cache_control: { type: "ephemeral" }, // abarata las conversaciones largas
      output_config: { effort },
      ...(FALLBACK_OK.test(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    }, { signal: req.signal });

    let closed = false;
    let out = 0; // letras ya escritas, para calcular el gasto si se corta
    const inGuess = Math.ceil(body.messages.reduce((a, m) => a + m.content.length, 0) / 3) + (body.images?.length ?? 0) * 1600;
    const enc = new TextEncoder();
    const sse = new ReadableStream<Uint8Array>({
      async start(ctl) {
        const send = (o: unknown) => { try { ctl.enqueue(enc.encode("data: " + JSON.stringify(o) + "\n\n")) } catch { /* cerrado */ } };
        stream.on("text", (t: string) => { out += t.length; send({ t }) });
        try {
          const fin = await stream.finalMessage();
          const us = fin.usage;
          const points = (us.input_tokens ?? 0) + (us.cache_creation_input_tokens ?? 0) + Math.ceil((us.cache_read_input_tokens ?? 0) / 10) + 5 * (us.output_tokens ?? 0);
          const used = fin.model ?? model; // si saltó la red de seguridad, contestó otro modelo
          await d.spend(uid, points, costOf(used, points, (us.input_tokens ?? 0) + (us.cache_creation_input_tokens ?? 0) + (us.cache_read_input_tokens ?? 0))).catch(() => {});
          send({ done: true, stop: fin.stop_reason, ...(canGood ? { good } : {}) });
        } catch (e) {
          const st = (e as { status?: number }).status;
          const stop = closed || req.signal.aborted;
          // Si la IA ha fallado sin escribir nada, se devuelve el uso. Si se ha cortado a medias, se cuenta lo gastado.
          if (!out && !stop) { await d.giveBack(uid, key).catch(() => {}); if (good) await d.giveBack(uid, "good:" + kind).catch(() => {}) }
          else { const pts = inGuess + 5 * Math.ceil(out / 3); await d.spend(uid, pts, costOf(model, pts, inGuess)).catch(() => {}) }
          send({ error: stop ? "cancelled" : st === 429 || st === 529 ? "busy" : st === 400 ? "image_rejected_or_bad" : "error" });
        } finally { try { ctl.close() } catch { /* */ } }
      },
      cancel() { closed = true; stream.abort() },
    });
    return new Response(sse, { headers: { ...CORS, "content-type": "text/event-stream", "cache-control": "no-cache" } });
  };
}
