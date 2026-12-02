# FLOTA

Monorepo for FLOTA — a control plane for Re.Pack pure-runtime Module Federation: multi-tenant orgs, release lifecycle, device resolve, and analytics.

Surfaces: a Go API (`server/`), a React dashboard (`packages/dashboard`), an interactive CLI (`packages/cli`), and TypeScript + Go SDKs (`packages/ts-sdk`, `packages/go-sdk`).

## Quickstart (Docker)

One command from a fresh clone — API, dashboard, Postgres, and RustFS come up together at **http://localhost:8080**:

```sh
docker compose up -d
```

- Dashboard: http://localhost:8080 (served by the API container)
- API health: http://localhost:8080/healthz
- Swagger: http://localhost:8080/swagger/index.html
- RustFS console: http://localhost:9001

The `flota` storage bucket is provisioned automatically on boot. To load demo data (user, org, app, channel, published release):

```sh
make seed   # idempotent — a second run reports "already seeded"
```

Then log in on the dashboard with `demo@flota.local` / `flota-demo-2026`.

**First user without the seed:** open http://localhost:8080, register, and create an org — you become its owner. Email verification is not required to log in locally; verification links are printed to the server log (`docker compose logs flota`).

Stop with `docker compose down`.

## Quickstart (dev mode, hot reload)

Prerequisites: **Docker** (backing services), **Go 1.26**, **Node ≥ 18**, **pnpm 9.15.9** (`corepack enable`).

```sh
make up                     # Postgres :5432 + RustFS :9000
make tools                  # one-time: installs the pinned swag CLI for make check
make run                    # Go API on :8080 (migrations + bucket provisioning run automatically)

pnpm install               # in a second terminal
pnpm dashboard             # dashboard on :5173, /api proxied to :8080
```

The dashboard on :5173 talks to the API on :8080 through its dev proxy — cookies work same-origin. To serve a production dashboard build from the API instead, build it and point the server at the output:

```sh
pnpm --filter @flota/dashboard build
FLOTA_DASHBOARD_DIR=packages/dashboard/dist make run
```

## CLI

```sh
pnpm build                  # builds the SDK first, then the CLI
node packages/cli/dist/bin/flota.js login
```

`flota login` prompts for the server URL (default `http://localhost:8080`), email, and password. After `pnpm link --global` (or an alias to the path above) the `flota` command is available directly.

## Configuration

Every `FLOTA_*` environment variable, its default, and what it does: see [`.env.example`](.env.example). All defaults are local-dev values; nothing needs to be set for either quickstart.

## Ports

The stack binds host ports **5432** (Postgres), **9000**/9001 (RustFS), **8080** (API), and — in dev mode — **5173** (dashboard). If you already run Postgres or anything on 9000/8080, stop it first or edit the port maps in `docker-compose.yml`.

## Checks

```sh
make tools && make check    # Go build, vet, tests, swagger regeneration
pnpm -r check               # lint, typecheck, tests, build for all JS packages
```

## Notes

- `rustfs/rustfs:latest` is a floating tag; the healthcheck and CORS settings in `docker-compose.yml` are written against the current image.
- Release uploads are presigned PUTs from the browser straight to RustFS on :9000; compose sets `RUSTFS_CORS_ALLOWED_ORIGINS` to allow the dashboard origins.
- This stack targets a developer machine — production deployment, CI, real SMTP, and security hardening are out of scope.
