# KYVA AGENCY — Subir este código a GitHub

Este paquete (`kyva-agency-source.zip`) contiene el **código fuente completo**
del sitio, listo para subirse tal cual a un repositorio privado de GitHub.

## Qué contiene

- `client/` — aplicación React completa (pantallas públicas y de cuenta,
  estilos, textos es/en y todas las imágenes del sitio en `client/src/assets/`).
- `server/` — acciones del servidor y esquema de datos.
- `drizzle/` — migraciones SQL `0001`–`0010` y su diario (`drizzle/meta/`).
- `vendor/space-sdk/` — el SDK `@hatch/space-sdk` **vendored dentro del
  repositorio** (274 archivos, tal como se distribuye). `package.json` lo
  referencia como `file:./vendor/space-sdk`, una ruta relativa que existe en
  cualquier máquina: así `bun install` funciona igual en local, en GitHub y
  en Vercel, sin depender de rutas del entorno donde se creó el proyecto.
  **No borres esta carpeta**: sin ella la instalación falla.
- `public/` — `robots.txt` y `sitemap.xml`.
- Configuración: `package.json`, `bun.lock`, `bunfig.toml`,
  `tsconfig.base.json`, `client/tsconfig.json`, `server/tsconfig.json`,
  `vercel.json`, `.vercelignore`, `.gitignore`, `space.json`.
- Documentación: `README.md`, `DEPLOY-VERCEL.md` y esta guía.
- `.env.example` — nombres de variables de entorno, **sin ningún valor real**.

## Qué NO contiene, a propósito

- **`app.db` (y `app.db-shm` / `app.db-wal`)**: la base de datos en vivo.
  Contiene datos de usuarios y hashes de contraseñas; nunca debe subirse.
- **Ningún secreto ni credencial real**: no hay claves de Stripe, contraseñas
  ni tokens. Las claves reales se configuran solo como variables de entorno
  en Vercel (ver `.env.example`).
- `node_modules/`, salidas de compilación (`client/dist/`, `server/dist/`,
  `.space-build/`), cachés y capturas de auditoría: se regeneran al instalar
  y compilar.

## Paso 1 — Crear el repositorio (una sola vez)

1. Entra a https://github.com/new con la cuenta **esedilan**.
2. Nombre del repositorio: **kyva-agency**.
3. Visibilidad: **Private**.
4. **No** marques «Add a README file» ni `.gitignore` ni licencia: el
   repositorio debe nacer vacío para recibir este código sin conflictos.
5. Pulsa **Create repository**.

## Paso 2 — Subir el código

### Opción A — Con Git (recomendada)

Descomprime el ZIP, abre una terminal dentro de la carpeta `kyva-agency`
resultante y ejecuta:

```bash
git init
git add .
git commit -m "KYVA AGENCY — código completo del sitio"
git branch -M main
git remote add origin https://github.com/esedilan/kyva-agency.git
git push -u origin main
```

Al terminar, el repositorio mostrará todo el código: `client/`, `server/`,
`drizzle/`, `public/` y los archivos de configuración en la raíz.

### Opción B — Desde la página del repositorio

1. En el repositorio vacío, pulsa **uploading an existing file**.
2. Descomprime antes el ZIP y arrastra el **contenido** de la carpeta
   `kyva-agency` (no la carpeta misma), incluyendo los archivos ocultos
   `.gitignore`, `.vercelignore` y `.env.example`.
3. Confirma con **Commit changes**.

> Si la subida web rechaza alguna carpeta grande, usa la Opción A: es la vía
> completa y sin límites de archivos.

## Paso 3 — Desplegar en Vercel

Con el código ya en GitHub, sigue `DEPLOY-VERCEL.md`: importa el repositorio
en Vercel con el nombre de proyecto **kyvaagency** para reclamar la dirección
gratuita `https://kyvaagency.vercel.app` (SSL gratis y automático), crea las
variables de `.env.example` en el panel de Vercel y pulsa **Deploy**.

KYVA PAY queda en **modo de pruebas**: ningún cargo real se activa sin las
llaves de producción de Stripe del dueño, configuradas solo en Vercel.
