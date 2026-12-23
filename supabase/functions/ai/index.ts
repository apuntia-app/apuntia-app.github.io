// Apuntia Studio · servidor de la IA (Supabase Edge Function "ai").
// Secretos necesarios (Supabase → Edge Functions → Secrets): ANTHROPIC_API_KEY.
// Opcionales: AI_MODEL_FREE, AI_MODEL_PRO, AI_EFFORT, AI_MAX_TOKENS. Los límites de cada plan están en limits.ts.
import Anthropic from "npm:@anthropic-ai/sdk@1.22.0";
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { makeHandler } from "./handler.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
// El día cambia a medianoche en España.
const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" });
const rpc = async (fn: string, args: Record<string, unknown>) => {
  const { data, error } = await admin.rpc(fn, args);
  if (error) throw error;
  return data;
};

Deno.serve(makeHandler({
  anthropic: new Anthropic({ apiKey: Deno.env.get("ANTHROPIC_API_KEY") }),
  userFromToken: async (token) => (await admin.auth.getUser(token)).data.user?.id ?? null,
  state: async (uid) => await rpc("ai_state", { p_user: uid, p_day: today() }),
  take: async (uid, key, max, points) => await rpc("ai_take", { p_user: uid, p_day: today(), p_key: key, p_max: max, p_points: points }),
  giveBack: async (uid, key) => { await rpc("ai_give_back", { p_user: uid, p_day: today(), p_key: key }) },
  spend: async (uid, points, cost) => { await rpc("ai_spend", { p_user: uid, p_day: today(), p_points: points, p_cost: cost }) },
  env: (k) => Deno.env.get(k),
}));
