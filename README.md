# RELAY

Delivery and dispatch platform for Abuja and Lagos: customer ordering, rider dispatch and live tracking. A working local/CI demo, not a deployed service with real users.
Planning documents live in `docs/`. Build follows `docs/implementation-plan-relay.md`, one step at a time.

## Status and limits (read this first)
- **Implemented:** customer web screens (vendors, menu, cart, checkout with map pin, orders, live tracking), a rider screen at `/rider` (go online with real geolocation, current offer, accept/decline, picked up/delivered, backed only by the `/rider` API), a read-only admin operations screen at `/admin` (`GET /admin/orders`, `GET /admin/riders`, ADMIN role only, no contact details and no mutations), Express API with auth, server-side pricing, dispatch offers, Socket.IO updates, Paystack test-mode code, migrations, seed, Docker, and CI.
- **Not implemented:** admin management actions. The admin view is read-only on purpose (no status overrides, refunds, vendor/rider management or manual dispatch; admins also get the Socket.IO feed, single-order reads, and the development-only `/dev/live` page). Its SQL is covered by a CI integration test that needs the migrated test database; locally only the unit gate/mapping tests ran. Also missing: the planned cinematic landing page (the home screen is deliberately simple), Playwright E2E (`apps/web/e2e/customer-flow.py` is a manual browser script), and a public deployment.
- **Not verified against real services:** real Paystack checkout (tests use a fake client; test-mode keys only outside production), production hosting, real riders/customers, map-tile terms at real traffic levels, and a web Content-Security-Policy (baseline security headers are set; CSP needs testing against a real deployment).
- **Demo data only:** the seed creates demo accounts and vendors for local use. Never reuse seeded credentials or CI values anywhere real.

## Architecture
Next.js web (`apps/web`) -> REST + Socket.IO -> Express API (`apps/api`) -> PostgreSQL (Kysely, SQL migrations in `apps/api/db/migrations`). Shared Zod schemas/types live in `packages/shared`, so client and server validate the same shapes. Money is integer kobo and totals are computed on the server. Auth is a short-lived access token in memory plus an HttpOnly refresh cookie; role checks (CUSTOMER/RIDER/ADMIN) are enforced per route, CORS is pinned to `WEB_ORIGIN`, cookie endpoints reject foreign browser origins, and the Paystack webhook verifies its HMAC signature and exact amount before an order is treated as paid.

## Layout
- `apps/web`: Next.js frontend
- `apps/api`: Express API with Socket.IO live updates, PostgreSQL via Kysely
- `packages/shared`: shared types and Zod schemas

## Run
```bash
cp .env.example .env
npm install
npm run dev   # web on :3000, api on :4000
```
## Docker
```bash
docker compose up --build   # Postgres on :5432, API on :4000
```

## Web app (customer and rider screens)
`apps/web` is a Next.js app: vendors, menu, cart, checkout with a map pin, sign in, my orders, live order tracking, and `/rider` for rider accounts (register with account type Rider, or use a seeded rider). The rider screen polls the offer/current-order endpoints, so it works even if the socket drops; it needs real browser geolocation to go online and never invents a position.
- It talks to the API at `NEXT_PUBLIC_API_URL` (default `http://localhost:4000`). Next reads this from `apps/web/.env.local`, not from the root `.env`. It is baked in at build time, so rebuild after changing it.
- Set the API's `WEB_ORIGIN` to the web app's address (default `http://localhost:3000`) so sign-in cookies and live updates are allowed.
- Map tiles come from CARTO's free dark basemap (OpenStreetMap data). That is fine for development; check CARTO's and OpenStreetMap's usage terms, or use a paid tile provider, before real traffic.
- Fonts (Anton, Inter, Playfair Display) load from Google Fonts at runtime and fall back to system fonts.
- `npm test -w @relay/web` runs the unit tests. `apps/web/e2e/customer-flow.py` is a manual browser test of the whole journey.

## Secrets
Generate both JWT secrets and put them in `.env`:
```bash
openssl rand -hex 32   # run twice: JWT_SECRET and JWT_REFRESH_SECRET
```

## Auth
`POST /auth/register` (CUSTOMER or RIDER only), `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me`.
Admin accounts are never created through the API; the seed creates `admin@relay.demo`.

## Orders and vendors
`GET /vendors`, `GET /vendors/:id/items` (public); `POST /orders/quote`, `POST /orders`, `GET /orders/mine`, `GET /orders/:id` (customer). Prices, delivery fee and totals are always computed on the server.

## Payments (Paystack, test mode)
1. Put your **test** secret key in `.env` as `PAYSTACK_SECRET_KEY` (the API refuses live keys outside production).
2. `POST /orders` creates the order and returns `payment.authorizationUrl`; send the customer there. If Paystack is unreachable, `payment` is `null` and `POST /orders/:id/pay` retries.
3. Paystack calls `POST /payments/webhook` when a payment succeeds. In the Paystack dashboard set the test webhook URL to `https://<your-api-host>/payments/webhook`. To try it locally, expose port 4000 with a tunnel (for example `cloudflared tunnel --url http://localhost:4000` or ngrok) and use that URL.
4. If the webhook is late, the web app can call `GET /payments/verify/:reference`.

Paystack test cards are listed in Paystack's docs. Payments are only trusted after the webhook signature and exact amount are verified.

## Live updates (Socket.IO)
The API serves Socket.IO on the same port. Connect with `io(API_URL, { auth: { token: <access token> } })`; the connection is closed when the access token expires, so reconnect with a fresh one.
- Customers receive `order:status` and `rider:location` (position only, never who the rider is) for their own open orders.
- Riders receive `offer:new` and `order:status` for their own offers and assigned order, and can send `rider:location` `{lat, lng}`.
- Admins receive every `order:status`, every `rider:location` (with the rider id), and `admin:alert`.
- `order:subscribe` `{orderId}` joins an order's room if the caller is allowed to see it. Nobody can join a room by name.

### Try it
```bash
npm run dev                                          # API on :4000
npm run sim -w @relay/api -- --riders 3 --auto       # fake riders that accept offers and deliver
npm run demo:order -w @relay/api                     # places and "pays" an order, prints the live updates
```
Open `http://localhost:4000/dev/live` to watch the riders move on a simple map (development only; log in with the seeded admin). Both scripts use the seeded demo accounts, so run `npm run db:seed -w @relay/api` first.

## Dispatch
When an order is paid it is offered to the nearest eligible rider for 30 seconds. An offer that is declined or expires, or a moment with no rider available, counts as a failed round; after 3 failed rounds the order is flagged for an admin (`orders.dispatch_alerted_at`) and automatic offers stop. See the DISPATCH_* settings in `.env.example`. Set `DISPATCH_ENABLED=false` to turn it off.

## Rider API
All under `/rider`, RIDER role only: `POST /online` (with `{lat, lng}`), `POST /offline`, `POST /location`, `GET /offers/current`, `POST /offers/:id/accept`, `POST /offers/:id/decline`, `GET /orders/current`, `POST /orders/:id/status` (`{status: "PICKED_UP" | "DELIVERED"}`). Accepting is race-safe: of any number of simultaneous accepts, exactly one wins.

## Admin API (read-only)
ADMIN role only: `GET /admin/orders?status=<OrderStatus>&limit=1..100` (latest first, includes dispatch attempts/alert, no email/phone/password) and `GET /admin/riders` (presence; a position never sent stays null). The web screen is `/admin`. Admin accounts are still seed/operator only.

## Order status changes
All status changes go through `transitionOrder` in `apps/api/src/orders/transitions.ts`; the allowed transitions are listed in `docs/trd-relay.md`. Never update `orders.status` directly.

## Tests
```bash
npm test -w @relay/api   # needs a migrated database in DATABASE_URL
```
Use a database just for tests (for example a second Docker database): the dispatch tests take every rider offline, so they would disturb a running demo.

## Database
```bash
docker compose up -d db
cp .env.example .env
npm run db:migrate -w @relay/api    # apply all migrations
npm run db:seed -w @relay/api       # demo data (password: relay-demo-123)
npm run db:check -w @relay/api      # verify integrity rules
npm run db:rollback -w @relay/api   # undo the latest migration
```

## Checks (same as CI)
```bash
npm run lint && npm run build && npm run typecheck
```

API health check: `GET http://localhost:4000/health`
