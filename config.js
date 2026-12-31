// Configuración de Apuntia Studio (versión web).
// Rellena estos dos datos con los de tu proyecto de Supabase:
//   Supabase → Project Settings → API → "Project URL" y "Publishable key".
// La clave "publishable" es pública: se puede ver en la web sin peligro,
// porque la seguridad la ponen las reglas (RLS) de supabase/schema.sql.
// NUNCA pongas aquí la clave "secret" ni la "service_role" ni la clave de Anthropic.
window.BALUKI_CONFIG = {
  supabaseUrl: 'https://hcktwrjszogogosfrhau.supabase.co',
  ia: false, // ponlo en true cuando el servidor de la IA (supabase/functions/ai) esté subido y con su clave
  google: false, // ponlo en true al activar Google en Supabase → Authentication → Providers
  supabaseAnonKey: 'sb_publishable_2YC7rJKaiy6xpppU3746Ng_cp_d5r8_',
};
