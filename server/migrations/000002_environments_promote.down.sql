-- Reverse 000002: remove only the additions. Channels that existed before the
-- migration (any name) and their pointers are preserved; environment-named
-- channels the backfill created and that never received a pointer are removed.
DELETE FROM channels
WHERE name IN ('staging', 'beta', 'production')
  AND target_release_id IS NULL;

ALTER TABLE releases DROP CONSTRAINT IF EXISTS releases_app_id_version_platform_runtime_channel_key;
ALTER TABLE releases
    ADD CONSTRAINT releases_app_id_version_platform_runtime_key
    UNIQUE (app_id, version, platform, runtime);
ALTER TABLE releases DROP COLUMN IF EXISTS promoted_from_release_id;
