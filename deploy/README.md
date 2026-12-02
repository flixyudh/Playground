# Deploying FLOTA — single VM, Docker Compose + Caddy

This directory holds the production stack: [`docker-compose.prod.yml`](docker-compose.prod.yml), [`Caddyfile`](Caddyfile), and [`.env.production.example`](.env.production.example). The target is one VM running Docker Compose, with Caddy terminating TLS and proxying to the API, which reaches Postgres and RustFS over a private Docker network.

```
Internet / devices
        │
   Caddy :443 (TLS, HTTP/3)          s3.$FLOTA_DOMAIN (TLS)      ← both hostnames served by
        │ reverse_proxy              │ reverse_proxy                the same Caddy container
        ▼                            ▼
   flota :8080 ──────────── backend network (internal: true) ──── postgres :5432
   (build: ./Dockerfile)    (no published ports, no egress)  ──── rustfs :9000
```

Only Caddy publishes ports (80/443, TCP and 443/UDP for HTTP/3). Postgres and RustFS live on an `internal: true` network: unreachable from the internet and unable to call out. **One deliberate addition to the pure-internal topology:** RustFS's S3 API is also proxied by Caddy at `s3.$FLOTA_DOMAIN`. Release uploads are presigned PUTs (and downloads presigned GETs) executed by browsers, the CLI, and devices directly against `FLOTA_S3_ENDPOINT` — the server signs path-style URLs against that single endpoint (`storage.Client` uses `UsePathStyle: true`, and there is no separate signing endpoint), so the URL clients use must be publicly reachable. The console port (9001) is not proxied; S3 access is signature-authenticated.

## 1. Prerequisites

- One VM (2 vCPU / 2 GB RAM is comfortable for a starter) with Docker Engine + the Compose plugin (`docker compose version` works).
- Ports 80 and 443 open in the VM firewall/security group.
- A git checkout of this repo at the commit you intend to run.
- Optional: `openssl` for generating secrets (`apt install openssl` / preinstalled on most images).

## 2. DNS

Create two DNS **A records** pointing at the VM's public IPv4 address:

| Hostname | Value |
|---|---|
| `flota.example.com` (your `FLOTA_DOMAIN`) | VM IP |
| `s3.flota.example.com` | VM IP |

Caddy obtains Let's Encrypt certificates for both automatically at first start; DNS must be resolvable before bring-up or issuance fails (retry by restarting Caddy once records propagate).

## 3. Configure and bring up

```sh
cd deploy/
cp .env.production.example .env   # then fill every required value — see the
                                  # generation one-liners in comments (chmod 600 .env)
docker compose -f docker-compose.prod.yml up -d
```

That is the whole bring-up: `flota` is built from the repo's multi-stage `Dockerfile` (dashboard + server baked into one image), migrations run automatically on boot, and the bucket is created idempotently if missing. If you want an ACME contact email, add `email you@example.com` to the empty global block in the `Caddyfile` first.

To seed demo data (optional): run `pnpm seed --server https://$FLOTA_DOMAIN` from a machine with the repo checked out (the production image has no seeder inside it).

## 4. First-boot verification (rehearsal checklist)

Run these in order; do not hand the deployment over until all pass:

1. `docker compose -f docker-compose.prod.yml ps` — all four services `Up (healthy)`.
2. `docker compose -f docker-compose.prod.yml logs flota | head` — no `config:` fatal; the server logs `FLOTA API listening on :8080`. A weak/missing `FLOTA_JWT_SECRET` aborts here with an explicit message (PR #24 policy).
3. `curl -fsS https://$FLOTA_DOMAIN/healthz` — 200.
4. `curl -fsSI https://$FLOTA_DOMAIN/swagger/index.html` — **404** (swagger is not mounted; production compose omits `FLOTA_ENABLE_SWAGGER`).
5. `curl -sI https://$FLOTA_DOMAIN/ | grep -iE 'strict-transport|x-frame|x-content'` — HSTS present (Caddy) plus `X-Frame-Options`, `X-Content-Type-Options` (API middleware).
6. `docker compose -f docker-compose.prod.yml port postgres 5432` — errors ("is not running"); likewise `rustfs 9000`. Only Caddy publishes ports.
7. End-to-end upload: log into the dashboard at `https://$FLOTA_DOMAIN`, publish a release draft, upload a bundle, and resolve it from the CLI (`flota login` → `flota releases ...`). This exercises the `s3.` hostname, CORS, and presigned PUTs.
8. `curl -s https://$FLOTA_DOMAIN/api/v1/auth/login -d '{}' -H 'Content-Type: application/json' -o /dev/null -w '%{http_code}\n'` — 400/401, not 5xx (rate limiter and routes healthy).

> **Validation status of this checklist:** the stack was validated statically (compose-schema review) — the build sandbox has no Docker daemon, so `docker compose config` could not be executed; this rehearsal on the real VM is the first live run. If step 1–3 fail, check `docker compose logs caddy` first (usually DNS not propagated or ports blocked).

## 5. SMTP wiring

No code is involved: set `FLOTA_SMTP_HOST`/`PORT`/`USER`/`PASSWORD`/`FROM` in `deploy/.env`, add the same keys to the `flota` service's `environment:` block in `docker-compose.prod.yml`, and `docker compose -f docker-compose.prod.yml up -d flota` to recreate. Until then, verification links print to the flota logs.

## 6. Backups

Postgres (logical dump, cron nightly at 03:00 UTC):

```sh
# /etc/cron.d/flota-backup
0 3 * * * root docker compose -f /opt/flota/deploy/docker-compose.prod.yml exec -T postgres pg_dump -U flota flota | gzip > /var/backups/flota/pg-$(date -u +\%F).sql.gz && find /var/backups/flota -name 'pg-*.sql.gz' -mtime 14 -delete
```

Restore: `gunzip -c pg-YYYY-MM-DD.sql.gz | docker compose -f docker-compose.prod.yml exec -T postgres psql -U flota flota` (into a stopped `flota` service to avoid concurrent writes; migrations are idempotent and re-run on boot).

RustFS (volume snapshot of `flota_rustfsdata` — the project name prefix comes from `name: flota` in the compose file; confirm with `docker volume ls`):

```sh
docker run --rm -v flota_rustfsdata:/data:ro -v /var/backups/flota:/backup alpine \
  tar czf /backup/rustfs-$(date -u +%F).tgz -C /data .
```

Restore: stop `rustfs`, empty the volume (`docker run --rm -v flota_rustfsdata:/data alpine sh -c 'rm -rf /data/*'`), then untar the snapshot back into it and start `rustfs` again. Test both restores on a scratch VM once before you rely on them.

## 7. Upgrades

```sh
cd /opt/flota                       # the checkout
git fetch origin && git checkout <tag-or-commit>
git rebase/verify against the deployed commit's expectations in deploy/
cd deploy
docker compose -f docker-compose.prod.yml build flota
docker compose -f docker-compose.prod.yml up -d
docker compose -f docker-compose.prod.yml logs -f flota   # watch migrations + boot policy
curl -fsS https://$FLOTA_DOMAIN/healthz
```

Migrations apply on boot and are forward-only — read the migration notes for the new commit before upgrading. Rollback: `git checkout` the previous commit and repeat `build && up -d`; if the new migration is incompatible with the old server, restore the Postgres snapshot instead.
