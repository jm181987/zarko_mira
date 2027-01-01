# MiraMais / MiraMás — zarko_mira

Club de descuentos bilingüe (PT/ES): sitio público tal cual el diseño original
(Início/Ofertas/Clube/Perfil, categorías, queima de estoque con cuenta regresiva,
empresas, detalle, favoritos, reservas y QR) + panel admin para gestionar todo
el contenido. Pensado para deploy en **Coolify** con Dockerfile y PostgreSQL.

## Arquitectura

- **Node 20**, servidor `http` nativo, única dependencia: `pg`.
- `server.js` — servidor, API, auth admin, creación de tablas y siembra inicial.
- `public/index.html` — sitio público. Carga el contenido desde `GET /api/content`;
  si la API no responde, usa los datos semilla embebidos (se ve idéntico).
- `public/admin.html` — panel admin en español (`/admin`).
- `Dockerfile` — `node:20-alpine`, `npm ci --omit=dev`, usuario no root, healthcheck.

### Base de datos

Al arrancar con `DATABASE_URL`, crea si no existen las tablas `categories`,
`businesses`, `flash_offers` y `settings`, y siembra **solo si están vacías**
con los datos exactos del HTML original (5 categorías, 8 empresas, 3 queimas
y precios de planes PT/ES). Nunca pisa datos ya cargados.

- SSL: por defecto sin SSL (conexión por IP directa). Si la URL trae
  `?sslmode=require` (o `PGSSLMODE=require`), conecta con SSL.
- **Sin `DATABASE_URL`** funciona con datos semilla **en memoria** y CRUD
  funcional, solo para desarrollo/prueba: al reiniciar se pierde todo.
  **En producción, Coolify debe tener `DATABASE_URL` sí o sí.**

### API

| Ruta | Descripción |
| --- | --- |
| `GET /` | Sitio público |
| `GET /admin` | Panel admin |
| `GET /privacidade` y `/privacidad` | Política de privacidad PT/ES (`public/privacidade.html`) |
| `GET /healthz` | Salud (`{ ok: true, db: "postgres" \| "memory" }`) |
| `GET /api/content` | Categorías, empresas, queimas y precios activos (formato del JS original) |
| `POST /api/flash/:id/reserve` | Reserva una queima: decrementa stock atómicamente si `qty > 0` y devuelve `{ ok, id, qty }` restante. `409` si se agotó, `404` si no existe. |
| `POST /api/admin/login` / `logout`, `GET /api/admin/me` | Sesión admin (cookie `httpOnly` firmada) |
| `GET /api/admin/content` | Todo el contenido, incluidos inactivos |
| `POST/PUT/DELETE /api/admin/businesses[/:id]` | CRUD empresas |
| `POST/PUT/DELETE /api/admin/flash[/:id]` | CRUD queimas |
| `POST/PUT/DELETE /api/admin/categories[/:id]` | CRUD categorías |
| `PUT /api/admin/settings` | Precios de planes (fundador/regular PT/ES) y modo demostración (`demo`) |

Todo lo que se guarda en el panel se refleja enseguida en el sitio vía API.

### Panel admin (`/admin`)

Login con `ADMIN_USER` (por defecto `admin`) y `ADMIN_PASSWORD` de entorno.
**Si falta `ADMIN_PASSWORD`, el login queda deshabilitado** con mensaje claro;
no hay contraseña por defecto. La sesión es una cookie `httpOnly` firmada con
`SESSION_SECRET` (si falta, se deriva de `ADMIN_PASSWORD`; igual se recomienda
definirla). CRUD completo de empresas, queimas, categorías y precios, con
validación en cliente y servidor, confirmación antes de borrar y feedback
visible (toast) en cada acción.

## Variables de entorno

Ver `.env.example` (solo nombres/placeholders, sin valores reales):

| Variable | Obligatoria | Descripción |
| --- | --- | --- |
| `PORT` | No (3000) | Puerto interno de escucha (`0.0.0.0`) |
| `DATABASE_URL` | **Sí en producción** | `postgresql://usuario:contraseña@host:5432/base` (agregar `?sslmode=require` si el proveedor exige SSL) |
| `ADMIN_USER` | No (`admin`) | Usuario del panel |
| `ADMIN_PASSWORD` | **Sí** | Contraseña del panel; sin ella no se puede entrar |
| `SESSION_SECRET` | Recomendada | Secreto largo y aleatorio para firmar la sesión |

**Nunca** pongas valores reales en el repositorio: van solo en Coolify.

## Deploy en Coolify (paso a paso)

1. En Coolify: **Projects → tu proyecto → + New Resource → Application**.
2. Fuente: **GitHub** → repositorio **`jm181987/zarko_mira`**, rama `main`
   (si el repo es privado, conectá antes la GitHub App de Coolify).
3. **Build Pack: Dockerfile** (detecta el `Dockerfile` de la raíz).
4. **Ports Exposes: `3000`** (es el puerto que escucha la app).
5. **Environment Variables**: agregá `DATABASE_URL`, `ADMIN_USER`,
   `ADMIN_PASSWORD` y `SESSION_SECRET` con sus valores reales
   (y `PORT=3000` si querés dejarlo explícito).
6. **Domains**: cargá tu dominio (ej. `https://mira.tudominio.com`) y
   asegurate de que apunte al puerto `3000` de la app. Coolify emite el
   certificado HTTPS automáticamente (Let's Encrypt).
7. **Health Check**: ruta **`/healthz`**, puerto `3000`
   (el Dockerfile ya trae `HEALTHCHECK` a `/healthz`; si Coolify pide
   configurarlo en su UI, usá esa ruta).
8. **Deploy**. En los logs deberías ver:
   `[db] PostgreSQL conectado (DATABASE_URL), tablas listas.` y
   `MiraMais escuchando en http://0.0.0.0:3000`.
   La primera vez también siembra categorías/empresas/queimas/precios.
9. Abrí el dominio: el sitio público carga desde la base. Entrá a
   **`https://tudominio.com/admin`** con `ADMIN_USER` / `ADMIN_PASSWORD`
   para gestionar el contenido.

> Si en los logs dice `SIN DATABASE_URL`, la app está en modo memoria:
> revisá que `DATABASE_URL` esté cargada en Coolify y redeployá.

## Desarrollo local

```bash
npm install
node --check server.js

# Sin base de datos (memoria, datos semilla):
ADMIN_PASSWORD=una-clave-de-prueba npm start
# → http://localhost:3000  y  http://localhost:3000/admin

# Con PostgreSQL:
DATABASE_URL=postgresql://usuario:contrasena@host:5432/base \
ADMIN_PASSWORD=una-clave-segura SESSION_SECRET=un-secreto-largo npm start
```

## Notas

- Las reservas del sitio decrementan el stock real en la base; si la API no
  responde, el frontend cae al comportamiento local original (fallback).
- Favoritos y el QR de miembro siguen siendo de demostración, como en el
  HTML original (viven en la memoria del navegador, no en la base).
- **Modo demostración (por defecto activo):** mientras el contenido sea el
  semilla, el sitio muestra un aviso visible en todas las pantallas de que
  empresas, ofertas, precios, tarjeta y perfil son ejemplos, y la política de
  privacidad PT/ES (`/privacidade`) explica qué datos se usan, para qué, qué
  proveedores participan (hosting/Coolify + PostgreSQL, Google Fonts), que no
  hay IA, analytics, cuentas, subidas de archivos, cobro ni renovación
  automática en el sitio. Al cargar contenido real, desmarcar «Modo
  demostración» en Admin → Precios de planes (se guarda en `settings.demo`;
  sin ajuste guardado, la API responde `demo: true`). Antes de salir de demo,
  revisar también la meta description de `public/index.html`.
- Tests: `npm test` (servidor en modo memoria; no toca la base).
- La cuenta regresiva de la queima termina el domingo 23:59, como el original.
