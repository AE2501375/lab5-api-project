# FixMyUnit – Backend API (Milestone 4)

Node.js + Express 5 + MySQL 8 REST API for FixMyUnit, a building maintenance tracker.
Residents report repairs; the building manager (admin) tracks them through to completion.

## Quick start

```bash
npm install
cp .env.example .env          # then edit DB_* and ADMIN_*
npm run keys                  # paste JWT_SECRET and DATA_ENCRYPTION_KEY into .env
npm run db:setup              # creates the database, tables, triggers, admin + demo data
npm start                     # http://localhost:5000
```

The website lives in the separate `fixmyunit-frontend` repository. Clone it next to this folder
(`../fixmyunit-frontend`) and the same server shows it at `http://localhost:5000`, so the API,
the pages and the WebSocket share one origin. Without it, only `/api` and `/ws` are served.

Optional local HTTPS: `sh scripts/generate-cert.sh`, then set `TLS_KEY_PATH=certs/localhost-key.pem`
and `TLS_CERT_PATH=certs/localhost.pem` in `.env`. With HTTPS on, cookies get the `Secure` flag and
the WebSocket becomes `wss://`.

Tests (**reset the database in `DB_NAME`**, so point it at a test database):

```bash
npm test                      # 36 end-to-end tests: auth, JWT revocation, UC-1, UC-2, WebSocket, admin, security
```

Postman: import `postman/FixMyUnit.postman_collection.json`, set `adminPassword`, run top to bottom
on a fresh database (`npm run db:reset`).

## Third-party packages

Only packages from the course lab environment are used.

| Package | Used for |
|---|---|
| express | HTTP server and routing |
| mysql2 | MySQL driver (parameterised queries, transactions) |
| bcrypt | password hashing |
| jsonwebtoken | signs and checks the login token |
| cookie-parser | reads the login cookie |
| express-rate-limit | login, sign-up and general rate limits |
| cors | allow-list of frontend origins with credentials |
| dotenv | loads settings and secrets from `.env` |

Security headers, the WebSocket server (RFC 6455 handshake and frames, `utils/websocket.js`),
input validation and AES-256-GCM encryption are written by hand with Node's built-in modules.

## Architecture (layered MVC + repository)

```
request ─► app.js (security headers, CORS, JSON limit, cookies, CSRF guard, rate limit)
        ─► routes/index.js        middleware chain per route
        ─► middlewares/           requireAuth (401) → requireRole (403) → validate (400)
        ─► controllers/           HTTP in/out only
        ─► services/              business rules, transactions, auth logging, WebSocket push
        ─► repositories/          the only SQL (parameterised ? placeholders)
        ─► MySQL (config/db.js)
```

| Folder | Purpose |
|---|---|
| `config/` | env validation and MySQL pool |
| `database/` | `schema.sql`, `setup.js` (create + seed), `least_privilege.sql` |
| `middlewares/` | `auth.js`, `security.js` (rate limits, CSRF), `securityHeaders.js`, `validate.js`, `errorHandler.js` |
| `services/` | `authService`, `sessionService`, `requestService` (UC-1, UC-2), `buildingService`, `authLogger`, `notifier` (WebSocket) |
| `repositories/` | `userRepository`, `sessionRepository`, `requestRepository`, `buildingRepository`, `authEventRepository` |
| `utils/` | bcrypt `password.js`, `token.js` (JWT), `cookie.js`, `websocket.js`, AES-256-GCM `crypto.js`, `validators.js`, `mappers.js`, `AppError.js` |
| `validation/schemas.js` | whitelist schema for every endpoint |

## Endpoints

| Method | Path | Access |
|---|---|---|
| POST | /api/auth/signup | public (10/h per IP) |
| POST | /api/auth/login | public (5/min per IP, account lockout) |
| POST | /api/auth/logout | logged in |
| GET/PATCH | /api/users/me | logged in (view / rename) |
| POST | /api/users/me/password | logged in (logs out other devices) |
| GET/PUT | /api/preferences | public (theme, status filter, last visit cookie) |
| POST | /api/requests | resident (**UC-1**) |
| GET | /api/requests | resident (own) / admin (all, filters) |
| GET | /api/requests/:id | owner / admin |
| PATCH | /api/requests/:id | owner, Open only |
| PUT | /api/requests/:id/photo | owner, Open only; JSON `{"data":"<base64 PNG/JPEG, max 2 MB>"}` |
| GET | /api/requests/:id/photo | owner / admin |
| POST | /api/requests/:id/cancel | owner, Open only |
| PATCH | /api/requests/:id/status | admin (**UC-2**) |
| PUT | /api/requests/:id/technician | admin |
| GET | /api/requests/:id/activity | admin |
| GET | /api/notifications | resident |
| PATCH | /api/notifications/:id/read | resident (own) |
| POST | /api/notifications/read-all | resident |
| GET/POST | /api/units | admin |
| PATCH/DELETE | /api/units/:id | admin (delete is soft; 409 if residents or open requests) |
| GET | /api/residents | admin |
| PATCH/DELETE | /api/residents/:id | admin (soft delete, logs the resident out) |
| PUT | /api/residents/:id/unit | admin |
| GET/POST | /api/technicians | admin |
| PATCH | /api/technicians/:id | admin (edit, deactivate) |
| GET | /api/admin/auth-events | admin (security log) |

WebSocket: `ws://host:5000/ws` (`wss://` with HTTPS). Needs the login cookie; the server sends `{"event":"notification:new","data":{...}}` only to the owner's sockets.

## Docker (cloud-ready)

`docker compose up --build` starts MySQL and the app in two containers (needs the `.env` file and the frontend folder next to the backend folder). The same image runs on any cloud container service; set the environment variables there instead of using `.env`, and set `COOKIE_SECURE=true` and `TRUST_PROXY=1` behind a load balancer. The container runs in production mode, so the login cookie is always Secure: use it behind HTTPS. For local work on http://localhost use `npm start` instead. Open the website from the backend address (port 5000), because photos need the cookie and are not shown when the pages are served from another port.

## Backups and audits

- `npm run backup` writes a dated SQL dump of the database to `backups/` (needs `mysqldump`; the folder is git-ignored). Run it daily and copy the file off the machine.
- `npm run audit` checks the production packages for known vulnerabilities. Run it before every release.

## Security summary

- **Passwords**: bcrypt (cost 12), random salt per hash, rehash on login if the cost is raised; policy 12-72 characters (bcrypt reads 72 bytes) with a letter and a digit, plus a common-password block list and a check against the email name.
- **Login token**: a JWT (HS256, 30 min) in the `fmu.token` cookie. It holds only a random session id and the user id. Every token must match a row in the `sessions` table, so logout, password change, account deletion or an idle/8 h timeout revoke it at once. The cookie has `HttpOnly`, `SameSite=Lax`, `Secure` (HTTPS/production), `Path=/` and an expiry; a new session id is created on every login.
- **Preferences cookie**: `fmu.prefs` (HttpOnly, SameSite=Lax, 180 days) stores the theme, last status filter and last visit time. Nothing sensitive.
- **Authorisation**: the role is re-read from the database on every request. Residents get 404 for other residents' requests. Server-controlled fields (role, status, residentId, unitId) are never taken from the body.
- **Logging**: append-only `auth_events` table (protected by triggers) records signup, login success/failure (with a reason), lockout, logout, session expiry, access denied and rate limiting, with IP, user agent, route and millisecond UTC timestamp. Passwords and tokens are never logged.
- **Brute force**: login is limited to 5 per IP per minute (429), and an account locks for 15 min after 5 failures. Unknown emails still run bcrypt against a dummy hash, so response time does not reveal which emails exist.
- **Data at rest**: technician phone numbers are AES-256-GCM encrypted. The key is held in `.env`, never in the database. `least_privilege.sql` creates a DB account without DROP/ALTER rights.
- **Input**: whitelist validation on body, query and params; parameterised SQL everywhere; LIKE wildcards are escaped; JSON body limited to 20 kB; Content-Type is enforced.
- **Transport/headers**: optional HTTPS (TLS 1.2+) with HSTS; hand-written Content-Security-Policy, nosniff, frame and referrer headers; WebSocket upgrades check the cookie and the Origin; `Cache-Control: no-store` on API responses; generic 500 responses (no stack traces).
