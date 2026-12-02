-- Channel target history: append-only record of every event that set or
-- moved a channel pointer (retarget, promote, publish, rollback). The table
-- answers "what was live and when" — a question the pointer-only
-- channels.target_release_id cannot answer after it moves.

CREATE TABLE channel_target_events (
    id         uuid PRIMARY KEY,
    app_id     uuid NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
    channel_id uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    release_id uuid NOT NULL REFERENCES releases(id),
    event_type text NOT NULL CHECK (event_type IN ('targeted', 'promoted', 'published', 'rolled_back')),
    actor_id   uuid REFERENCES users(id),
    payload    jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- History reads are newest-first per channel.
CREATE INDEX idx_channel_target_events_channel ON channel_target_events (channel_id, created_at DESC);

-- Append-only at the database level: rows are never mutated in place. The
-- one sanctioned way a row leaves the table is a cascade delete of its
-- parent app or channel.
CREATE FUNCTION channel_target_events_protect() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'channel_target_events is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER channel_target_events_no_update
    BEFORE UPDATE ON channel_target_events
    FOR EACH ROW EXECUTE FUNCTION channel_target_events_protect();
