# KYVA AGENCY — Despliegue en Vercel (corregido: sitio + backend real)

Dirección pública: **https://kyvaagency-eight.vercel.app** (dominio asignado hoy al proyecto; `kyvaagency.vercel.app` sigue pendiente de revisión de dominios en Vercel).
SSL: **gratis y automático** en Vercel (HTTPS con renovación automática).

> Estado de pagos: KYVA PAY sigue en **modo de pruebas** con Stripe Connect preparado.
> No se mueve dinero real ni se activa el cobro real sin confirmación expresa del dueño.

## Qué estaba mal y cómo quedó corregido

El despliegue anterior era **solo el sitio estático**: Vercel publicó 25 archivos
(un HTML, un JS, un CSS y las imágenes) y nada más. Sin funciones de servidor la
app no tenía backend: el marketplace pedía los datos a `/actions`, nadie
respondía, y la búsqueda devolvía **0 profesionales**; y `/admin` caía en el
404 de Vercel porque la reescritura SPA usaba una expresión regular con
anticipación negativa que el enrutador de Vercel no aplica.

La corrección, ya incluida en este código:

| Pieza | Cómo funciona ahora |
|---|---|
| **Funciones de servidor** | `api/actions.ts` es una función de Vercel que ejecuta **las mismas acciones** de `server/src/actions.ts` (login, búsqueda, chat, pagos, admin, Google) mediante el adaptador `api/_lib/runtime.ts`, que provee a las acciones la base de datos, el almacenamiento de imágenes y la inferencia opcional. `api/blob.ts` sirve las imágenes guardadas (avatares, portadas, cédulas). |
| **Ruta de acciones** | El cliente llama a `POST /actions`; `vercel.json` lo reescribe a `/api/actions` (la función). |
| **Rutas SPA sin 404** | `vercel.json` reescribe todo lo que no sea un archivo real ni una función a `/index.html`: `/admin` y cualquier ruta de la app sirven la aplicación, nunca el 404 de Vercel. Se eliminaron `framework: "vite"` y `cleanUrls`, que interferían con el enrutamiento. |
| **Base de datos persistente** | En producción las acciones corren contra una base **libSQL (Turso)** del propietario (`DATABASE_URL` + `DATABASE_AUTH_TOKEN`). Las funciones aplican solas las 12 migraciones al primer uso (registro en `kyva_migrations`, sin duplicar) y el primer `bootstrap` siembra el catálogo completo: 15 categorías, los profesionales iniciales y los perfiles de **Denisse Figueroa Díaz, Araceli Martínez y Néstor Dilan Durán Martínez**, además de la cuenta KYVA ADMIN bloqueada (usuario `dilan.admin`, se activa una sola vez con el código privado del dueño). Las imágenes también viven en la base (tabla `kyva_blobs`), no en el disco temporal de la función. |
| **Archivos SEO en el despliegue** | `client/build.mjs` copia `robots.txt`, `sitemap.xml` y `og-image.jpg` de `public/` a `client/dist` (la raíz estática que sirve Vercel), para que no caigan en la reescritura SPA. |
| **IA (AI MATCH / BRIEF)** | Sin clave, responden con su respaldo determinista sobre el catálogo real. Si el dueño define `OPENAI_API_KEY`, usan el modelo vía la API de OpenAI (o un endpoint compatible con `AI_API_BASE_URL` / `AI_MODEL`). |
| **Verificado de extremo a extremo** | El adaptador se probó fuera de Muse contra una base nueva desde cero: migraciones, siembra, búsqueda de los tres perfiles por nombre, activación de admin de un solo uso, login `dilan.admin`, Google en estado «no configurado», suscripción y pago de contrato en modo pruebas con el reparto exacto 5%/95% y folio de liquidación, subida y lectura de imagen, y persistencia total tras un reinicio en frío sin duplicar filas. |

## Lo único que falta para que producción funcione (acción del dueño)

### 1. Crear la base de datos persistente (Turso, gratis, ~3 minutos)

1. Entra a [turso.tech](https://turso.tech) e inicia sesión (puedes usar tu cuenta de Google o GitHub).
2. **Databases → Create Database** → nombre `kyva-agency` → Create.
3. En la base creada, copia su **Database URL** (empieza con `libsql://`).
4. **Create Token** (o «Generate Token») y copia el token.

### 2. Pegar las variables en Vercel

En [vercel.com](https://vercel.com) → proyecto **kyvaagency** → **Settings → Environment Variables** (Production):

| Variable | Valor |
|---|---|
| `DATABASE_URL` | La URL `libsql://…` de tu base de Turso |
| `DATABASE_AUTH_TOKEN` | El token de tu base de Turso |
| `PUBLIC_URL` / `VITE_PUBLIC_URL` | `https://kyvaagency-eight.vercel.app` |
| `NODE_ENV` | `production` |
| `KYVA_PAY_MODE` | `test` (no cambiar sin activar el cobro real) |
| `KYVA_COMMISSION_RATE` | `0.05` |
| Stripe | Solo claves de **prueba** por ahora (`STRIPE_PUBLISHABLE_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`) |
| `OPENAI_API_KEY` | Opcional: tu clave de OpenAI para AI MATCH/BRIEF con modelo |

Nunca pongas estas claves en el código, en Git ni en un chat: solo viven como variables de entorno de Vercel.

### 3. Redeplegar

Sube este código actualizado al repositorio (o importa el ZIP `kyva-agency-source.zip` actualizado) y Vercel despliega solo. Al primer acceso, las funciones crean el esquema y siembran el catálogo: el marketplace deja de salir vacío y `/admin` muestra el inicio de sesión del administrador.

### 4. Verificar en vivo

1. Abre la dirección pública: el home carga y **Explorar muestra profesionales** (Denisse, Araceli, Néstor y el catálogo inicial).
2. Abre `/admin`: aparece el acceso del administrador. Activa tu cuenta con tu código privado de un solo uso y define tu contraseña (mínimo 12 caracteres). El código se invalida al usarlo; en el código solo vive su hash SHA-256.
3. En KYVA ADMIN → «Google»: pega tu Client ID y Client Secret de Google Cloud para encender el botón «Continuar con Google» (el redirect URI a autorizar en Google Cloud es la dirección pública del sitio).
4. KYVA ADMIN → «Publicación en Vercel» muestra el estado del despliegue.

## Después

- **Google Search Console**: da de alta la propiedad con la dirección pública vigente, verifica con `GOOGLE_SITE_VERIFICATION` y envía `https://<dominio>/sitemap.xml`.
- **Stripe webhook** (cuando se prepare la activación, todavía en pruebas): registra el endpoint `https://<dominio>/api/webhooks/stripe` en el Dashboard de Stripe y guarda su secreto en `STRIPE_WEBHOOK_SECRET`.
- **Cobro real**: no cambiar `KYVA_PAY_MODE` a `live` ni usar claves `sk_live_` sin confirmación expresa del dueño. Cada profesional completa su propio onboarding en páginas alojadas por Stripe; KYVA nunca guarda tarjetas ni cuentas bancarias.

## Seguridad en el despliegue

- HTTPS forzado por Vercel + HSTS y demás cabeceras en `vercel.json`.
- Secretos solo como Environment Variables de Vercel (nunca en el repo).
- Defensas de la app ya activas y probadas: hash de contraseñas PBKDF2-HMAC-SHA-256 con sal (210 000 iteraciones), bloqueo de 15 min tras 5 intentos fallidos, honeypot + trampa de tiempo anti-bots, límites anti-spam por cuenta en todas las escrituras, validación de propiedad en conversaciones, contratos y pagos, y la regla de la cédula: KYVA VERIFIED solo con cédula profesional aprobada por el administrador.
