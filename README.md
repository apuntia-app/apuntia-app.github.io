# Apuntia Studio

App de estudio: apuntes, calendario, agenda, chat con IA, dosier PDF, mapas mentales y plan de la semana.

## Archivos
| Archivo | Para qué sirve |
|---|---|
| `index.html` | La app (la misma que funciona dentro de Claude). |
| `shim.js` | El "puente": da a la app lo que antes le daba Claude (cuentas, datos, archivos, descargas y dictado), usando Supabase y el navegador. |
| `config.js` | Aquí van la dirección y la clave pública de Supabase. |
| `sw.js` | Service Worker: trae tus fotos y PDFs de Supabase con tu sesión. |
| `supabase/schema.sql` | Crea la base de datos, las reglas de seguridad y el contador del límite diario de la IA. |
| `manifest.webmanifest`, `icons/` | Nombre, colores e iconos para instalar la app en el móvil o el ordenador. |
| `privacidad.html` | Política de privacidad (**borrador**: revisar y rellenar antes de publicar). |
| `vercel.json` | Ajustes para publicar en Vercel. |
| `supabase/functions/ai/` | Servidor de la IA: guarda la clave de Anthropic, comprueba el límite diario y manda las respuestas poco a poco. |

Si `config.js` no está rellenado, la app funciona igual, pero guarda los datos solo en ese navegador (sin cuentas).

## Paso 2 · Conectar Supabase (lo hace un adulto)
1. Crea una cuenta gratis en https://supabase.com y un proyecto nuevo (región: Europa).
2. En el proyecto: **SQL Editor → New query**, pega todo `supabase/schema.sql` y pulsa **Run**.
3. **Authentication → Sign In / Providers**: deja activado **Email**.
   (Opcional) Activa **Google** siguiendo la guía de Supabase.
4. **Authentication → URL Configuration**: en *Site URL* pon la dirección donde estará la web
   (y para probar en tu ordenador, añade `http://localhost:8000` en *Redirect URLs*).
5. **Project Settings → API**: copia *Project URL* y la clave *anon public* en `config.js`.
   ⚠️ Nunca pongas la clave `service_role` en este proyecto.

Probar en el ordenador: en esta carpeta, `python3 -m http.server 8000` y abre http://localhost:8000

## Paso 3 · Conectar la IA (lo hace un adulto)
1. Crea una cuenta en https://console.anthropic.com, añade una tarjeta y **pon un límite de gasto mensual**
   (Settings → Limits), por ejemplo 10 €. Así nunca se gasta más de eso.
2. Crea una clave de API (Settings → API Keys). **No la pongas nunca en la app ni en GitHub.**
3. En Supabase: **Edge Functions → Secrets** → añade `ANTHROPIC_API_KEY` con esa clave.
4. Sube el servidor con la herramienta de Supabase (desde esta carpeta):
   ```
   npx supabase login
   npx supabase link --project-ref TU-PROYECTO
   npx supabase functions deploy ai
   ```
5. Si ya habías ejecutado `supabase/schema.sql`, vuelve a ejecutarlo entero (ahora incluye el contador de la IA).

### Ajustes de la IA (opcionales, en Edge Functions → Secrets)
| Nombre | Qué hace | Si no lo pones |
|---|---|---|
| `AI_MODEL` | Modelo de Claude | `claude-opus-5-5` (el mejor; 4 $ / 20 $ por millón de tokens) |
| `AI_EFFORT` | Cuánto "piensa" (`low`, `medium`, `high`) | `low` |
| `AI_DAILY_REQUESTS` | Peticiones a la IA al día por persona | `60` |
| `AI_DAILY_POINTS` | Puntos al día por persona (tokens de entrada + 5 × tokens de salida) | `400000` |
| `AI_MAX_TOKENS` | Largo máximo de cada respuesta | `16000` |

**Cuánto cuesta (aprox.):** con `claude-opus-5-5`, una pregunta normal del chat cuesta unos 2-3 céntimos,
y el máximo por persona y día (400.000 puntos) son unos 1,60 $.
Con `AI_MODEL=claude-haiku-5-5` (0,10 $ / 0,50 $ por millón) sale unas 40 veces más barato, aunque responde peor.
Un dosier PDF o un mapa mental hacen varias peticiones seguidas, así que gastan más.

## Paso 4 · Publicar la web (lo hace un adulto)
1. Rellena `config.js` (paso 2) y revisa `privacidad.html`: pon el responsable, el correo de contacto y la fecha, y borra el aviso amarillo.
2. Crea una cuenta en https://vercel.com entrando con GitHub.
3. **Add New → Project** → elige el proyecto `baluki-studio` → **Deploy** (no hace falta cambiar nada: es una web sin compilar).
4. Copia la dirección que te da Vercel (por ejemplo `https://baluki-studio.vercel.app`) y ponla en
   Supabase → **Authentication → URL Configuration** → *Site URL*.
5. Abre la dirección, entra y prueba: chat, subir una foto, cerrar sesión…

Cada vez que se suban cambios a GitHub, Vercel publica la nueva versión solo.

### Instalar la app
- **Android (Chrome):** ⋮ → *Instalar aplicación* (o *Añadir a pantalla de inicio*).
- **iPhone / iPad (Safari):** Compartir → *Añadir a pantalla de inicio*.
- **Ordenador (Chrome o Edge):** el icono de instalar en la barra de direcciones.

## Qué funciona ya en la versión web
- La Travesía (planes de examen y lecciones), El mundo de Tinta, Mis fallos, plan de la semana, horario y focus.
- La pizarra de Tinta, el pódcast, «Tómame la lección», el corrector y el chat usan IA: salen con 🔒 hasta que se conecte
  (pasos 2 y 3) y entonces se abren solos. La voz es la del propio aparato.
- Entrar con correo (enlace mágico) o Google.
- Datos guardados en tu cuenta y sincronizados al momento entre aparatos.
- Subir fotos, PDFs y diapositivas (cada persona solo ve los suyos).
- Descargar PDFs y mapas.
- Dictado con el micrófono del navegador (Chrome, Edge y Safari).
- Se instala como app (icono propio, pantalla completa) y abre aunque no haya internet.
- Botón de cuenta arriba a la derecha: ver tu correo, privacidad y cerrar sesión.
- Chat con IA, fotos, tarjetas, examen, resúmenes, dosier y mapas (cuando el paso 3 esté conectado), con límite diario.

## Pendiente
- Mostrar a cada persona cuánto le queda del límite diario.
- Botón para borrar la cuenta y todos sus datos (de momento se pide por correo).
- **Paso 5**: Play Store / App Store.
