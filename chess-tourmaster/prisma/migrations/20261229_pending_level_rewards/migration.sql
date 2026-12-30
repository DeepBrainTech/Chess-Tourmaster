CREATE TABLE pending_level_rewards (
  portal_user_id INTEGER NOT NULL,
  mode TEXT NOT NULL,
  level_id INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  retry_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (portal_user_id, mode, level_id)
);
CREATE INDEX pending_level_rewards_retry_at_idx ON pending_level_rewards (retry_at);
ALTER TABLE achievement_notifications ADD COLUMN reward_queued BOOLEAN NOT NULL DEFAULT FALSE;
WITH legacy AS (
  UPDATE achievement_notifications AS n SET reward_queued = TRUE
  FROM game_attempts AS a
  WHERE n.attempt_id = a.id AND n.new_clear AND NOT n.reward_queued
    AND n.portal_user_id = a.portal_user_id AND n.game_mode = a.game_mode
    AND a.finished_at IS NOT NULL AND a.level BETWEEN 1 AND 100
    AND a.game_mode IN ('classic', 'math_tour')
  RETURNING n.portal_user_id, n.game_mode, a.level
)
INSERT INTO pending_level_rewards (portal_user_id, mode, level_id)
SELECT portal_user_id, game_mode, level FROM legacy
ON CONFLICT DO NOTHING;
