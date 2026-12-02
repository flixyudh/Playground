-- Staged rollouts: the share of devices a channel serves its target to.
-- 100 (the default) is exactly the pre-rollout behavior — every device
-- resolves the pointer target, so existing resolves are untouched.
ALTER TABLE channels
    ADD COLUMN rollout_percentage INT NOT NULL DEFAULT 100 CHECK (rollout_percentage BETWEEN 0 AND 100);
