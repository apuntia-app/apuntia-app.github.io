# Baluki Studio

App de estudio: apuntes, calendario, agenda, chat con IA, dosier PDF, mapas mentales y plan de la semana.

## Archivos
| Archivo | Para qué sirve |
|---|---|
| `index.html` | La app (la misma que funciona dentro de Claude). |
| `shim.js` | El "puente": da a la app lo que antes le daba Claude (cuentas, datos, archivos, descargas y dictado), usando Supabase y el navegador. |
| `config.js` | Aquí van la dirección y la clave pública de Supabase. |
| `sw.js` | Service Worker: trae tus fotos y PDFs de Supabase con tu sesión. |
| `supabase/schema.sql` | Crea la base de datos y las reglas de seguridad en Supabase. |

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

## Qué funciona ya en la versión web
- Entrar con correo (enlace mágico) o Google.
- Datos guardados en tu cuenta y sincronizados al momento entre aparatos.
- Subir fotos, PDFs y diapositivas (cada persona solo ve los suyos).
- Descargar PDFs y mapas.
- Dictado con el micrófono del navegador (Chrome, Edge y Safari).

## Pendiente
- **Paso 3**: chat con IA, dosier, mapas mentales y tarjetas con IA (servidor con límite diario).
- Botón de "Cerrar sesión" en la app (de momento: `balukiSignOut()` en la consola).
- Política de privacidad.
- **Paso 4**: publicar la web (Vercel o Cloudflare) e instalarla como app.
- **Paso 5**: Play Store / App Store.
