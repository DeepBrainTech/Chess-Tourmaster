import jwt, { type Algorithm } from 'jsonwebtoken';
import { getPortalApiBase } from '@/lib/apiBase';
import { prisma } from '@/lib/prisma';

const game = 'chess-tourmaster';
type Reward = { portal_user_id: number; mode: string; level_id: number; attempts: number };

// Reserve one due row and persist its next retry before HTTP. A crash leaves it recoverable.
async function reserve(portalUserId?: number) {
  const user = portalUserId ?? null;
  const [row] = await prisma.$queryRaw<Reward[]>`
    UPDATE pending_level_rewards
    SET attempts = attempts + 1,
        retry_at = NOW() + (ARRAY[30, 60, 120, 300, 900])[LEAST(attempts + 1, 5)] * INTERVAL '1 second'
    WHERE (portal_user_id, mode, level_id) = (
      SELECT portal_user_id, mode, level_id FROM pending_level_rewards
      WHERE (${user}::bigint IS NULL OR portal_user_id = ${user}::bigint) AND retry_at <= NOW()
      ORDER BY retry_at LIMIT 1 FOR UPDATE SKIP LOCKED
    ) RETURNING portal_user_id, mode, level_id, attempts
  `;
  return row;
}

export async function deliverLevelRewards(portalUserId?: number) {
  const secret = process.env.TOURMASTER_JWT_SECRET?.trim();
  if (!secret || secret.startsWith('change-this-')) return;
  const base = (process.env.PORTAL_INTERNAL_API_URL?.trim() || getPortalApiBase()).replace(/\/+$/, '');
  try {
    for (let i = 0; i < 10; i++) {
      const row = await reserve(portalUserId);
      if (!row) return;
      const { portal_user_id: owner, mode, level_id: level, attempts } = row;
      const claims = { purpose: 'first-clear-reward', user_id: String(owner), mode, level };
      const token = jwt.sign(claims, secret, {
        algorithm: (process.env.TOURMASTER_JWT_ALG || 'HS256') as Algorithm,
        audience: game + '-level-reward', issuer: game + '-game', expiresIn: 60,
      });
      const response = await fetch(base + '/api/games/' + game + '/level-rewards/claim', {
        method: 'POST', headers: { Authorization: 'Bearer ' + token },
        signal: AbortSignal.timeout(4000), redirect: 'error',
      });
      const result = await response.json();
      const receipt = result?.data;
      if (!response.ok || result?.success !== true || receipt?.game_key !== game || receipt.mode !== mode
          || receipt.level !== level || receipt.rewards?.coins !== 200) throw new Error('Invalid reward receipt');
      await prisma.pendingLevelReward.deleteMany({
        where: { portalUserId: owner, mode, levelId: level, attempts },
      });
    }
  } catch {
    console.warn('First-clear reward pending. Background delivery will retry.');
  }
}

let timer: NodeJS.Timeout | undefined;
export function startLevelRewardRetry() {
  if (timer) return;
  let running = false;
  timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await deliverLevelRewards(); } finally { running = false; }
  }, 10_000).unref();
}
