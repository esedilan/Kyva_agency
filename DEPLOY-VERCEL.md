# KYVA AGENCY — Despliegue en Vercel (kyvaagency.vercel.app)

Dirección pública elegida: **https://kyvaagency.vercel.app**
SSL: **gratis y automático** en Vercel (HTTPS con renovación automática, sin costo y sin subir certificados a mano).

> Estado de pagos: KYVA PAY sigue en **modo de pruebas** con Stripe Connect preparado.
> No se mueve dinero real ni se activa el cobro real sin confirmación expresa del dueño.

## Qué ya está listo en el proyecto

| Pieza | Archivo / lugar |
|---|---|
| Configuración de despliegue Vercel | `vercel.json` (build `bun run build`, salida `client/dist`, SPA rewrites, `cleanUrls`, cabeceras de seguridad HSTS / nosniff / frame / referrer / permissions, caché inmutable de assets) |
| Variables de entorno documentadas | `.env.example` (sin ningún secreto real) |
| SEO apuntando a la dirección pública | `client/index.html`: canonical, `og:url`, `twitter:url` y JSON-LD con `https://kyvaagency.vercel.app/` |
| Robots para buscadores | `public/robots.txt` |
| Sitemap | `public/sitemap.xml` |
| Panel de publicación | KYVA ADMIN → «Publicación en Vercel» (dirección, SSL, build, reparto 5%/95%, variables y pendientes) |
| Base de datos | Mismo esquema de la plataforma: usuarios, perfiles, servicios, solicitudes, propuestas, conversaciones, mensajes, contratos, pagos, suscripciones, reseñas, notificaciones, verificaciones, reservas, disputas y eventos de seguridad/anti-abuso |
| Autenticación | Correo + contraseña con hash con sal (v2), bloqueo 15 min tras 5 intentos fallidos, honeypot + trampa de tiempo anti-bots y límites anti-spam por cuenta en todas las escrituras |
| Chat en tiempo real | KYVA CONNECT con sondeo en vivo (mensajes 2.5 s, bandeja 4 s) y recibos de lectura |
| Notificaciones | Centro con sondeo cada 8 s y contadores de no leídos cada 10 s |
| Pagos | Stripe Connect preparado: contratos 95% profesional / **5% comisión KYVA**; suscripciones $50 MXN **íntegras a KYVA**; `liveCharges: false` |

## Pasos para publicar (acción del dueño, ~5 minutos)

1. Entra a [vercel.com](https://vercel.com) e inicia sesión.
2. **Add New → Project** e importa este proyecto.
   - Si el proyecto vive en un repositorio, impórtalo desde ahí; si no, súbelo con `vercel` CLI desde esta carpeta.
3. Nombre del proyecto: **`kyvaagency`** — eso asigna la dirección gratuita `kyvaagency.vercel.app`.
   - Si Vercel indica que el nombre ya está tomado por otro equipo, la dirección libre deberá elegirse ahí mismo; la verificada el 2026-12-07 respondía «404 deployment not found» (sin sitio publicado).
4. Framework: Vercel lo detecta desde `vercel.json`. Confirma:
   - Build Command: `bun run build`
   - Output Directory: `client/dist`
   - Install Command: `bun install`
5. En **Settings → Environment Variables** crea las variables de `.env.example`:
   - Obligatorias: `PUBLIC_URL`, `VITE_PUBLIC_URL`, `DATABASE_URL`, `SESSION_SECRET`, `NODE_ENV=production`
   - Stripe (solo claves de **prueba** por ahora): `STRIPE_PUBLISHABLE_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `KYVA_PAY_MODE=test`, `KYVA_COMMISSION_RATE=0.05`
6. Pulsa **Deploy**. Al terminar, Vercel emite el SSL automáticamente y el sitio queda en `https://kyvaagency.vercel.app` con candado.
7. Verifica: abre la dirección, entra con una cuenta, manda un mensaje en KYVA CONNECT, revisa notificaciones y abre KYVA ADMIN → Publicación en Vercel.

## Después del primer Deploy

- **Google**: en [Google Search Console](https://search.google.com/search-console) da de alta la propiedad `https://kyvaagency.vercel.app`, verifica con la variable `GOOGLE_SITE_VERIFICATION` (o el método DNS/archivo que ofrezca Google) y envía el sitemap: `https://kyvaagency.vercel.app/sitemap.xml`.
- **Stripe webhook** (cuando se prepare la activación, todavía en pruebas): registra el endpoint `https://kyvaagency.vercel.app/api/webhooks/stripe` en el Dashboard de Stripe y guarda su secreto en `STRIPE_WEBHOOK_SECRET`.
- **Cobro real**: no cambiar `KYVA_PAY_MODE` a `live` ni usar claves `sk_live_` sin confirmación expresa del dueño. Cada profesional además completa su propio onboarding en páginas alojadas por Stripe; KYVA nunca guarda tarjetas ni cuentas bancarias.

## Seguridad en el despliegue

- HTTPS forzado por Vercel + HSTS y demás cabeceras en `vercel.json`.
- Secretos solo como Environment Variables de Vercel (nunca en el repo).
- Defensas de la app ya activas: rate limiting por cuenta, bloqueo anti fuerza bruta, honeypot y trampa de tiempo anti-bots, validación en servidor y control de propiedad en conversaciones, contratos y pagos. Ningún sistema puede garantizarse «100% seguro» en términos absolutos; estas son las defensas concretas implementadas y probadas.
