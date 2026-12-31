# Apuntia Studio

App de estudio: apuntes, calendario, agenda, chat con IA, dosier PDF, mapas mentales y plan de la semana.

## Archivos
| Archivo | Para qué sirve |
|---|---|
| `index.html` | La app (la misma que funciona dentro de Claude). |
| `shim.js` | El "puente": da a la app lo que antes le daba Claude (cuentas, datos, archivos, descargas y dictado), usando Supabase y el navegador. |
| `config.js` | Aquí van la dirección y la clave pública de Supabase. |
| `sw.js` | Service Worker: trae tus fotos y PDFs de Supabase con tu sesión. |
| `supabase/fallos.sql` | Tabla para los avisos de «Algo ha fallado»: la web solo puede añadir, no leer. |
| `supabase/schema.sql` | Crea la base de datos, las reglas de seguridad y los planes (gratis y Pro) y el contador de uso de la IA. |
| `manifest.webmanifest`, `icons/` | Nombre, colores e iconos para instalar la app en el móvil o el ordenador. |
| `privacidad.html` | Política de privacidad (**borrador**: revisar y rellenar antes de publicar). |
| `vercel.json` | Ajustes para publicar en Vercel. |
| `supabase/functions/ai/` | Servidor de la IA: guarda la clave de Anthropic, comprueba los límites de cada plan (`limits.ts`) y manda las respuestas poco a poco. |

Si `config.js` no está rellenado, la app funciona igual, pero guarda los datos solo en ese navegador (sin cuentas).

## Paso 2 · Conectar Supabase (lo hace un adulto)
1. Crea una cuenta gratis en https://supabase.com y un proyecto nuevo (región concreta de la Unión Europea, por ejemplo Fráncfort; no se puede cambiar después).
2. En el proyecto: **SQL Editor → New query**, pega todo `supabase/schema.sql` y pulsa **Run**.
3. **Authentication → Sign In / Providers**: deja activado **Email**.
   ⚠️ El correo que trae Supabase solo escribe a los miembros del proyecto y muy pocas veces por hora: sirve para probar.
   Para abrirla a más gente hay que activar **Google** o poner un correo propio (*custom SMTP*).
4. **Authentication → URL Configuration**: en *Site URL* pon `https://apuntia-app.github.io/` y añade esa misma dirección en *Redirect URLs*
   (y para probar en tu ordenador, también `http://localhost:8000/`).
5. Botón **Connect** (o **Settings → API Keys**): copia *Project URL* y la clave **publishable** (`sb_publishable_…`; la antigua *anon* también vale) en `config.js`.
   ⚠️ Nunca pongas la clave `secret` (`sb_secret_…`) ni la `service_role` en este proyecto.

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
5. Si ya habías ejecutado `supabase/schema.sql`, vuelve a ejecutarlo entero (ahora incluye los planes y el contador de la IA; no borra nada).

### Plan gratis y plan Pro
Todo lo que no usa IA es gratis y sin límite. La IA tiene límites, y los pone el servidor (no se pueden saltar desde la app).
Los números están en `supabase/functions/ai/limits.ts`: se cambian ahí y se vuelve a subir con `npx supabase functions deploy ai`.

| Al día | Gratis | Pro |
|---|---|---|
| Pizarras nuevas | 1 (y hasta 2 más terminando lecciones) | 15 |
| Preguntas en la pizarra | 5 | 80 |
| Mensajes con Tinta | 30 | 150 |
| Temas de La Travesía | 2 | 15 |
| Tarjetas, exámenes, resúmenes, mapas y dosieres | 3 | 40 |
| Pódcast, lección y corrector | 2 | 25 |
| Ejercicios resueltos con foto | 2 (el primero con foto, con el modelo del Pro) | 30 |
| Apuntes pasados a texto | 5 | 60 |
| Otras ayudas | 5 | 50 |
| **Modelo** | Claude Haiku 5.5 | Claude Sonnet 5.6 |
| **Tope de gasto al mes por persona** | 1 $ (desde 0,50 $, todo con Haiku) | 3,50 $ (desde 2,50 $, todo con Haiku) |

- Los usos se renuevan a las 12 de la noche (hora de España) y el tope de gasto, el día 1.
- El tope puede pasarse un poco: se mira antes de cada petición, no a mitad de una respuesta.
- Si la IA falla sin responder nada, ese uso se devuelve.
- La app avisa al servidor cuando se termina una lección. Alguien con conocimientos podría fingirlo, pero nunca pasaría de 2 pizarras extra al día.
- En las actividades largas (ejercicios, fotos en el chat o preguntas con varios apartados), el modelo barato recibe una guía corta (`GUIDE` en `handler.ts`) para contestar mejor. En las dudas rápidas no, para que tarde menos.
- Cada persona ve lo que le queda en su botón de cuenta → **Mi plan**.
- Una persona podría abrir varias cuentas: por eso el límite de gasto del paso 3.1 sigue siendo imprescindible.

**Dar el plan Pro a alguien** (todavía no hay pago dentro de la app). En Supabase → SQL Editor:
```sql
insert into plans (user_id, plan, until)
select id, 'pro', now() + interval '1 month' from auth.users where email = 'CORREO'
on conflict (user_id) do update set plan = 'pro', until = excluded.until;
```
Para quitarlo: `delete from plans where user_id = (select id from auth.users where email = 'CORREO');`

### Ajustes de la IA (opcionales, en Edge Functions → Secrets)
| Nombre | Qué hace | Si no lo pones |
|---|---|---|
| `AI_MODEL_FREE` | Modelo del plan gratis | `claude-haiku-5-5` (0,10 $ / 0,50 $ por millón de tokens) |
| `AI_MODEL_PRO` | Modelo del plan Pro y del primer ejercicio con foto del día en el gratis | `claude-sonnet-5-6` (2 $ / 10 $ por millón de tokens) |
| `AI_EFFORT` | Cuánto "piensa" (`low`, `medium`, `high`) | `low` |
| `AI_MAX_TOKENS` | Largo máximo de cada respuesta | `16000` |

**Cuánto cuesta (cálculo, sin medir todavía con uso real):** una pizarra con apuntes largos sale por unos 0,002 $ en el plan gratis
y unos 0,05 $ en el Pro.

## Paso 3a · Avisos de «Algo ha fallado» (gratis, sin claves)
Supabase → **SQL Editor** → *New query* → pega `supabase/fallos.sql` → **Run**. Se leen en **Table Editor → fallos**.
Llegan sin nombre, correo ni cuenta, y se borran solos a los 90 días. Mientras no se ejecute, los avisos esperan en el aparato de cada persona.

## Paso 3b · Avisos con la app cerrada (gratis, sin claves)
1. Supabase → **SQL Editor** → *New query* → pega `supabase/avisos.sql` → **Run**. (Si tu proyecto no es el de `config.js`, cambia antes la dirección que hay en el punto 3 del archivo.)
2. Supabase → **Edge Functions** → *Deploy a new function* → *Via Editor*. Nombre: `push`. Borra el ejemplo, pega `supabase/functions/push/index.ts` → **Deploy function**.
   Con la herramienta: `npx supabase functions deploy push --no-verify-jwt`.
3. En los ajustes de esa función, apaga **Verify JWT** y guarda. La base de datos se identifica con un secreto propio, que se crea solo.
4. Espera un minuto (la función crea sus claves), recarga la app y activa los avisos en **Ajustes → Avisos con la app cerrada**. Ahí hay un botón para enviarte uno de prueba.

Cómo va: la app calcula los avisos de las próximas dos semanas y los guarda en `push_jobs`; cada minuto la base de datos mira si toca alguno
y solo entonces llama a la función. Los avisos van cifrados. En iPhone y iPad hace falta tener la app en la pantalla de inicio (iOS 16.4 o más).

**Si no llegan:** `select * from net._http_response order by created desc limit 5;` en el SQL Editor. Un 401 es que *Verify JWT* sigue encendido; un 404, que la función no se llama `push`.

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
- Botón de cuenta arriba a la derecha: ver tu correo, «Mi plan» (lo que te queda hoy de IA), privacidad, cerrar sesión y borrar la cuenta (necesita el punto 5 de `supabase/schema.sql`).
- Chat con IA, fotos, tarjetas, examen, resúmenes, dosier y mapas (cuando el paso 3 esté conectado), con límite diario.

## Pendiente
- Pagar el plan Pro desde la app (de momento se da a mano).
- Botón para borrar la cuenta y todos sus datos (de momento se pide por correo).
- **Paso 5**: Play Store / App Store.
