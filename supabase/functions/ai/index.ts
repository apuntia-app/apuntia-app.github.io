// Apuntia Studio · servidor de la IA (Supabase Edge Function "ai").
// Secretos necesarios (Supabase → Edge Functions → Secrets): ANTHROPIC_API_KEY.
// Opcionales: AI_MODEL, AI_EFFORT, AI_MAX_TOKENS, AI_DAILY_REQUESTS, AI_DAILY_POINTS.
import Anthropic from "npm:@anthropic-ai/sdk@1.22.0";
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { makeHandler } from "./handler.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const today = () => new Date().toISOString().slice(0, 10);

Deno.serve(makeHandler({
  anthropic: new Anthropic({ apiKey: Deno.env.get("ANTHROPIC_API_KEY") }),
  userFromToken: async (token) => (await admin.auth.getUser(token)).data.user?.id ?? null,
  getUsage: async (uid) => {
    const { data } = await admin.from("ai_usage").select("requests,tokens").eq("user_id", uid).eq("day", today()).maybeSingle();
    return { requests: data?.requests ?? 0, tokens: Number(data?.tokens ?? 0) };
  },
  addUsage: async (uid, requests, tokens) => {
    const { error } = await admin.rpc("ai_add_usage", { p_user: uid, p_day: today(), p_requests: requests, p_tokens: tokens });
    if (error) throw error;
  },
  env: (k) => Deno.env.get(k),
}));
