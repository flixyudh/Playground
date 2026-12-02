-- Environments are reserved channel namespaces (staging/beta/production) and
-- promote records provenance on the release row.

-- Promote provenance: the release this row was promoted from (same artifact
-- objects, new release row in the target environment channel).
ALTER TABLE releases
    ADD COLUMN promoted_from_release_id uuid REFERENCES releases(id);

-- A version may now exist once per environment channel, so the
-- pre-environment unique constraint is widened to include the channel.
-- No existing row changes state.
ALTER TABLE releases DROP CONSTRAINT releases_app_id_version_platform_runtime_key;
ALTER TABLE releases
    ADD CONSTRAINT releases_app_id_version_platform_runtime_channel_key
    UNIQUE (app_id, version, platform, runtime, release_channel);

-- Backfill: every app gets the three environment channels. Existing channels
-- of the same name — and their pointers — are left untouched.
INSERT INTO channels (id, app_id, name)
SELECT gen_random_uuid(), a.id, e.name
FROM apps a
CROSS JOIN (VALUES ('staging'), ('beta'), ('production')) AS e(name)
WHERE NOT EXISTS (
    SELECT 1 FROM channels c WHERE c.app_id = a.id AND c.name = e.name
);
