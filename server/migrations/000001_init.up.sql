-- FLOTA initial schema. UUIDv7 primary keys are minted application-side
-- (google/uuid NewV7); created_at/updated_at on every tenant-owned table.

CREATE TABLE users (
    id                uuid PRIMARY KEY,
    email             text NOT NULL UNIQUE,
    name              text NOT NULL DEFAULT '',
    password_hash     text NOT NULL,
    email_verified_at timestamptz,
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE organizations (
    id         uuid PRIMARY KEY,
    name       text NOT NULL,
    slug       text NOT NULL UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE memberships (
    id         uuid PRIMARY KEY,
    org_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role       text NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (org_id, user_id)
);

CREATE TABLE invitations (
    id          uuid PRIMARY KEY,
    org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    email       text NOT NULL,
    role        text NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
    token_hash  text NOT NULL UNIQUE,
    invited_by  uuid NOT NULL REFERENCES users(id),
    expires_at  timestamptz NOT NULL,
    accepted_at timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE email_verifications (
    id          uuid PRIMARY KEY,
    user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash  text NOT NULL UNIQUE,
    expires_at  timestamptz NOT NULL,
    verified_at timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE password_resets (
    id         uuid PRIMARY KEY,
    user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash text NOT NULL UNIQUE,
    expires_at timestamptz NOT NULL,
    used_at    timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
    id                 uuid PRIMARY KEY,
    user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    refresh_token_hash text NOT NULL UNIQUE,
    user_agent         text NOT NULL DEFAULT '',
    ip                 text NOT NULL DEFAULT '',
    expires_at         timestamptz NOT NULL,
    revoked_at         timestamptz,
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE api_tokens (
    id           uuid PRIMARY KEY,
    user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    org_id       uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name         text NOT NULL,
    token_hash   text NOT NULL UNIQUE,
    prefix       text NOT NULL DEFAULT '',
    scopes       text[] NOT NULL DEFAULT '{all}',
    last_used_at timestamptz,
    revoked_at   timestamptz,
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE apps (
    id               uuid PRIMARY KEY,
    org_id           uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name             text NOT NULL,
    slug             text NOT NULL,
    kind             text NOT NULL CHECK (kind IN ('host', 'mini')),
    bundle_id        text NOT NULL DEFAULT '',
    min_host_version text NOT NULL DEFAULT '0.0.0',
    device_key_hash  text NOT NULL DEFAULT '',
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    UNIQUE (org_id, slug)
);

CREATE TABLE releases (
    id              uuid PRIMARY KEY,
    app_id          uuid NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
    version         text NOT NULL,
    platform        text NOT NULL CHECK (platform IN ('ios', 'android')),
    runtime         text NOT NULL CHECK (runtime IN ('jsc', 'hermes')),
    status          text NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft', 'published', 'superseded', 'rolled_back', 'deleted')),
    release_channel text NOT NULL DEFAULT 'production',
    mf_manifest_key text NOT NULL DEFAULT '',
    published_at    timestamptz,
    rolled_back_at  timestamptz,
    created_by      uuid REFERENCES users(id),
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (app_id, version, platform, runtime)
);
CREATE INDEX idx_releases_app_status ON releases(app_id, status);

CREATE TABLE release_artifacts (
    id         uuid PRIMARY KEY,
    release_id uuid NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
    s3_key     text NOT NULL,
    sha256     text NOT NULL DEFAULT '',
    size_bytes bigint NOT NULL DEFAULT 0,
    kind       text NOT NULL CHECK (kind IN ('manifest', 'container', 'chunk', 'asset')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (release_id, s3_key)
);

CREATE TABLE channels (
    id               uuid PRIMARY KEY,
    app_id           uuid NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
    name             text NOT NULL,
    target_release_id uuid REFERENCES releases(id) ON DELETE SET NULL,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    UNIQUE (app_id, name)
);

-- Append-only device event stream. client_event_id carries the SDK-minted
-- event UUID so ingest is idempotent; system-recorded events (resolve_miss)
-- mint a UUID server-side.
CREATE TABLE analytics_events (
    id              bigserial PRIMARY KEY,
    org_id          uuid NOT NULL,
    app_id          uuid NOT NULL,
    release_id      uuid,
    client_event_id uuid NOT NULL UNIQUE,
    device_id       uuid,
    event           text NOT NULL CHECK (event IN ('open', 'download', 'install', 'rollback', 'resolve_miss')),
    platform        text NOT NULL DEFAULT '',
    app_version     text NOT NULL DEFAULT '',
    occurred_at     timestamptz NOT NULL DEFAULT now(),
    payload         jsonb NOT NULL DEFAULT '{}',
    created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_analytics_app_event_time ON analytics_events(app_id, event, occurred_at);

-- Anonymous install identity minted once by the SDK; no PII.
CREATE TABLE devices (
    id           uuid PRIMARY KEY,
    org_id       uuid NOT NULL,
    app_id       uuid NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
    platform     text NOT NULL DEFAULT '',
    model        text NOT NULL DEFAULT '',
    os_version   text NOT NULL DEFAULT '',
    first_seen_at timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_devices_app ON devices(app_id);
