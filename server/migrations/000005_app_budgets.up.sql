-- Bundle size budgets: a per-app soft cap on the total artifact size a
-- publish may report. Warn-only — publish always succeeds; the warning is
-- stored on the release row so the dashboard can surface it after the fact.
--
-- Both columns are nullable: no budget means no behavior change, and
-- releases published before this migration have no warning to show.

ALTER TABLE apps
    ADD COLUMN size_budget_bytes BIGINT;

ALTER TABLE releases
    ADD COLUMN budget_warning JSONB;
