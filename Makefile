GO ?= go
export PATH := $(PATH):/usr/local/go/bin:$(HOME)/go/bin

# Local dev environment defaults (docker-compose.yml services).
export FLOTA_DATABASE_URL ?= postgres://flota:flota@localhost:5432/flota?sslmode=disable
export FLOTA_S3_ENDPOINT ?= http://localhost:9000
export FLOTA_S3_ACCESS_KEY ?= flota-dev
export FLOTA_S3_SECRET_KEY ?= flota-dev-secret
export FLOTA_S3_BUCKET ?= flota
export FLOTA_JWT_SECRET ?= dev-only-secret-change-me

.PHONY: check build vet test up down swag run tools seed

# Local CI entrypoint: everything must pass before a PR is handed over.
check: build vet test swag

# One-time bootstrap on a fresh clone: installs the pinned swag CLI that
# `make check` needs (the go.mod library pin does not put the binary on PATH).
tools:
	go install github.com/swaggo/swag/cmd/swag@v1.16.6

build:
	$(GO) build ./...

vet:
	$(GO) vet ./...

test:
	$(GO) test ./... 

# Regenerate swagger docs (server/docs) from handler annotations.
swag:
	swag fmt --dir server/internal/api && swag init --parseDependency --dir . --generalInfo server/cmd/flota/main.go --output server/docs --outputTypes "go,json,yaml"

# Start the local dev stack (Postgres + RustFS).
up:
	docker compose up -d
	@echo "Postgres on :5432 (flota/flota), RustFS S3 API on :9000"

down:
	docker compose down

run:
	$(GO) run ./server/cmd/flota

# Seed demo data (user, org, app, channel, published release) through the
# public HTTP API of a running stack. Idempotent — a second run reports
# "already seeded". Target the compose stack by default; override with
# `make seed FLOTA_SEED_SERVER=http://localhost:8080` if needed.
seed:
	node scripts/seed.mjs --server ${FLOTA_SEED_SERVER:-http://localhost:8080}
