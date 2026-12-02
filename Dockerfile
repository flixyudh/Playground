# syntax=docker/dockerfile:1

# Multi-stage build: one image runs the Go API and serves the built dashboard.
# Stage 1 builds the dashboard (pnpm workspace), stage 2 builds the server,
# stage 3 is the minimal runtime with binary + dashboard dist + migrations.

# --- Stage 1: dashboard build -----------------------------------------------
FROM node:22-alpine AS dashboard

RUN corepack enable

WORKDIR /build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/dashboard/package.json packages/dashboard/
# The dashboard imports nothing from other workspace packages, but pnpm
# install needs every workspace package.json present to resolve the graph.
COPY packages/cli/package.json packages/cli/
COPY packages/ts-sdk/package.json packages/ts-sdk/
RUN pnpm install --frozen-lockfile

COPY packages/dashboard/ packages/dashboard/
RUN pnpm --filter @flota/dashboard build

# --- Stage 2: server build ---------------------------------------------------
FROM golang:1.26-alpine AS server

WORKDIR /build
COPY go.mod go.sum ./
RUN go mod download
COPY server/ server/
RUN CGO_ENABLED=0 go build -o /out/flota-server ./server/cmd/flota

# --- Stage 3: runtime ---------------------------------------------------------
FROM alpine:3.20

RUN apk add --no-cache ca-certificates

# Fixed paths: the migrations dir is baked and set explicitly, so the server
# finds it from any working directory (no relative-path trap in containers).
COPY --from=server /out/flota-server /usr/local/bin/flota-server
COPY --from=dashboard /build/packages/dashboard/dist /srv/flota/dashboard
COPY server/migrations /srv/flota/migrations

ENV FLOTA_MIGRATIONS_DIR=/srv/flota/migrations \
    FLOTA_DASHBOARD_DIR=/srv/flota/dashboard \
    FLOTA_ADDR=:8080

EXPOSE 8080

ENTRYPOINT ["/usr/local/bin/flota-server"]
