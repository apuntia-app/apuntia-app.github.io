# Baluki Studio

App de estudio: apuntes, calendario, agenda, chat con IA, dosier PDF, mapas mentales y plan de la semana.

## Estado
- `index.html`: copia de la app que funciona dentro de Claude (usa `window.claude` para datos e IA).

## Plan para la versión pública (web)
1. Proyecto propio en GitHub (este).
2. Registro y datos con Supabase (sustituye `claude.use('db')` y `claude.use('user')`).
3. Servidor pequeño para la IA con límite diario por usuario (sustituye `claude.use('sample')`).
4. Publicar la web (Vercel o Cloudflare) y probarla.
5. Más adelante: Play Store / App Store.
