const { MAX_LEVELS } = require('../lib/game/rules.ts');

async function backfillLevelBests(prisma) {
  return prisma.$executeRaw`
    INSERT INTO level_bests (
      portal_user_id, game_mode, level, best_stars, best_time_seconds, best_moves, first_cleared_at, clear_count
    )
    SELECT portal_user_id, game_mode, level, MAX(stars), MIN(time_seconds), MIN(moves_count),
      MIN(completed_at), COUNT(*)::integer
    FROM level_records
    WHERE game_mode IN ('classic', 'math_tour') AND level BETWEEN 1 AND ${MAX_LEVELS}
    GROUP BY portal_user_id, game_mode, level
    ON CONFLICT (portal_user_id, game_mode, level) DO NOTHING
  `;
}

// db:push creates the schema without running data migrations.
async function backfillPendingRewards(prisma) {
  return prisma.$executeRaw`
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
    ON CONFLICT DO NOTHING
  `;
}

if (require.main === module) {
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  backfillLevelBests(prisma)
    .then(count => console.log(`Backfilled ${count} level bests.`))
    .then(() => backfillPendingRewards(prisma))
    .then(count => console.log(`Recovered ${count} pending first clears.`))
    .catch(error => {
      console.error('Level bests backfill failed:', error.message);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}

module.exports = { backfillLevelBests, backfillPendingRewards };
