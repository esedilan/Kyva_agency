# KYVA AGENCY

**El lugar donde la oferta encuentra su demanda.** Marketplace de servicios profesionales en México: búsqueda de profesionales, solicitudes, propuestas, KYVA CONNECT (chat), contratos, KYVA PAY, KYVA WALLET, membresías por rol y panel de administración.

- Dirección pública elegida: https://kyvaagency.vercel.app (gratis, SSL automático) — ver `DEPLOY-VERCEL.md` para el despliegue paso a paso.
- Subir este código a GitHub paso a paso: `SUBIR-A-GITHUB.md`.

## Modelo de dinero (transparente y público en el sitio)

- **Contratos**: el cliente paga el importe acordado; el profesional recibe el **95%** y KYVA conserva el **5%** de comisión, vía Stripe Connect a la cuenta bancaria del profesional.
- **Membresías**: KYVA CLIENT y KYVA PROFESSIONAL, **$50 MXN/mes** cada una, íntegras para KYVA.
- **KYVA WALLET**: depositar cuesta un **2%** transparente, mostrado antes de confirmar.
- **Reembolsos**: la comisión del 5% solo se conserva en contrataciones **completadas**. Si KYVA ADMIN aprueba un reembolso, el cliente recibe el **100%** de vuelta y KYVA devuelve también su comisión.
- KYVA PAY opera en **modo de pruebas**: ningún cargo real se realiza hasta que el dueño active expresamente el cobro real.

## Estructura

- `client/` — aplicación React (pantallas públicas y de cuenta).
- `server/` — acciones del servidor y esquema de datos.
- `drizzle/` — migraciones SQL (0001–0009).
- `public/` — robots.txt y sitemap.xml.

La base de datos (`app.db`) **no** forma parte del repositorio a propósito: contiene datos de usuarios y hashes de contraseñas.
