GO ?= go
export PATH := $(PATH):/usr/local/go/bin:$(HOME)/go/bin

# Local dev environment defaults (docker-compose.yml services).
export FLOTA_DATABASE_URL ?= postgres://flota:flota@localhost:5432/flota?sslmode=disable
export FLOTA_S3_ENDPOINT ?= http://localhost:9000
export FLOTA_S3_ACCESS_KEY ?= flota-dev
export FLOTA_S3_SECRET_KEY ?= flota-dev-secret
export FLOTA_S3_BUCKET ?= flota
export FLOTA_JWT_SECRET ?= dev-only-secret-change-me

.PHONY: check build vet test up down swag run

# Local CI entrypoint: everything must pass before a PR is handed over.
check: build vet test swag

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
