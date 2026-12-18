// Apuntia Studio · servidor de la IA (lógica). index.ts lo pone en marcha.
// La app nunca ve la clave de Anthropic: solo este servidor la usa.
import Anthropic from "npm:@anthropic-ai/sdk@1.22.0";

export type Usage = { requests: number; tokens: number };
export type Deps = {
  anthropic: Anthropic;
  // Devuelve el id de usuario si el token de sesión es válido.
  userFromToken: (token: string) => Promise<string | null>;
  getUsage: (uid: string) => Promise<Usage>;
  addUsage: (uid: string, requests: number, tokens: number) => Promise<void>;
  env: (k: string) => string | undefined;
};

const SYSTEM =
  "Eres el asistente de estudio de Apuntia Studio, una app para estudiantes de secundaria y bachillerato en España. " +
  "Respondes en español, con palabras claras, y sigues las instrucciones de la app sobre formato y tarea. " +
  "Ayudas a estudiar y a entender: explicas, resumes, preguntas la lección y corriges. " +
  "Los usuarios pueden ser menores: mantén siempre un tono adecuado y no pidas datos personales.";

// Modelos que admiten la red de seguridad de Anthropic ("fallbacks") si rechazan una petición.
const FALLBACK_OK = /^claude-(opus-5-5|opus-5|sonnet-5-5|fable-5)/;
const IMG_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const jsonRes = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json" } });

type InMsg = { role: string; content: string };
type InBody = { messages: InMsg[]; images?: { media_type: string; data: string }[] };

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
    if (req.method !== "POST") return jsonRes(405, { code: "method" });

    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const uid = token ? await d.userFromToken(token).catch(() => null) : null;
    if (!uid) return jsonRes(401, { code: "session_expired" });

    // Límite diario por persona: número de peticiones y "puntos" (tokens; los de salida cuentan x5, como su precio).
    const maxReq = num("AI_DAILY_REQUESTS", 60), maxTok = num("AI_DAILY_POINTS", 400_000);
    const u = await d.getUsage(uid);
    if (u.requests >= maxReq || u.tokens >= maxTok) return jsonRes(429, { code: "rate_limited" });

    let body: InBody;
    try {
      const v = validate(await req.json());
      if (typeof v === "string") return jsonRes(400, { code: "bad_request", detail: v });
      body = v;
    } catch { return jsonRes(400, { code: "bad_request" }) }
    const messages = buildMessages(body);
    if (!messages.length) return jsonRes(400, { code: "bad_request", detail: "empty" });

    await d.addUsage(uid, 1, 0); // se cuenta antes, para que no se pueda saltar el límite con muchas a la vez

    const model = d.env("AI_MODEL") ?? "claude-opus-5-5";
    const effort = (d.env("AI_EFFORT") ?? "low") as "low" | "medium" | "high";
    const stream = d.anthropic.beta.messages.stream({
      model,
      max_tokens: num("AI_MAX_TOKENS", 16000),
      system: SYSTEM,
      messages,
      cache_control: { type: "ephemeral" }, // abarata las conversaciones largas
      output_config: { effort },
      ...(FALLBACK_OK.test(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    }, { signal: req.signal });

    const enc = new TextEncoder();
    const sse = new ReadableStream<Uint8Array>({
      async start(ctl) {
        const send = (o: unknown) => { try { ctl.enqueue(enc.encode("data: " + JSON.stringify(o) + "\n\n")) } catch { /* cerrado */ } };
        stream.on("text", (t: string) => send({ t }));
        try {
          const fin = await stream.finalMessage();
          const us = fin.usage;
          const points = (us.input_tokens ?? 0) + (us.cache_creation_input_tokens ?? 0) + Math.ceil((us.cache_read_input_tokens ?? 0) / 10) + 5 * (us.output_tokens ?? 0);
          await d.addUsage(uid, 0, points).catch(() => {});
          send({ done: true, stop: fin.stop_reason });
        } catch (e) {
          const st = (e as { status?: number }).status;
          send({ error: req.signal.aborted ? "cancelled" : st === 429 || st === 529 ? "rate_limited" : st === 400 ? "image_rejected_or_bad" : "error" });
        } finally { try { ctl.close() } catch { /* */ } }
      },
      cancel() { stream.abort() },
    });
    return new Response(sse, { headers: { ...CORS, "content-type": "text/event-stream", "cache-control": "no-cache" } });
  };
}
