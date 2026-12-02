# FLOTA

FLOTA is a control plane for [Re.Pack](https://re-pack.com) pure-runtime Module Federation: it lets a team manage multi-tenant organizations, apps, and release channels; publish versioned JS bundles and federation assets to an S3-compatible object store; resolve the right release for each device (with staged rollouts, lineage, and environments); and analyze resolve and download activity.

Surfaces:

| Surface | What it is |
|---|---|
| **Go API** (`server/`) | Gin HTTP API — `/api/v1` (dashboard + CLI), `/device/v1` (devices), `/swagger`, `/healthz` |
| **Dashboard** (`packages/dashboard`) | React + Rsbuild admin UI, served same-origin by the API in production |
| **TypeScript SDK** (`packages/ts-sdk`) | `@flota/sdk` — resolve + bundle fetch + analytics for React Native hosts |
| **Go SDK** (`packages/go-sdk`) | `flota-sdk` — the same client surface for Go-based hosts |
| **CLI** (`packages/cli`) | Interactive `flota` command — orgs, apps, releases, channels, tokens |
| **Docs** (`packages/docs`) | Docusaurus documentation site — getting started, tutorial, guides, full reference (`pnpm --filter docs build`) |

## Architecture

```
                       ┌────────────────────────────────────────────┐
                       │                 FLOTA API                  │
  Dashboard ──/api/v1──┤  auth · orgs · apps · releases · channels  │
  CLI ───────/api/v1──┤  analytics · environments · promote        │
  Devices ─/device/v1──┤                                            │
  RN host (TS/Go SDK) ─┘        │               │                  │
                                ▼               ▼                  │
                          ┌──────────┐   ┌────────────┐             │
                          │ Postgres │   │   RustFS   │             │
                          │ (SQL +   │   │ (S3 API —  │             │
                          │ migrate) │   │  bundles)  │             │
                          └──────────┘   └────────────┘             │
                                                                    │
        Swagger UI ──/swagger──── FLOTA API (when docs are mounted) │
```

- **Postgres** holds all platform data; versioned SQL migrations in `server/migrations` are applied automatically on boot.
- **RustFS** (S3-compatible) stores release artifacts; the `flota` bucket is provisioned automatically on boot. Browsers upload release files with presigned PUTs straight to RustFS.
- **The API** wires everything: cookie-session auth for humans, per-app-key auth for devices.

## Monorepo map

```
.
├── server/               Go module "flota" — the API
│   ├── cmd/flota/        entry point
│   ├── internal/         api (router/handlers), auth, domain (GORM + migrations),
│   │                     analytics, mailer, storage (S3)
│   ├── docs/             generated Swagger docs (do not edit by hand)
│   └── migrations/       versioned SQL migrations
├── packages/
│   ├── ts-sdk/           @flota/sdk — TypeScript SDK (workspace package)
│   ├── go-sdk/           flota-sdk  — Go SDK (separate Go 1.23 module)
│   ├── dashboard/        React dashboard (Rsbuild, strict TS)
│   └── cli/              interactive CLI (commander + prompts)
├── scripts/seed.mjs      demo-data seeder (idempotent)
├── docker-compose.yml    full local stack
├── Dockerfile            multi-stage build (dashboard → API image)
└── package.json          pnpm workspace front door + go:* scripts
```

## Documentation

The full documentation site (getting started, end-to-end tutorial, demo walkthrough, guides, and API/SDK/CLI reference) lives in [`packages/docs`](packages/docs) — a Docusaurus 3 site with local search. Build and preview it:

```sh
pnpm --filter docs build
pnpm --filter docs serve   # serves the built site
```

## Prerequisites

- **Docker** (with Compose v2) — for the quickstart and backing services
- **Go 1.26** — for the API and the Go SDK (`go.mod` pins the version)
- **Node ≥ 18** and **pnpm 9.15.9** (`corepack enable` picks the pinned version from `packageManager`)
- **swag CLI v1.16.6** — one-time, only needed for `pnpm go:swag`:
  ```sh
  go install github.com/swaggo/swag/cmd/swag@v1.16.6
  ```
  (the `go.mod` library pin does not put the binary on `PATH`)

## Quickstart (Docker)

One command from a fresh clone — API, dashboard, Postgres, and RustFS come up together at **http://localhost:8080**:

```sh
docker compose up -d
```

- Dashboard: http://localhost:8080 (served by the API container)
- API health: http://localhost:8080/healthz
- Swagger UI: http://localhost:8080/swagger/index.html
- RustFS console: http://localhost:9001

The `flota` storage bucket is provisioned automatically on boot. To load demo data (user, org, app, channel, published release):

```sh
pnpm seed   # idempotent — a second run reports "already seeded"
```

Then log in on the dashboard with `demo@flota.local` / `flota-demo-2026`.

**First user without the seed:** open http://localhost:8080, register, and create an org — you become its owner. Email verification is not required to log in locally; verification links are printed to the server log (`docker compose logs flota`).

Stop with `docker compose down`.

## Quickstart (host run, hot reload)

Prerequisites as above (Docker for backing services, plus Go, Node, pnpm). Host-run steps lead with environment setup: every `FLOTA_*` default is already built in, but copying the example makes them visible and editable.

```sh
cp .env.example .env        # env setup first — every default is a working local value
docker compose up -d postgres rustfs   # backing services only

# one-time: install the pinned swag CLI (see Prerequisites)
go install github.com/swaggo/swag/cmd/swag@v1.16.6

pnpm install
pnpm go:run                 # Go API on :8080 (migrations + bucket provisioning run automatically)

pnpm dashboard              # in a second terminal — dashboard on :5173, /api proxied to :8080
```

The dashboard on :5173 talks to the API on :8080 through its dev proxy — cookies work same-origin. To serve a production dashboard build from the API instead, build it and point the server at the output:

```sh
pnpm --filter @flota/dashboard build
FLOTA_DASHBOARD_DIR=packages/dashboard/dist pnpm go:run
```

## Environment variables

Every `FLOTA_*` variable. Defaults are local-dev values; nothing needs to be set for either quickstart. Copy [.env.example](.env.example) to `.env` to override.

| Variable | Default (dev) | Purpose |
|---|---|---|
| `FLOTA_DATABASE_URL` | `postgres://flota:flota@localhost:5432/flota?sslmode=disable` | Postgres DSN; compose wires the flota service to `postgres:5432` automatically |
| `FLOTA_MIGRATIONS_DIR` | `server/migrations` | directory of versioned SQL migrations (applied automatically on boot); the Docker image bakes in its own path |
| `FLOTA_ADDR` | `:8080` | HTTP listen address |
| `FLOTA_S3_ENDPOINT` | `http://localhost:9000` | RustFS (S3 API) endpoint |
| `FLOTA_S3_ACCESS_KEY` | `flota-dev` | S3 access key (must match the `rustfs` compose service) |
| `FLOTA_S3_SECRET_KEY` | `flota-dev-secret` | S3 secret key |
| `FLOTA_S3_BUCKET` | `flota` | bucket name; created automatically on boot if missing |
| `FLOTA_JWT_SECRET` | `dev-only-secret-change-me` | session JWT signing key — dev-only default; change for anything shared |
| `FLOTA_ENV` | `dev` | deployment environment; `production` refuses the dev-default, empty, or <32-char JWT secret at boot |
| `FLOTA_RATE_AUTH_PER_MIN` | `30` | token-bucket rate limit per client IP on `/api/v1/auth/*` (requests/min); `0` disables |
| `FLOTA_RATE_DEVICE_PER_MIN` | `120` | token-bucket rate limit per app key on `/device/v1/*` (requests/min); `0` disables |
| `FLOTA_ENABLE_SWAGGER` | *(empty)* | mount `/swagger` (OpenAPI docs + UI) only when `true`; production deployments leave it unset |
| `FLOTA_BASE_URL` | `http://localhost:8080` | absolute base URL used to build emailed links (verification, password reset) |
| `FLOTA_COOKIE_SECURE` | `false` | cookie `Secure` flag; keep false for plain-http localhost, enable behind TLS |
| `FLOTA_SESSION_DAYS` | `30` | refresh/session lifetime in days |
| `FLOTA_RESOLVE_CACHE_SEC` | `60` | device-resolve cache max-age in seconds |
| `FLOTA_SMTP_HOST` | *(empty)* | SMTP host; when empty the mailer uses a log transport and prints verification links to the server log |
| `FLOTA_SMTP_PORT` | `587` | SMTP port |
| `FLOTA_SMTP_USER` | *(empty)* | SMTP username |
| `FLOTA_SMTP_PASSWORD` | *(empty)* | SMTP password |
| `FLOTA_SMTP_FROM` | *(empty)* | From address for outgoing email |
| `FLOTA_DASHBOARD_DIR` | *(unset)* | directory of a built dashboard (`rsbuild dist/`) to serve same-origin at `/`; unset = API-only. The dev workflow (`pnpm dashboard` on :5173) does not need it |
| `FLOTA_SEED_SERVER` | `http://localhost:8080` | (`scripts/seed.mjs` only) target server for the seeder; also `FLOTA_SEED_EMAIL` / `FLOTA_SEED_PASSWORD` |
| `FLOTA_TEST_S3_ENDPOINT` | *(unset)* | (`go test` only) when set, storage tests run against a real S3 endpoint instead of skipping |

## Checks

One gate covers everything (JS packages, then Go build + vet + tests + swagger regeneration):

```sh
pnpm check
```

Individual pieces:

```sh
pnpm -r check        # lint, typecheck, tests, build for all JS packages
pnpm go:build        # go build ./...
pnpm go:vet          # go vet ./...
pnpm go:test         # go test ./...
pnpm go:swag         # regenerate Swagger docs from handler annotations
pnpm go:check        # go:build + go:vet + go:test + go:swag
```

`pnpm go:swag` output is deterministic: after regeneration, `git diff server/docs` stays clean. Committing stale docs fails review.

> Note: `pnpm -r check` runs the CLI's typecheck, which needs `@flota/sdk` build output. On a truly fresh clone run `pnpm --filter @flota/sdk build` once first (fresh clones have no `dist/` yet) — see troubleshooting.

## SDKs

### TypeScript (`@flota/sdk`, packages/ts-sdk)

```ts
import { DeviceClient } from '@flota/sdk';

const client = new DeviceClient({
  baseUrl: 'http://localhost:8080',
  appKey: '<device key>',      // X-FloTA-App-Key
  appSlug: 'demo-app',
});

const resolve = await client.resolve({ channel: 'production' });
// → which release this device should load (with cache + offline fallback)
```

Build and test:

```sh
pnpm --filter @flota/sdk build
pnpm --filter @flota/sdk check
```

### Go (`flota-sdk`, packages/go-sdk)

```go
import sdk "flota-sdk"

client, err := sdk.NewClient(sdk.ClientOptions{
    BaseURL:   "http://localhost:8080", // empty = DefaultBaseURL
    DeviceKey: "<device key>",          // X-FloTA-App-Key; or APIToken for server-side calls
})
// client.Resolve(ctx, sdk.ResolveOptions{...}), client.FetchBundle(ctx, url, wantSHA), sdk.NewReporter(client, ...)
```

Separate Go module (Go 1.23): build and test it in place — `cd packages/go-sdk && go build ./... && go test ./...`.

### CLI (packages/cli)

```sh
pnpm build                  # builds the SDK first, then the CLI
node packages/cli/dist/bin/flota.js login
```

`flota login` prompts for the server URL (default `http://localhost:8080`), email, and password. After `pnpm link --global` (or an alias to the path above) the `flota` command is available directly. Command groups: `org` (list/create/switch, members, invitations), `app` (list/register/device-key), `token` (create/revoke/list), `releases` (list/show/publish/promote/watch), `analytics`.

## Deployment

FLOTA targets a single VM running Docker Compose behind [Caddy](https://caddyserver.com) (automatic HTTPS). The production stack, environment template, and step-by-step deployment guide live in [`deploy/`](deploy/README.md) — prerequisites, DNS, one-command bring-up, first-boot verification, SMTP wiring, backups, and upgrades.

## Troubleshooting

- **`pnpm check` fails in `packages/cli` with "Cannot find module '@flota/sdk'"** — the CLI typechecks against the SDK's build output. Run `pnpm --filter @flota/sdk build` once (a fresh clone has no `dist/` yet), then re-run.
- **`pnpm go:swag` reports `swag: command not found`** — install the pinned CLI: `go install github.com/swaggo/swag/cmd/swag@v1.16.6` (see Prerequisites).
- **`pnpm go:swag` reports `go: executable file not found in $PATH`** — `swag` shells out to `go`; make sure `go` is on your `PATH` (or prepend it: `PATH="$(go env GOROOT)/bin:$PATH" pnpm go:swag`).
- **Port already allocated** — the stack binds 5432 (Postgres), 9000/9001 (RustFS), 8080 (API), and — in dev mode — 5173 (dashboard). Stop the conflicting service or edit the port maps in `docker-compose.yml`.
- **`pnpm seed` says "cannot reach http://localhost:8080"** — the stack is not up yet: `docker compose up -d` and wait for `/healthz` to return 200.
- **Login fails with the demo credentials** — run `pnpm seed` against the running stack first; it creates `demo@flota.local` / `flota-demo-2026` idempotently.
- **Verification email never arrives** — no SMTP provider is wired by default; the mailer logs links instead. Check `docker compose logs flota` for the printed link.

## Notes

- `rustfs/rustfs:latest` in the dev compose is a floating tag; the healthcheck and CORS settings in `docker-compose.yml` are written against the current image. The production stack pins it.
- Release uploads are presigned PUTs from the browser straight to RustFS on :9000; compose sets `RUSTFS_CORS_ALLOWED_ORIGINS` to allow the dashboard origins.
