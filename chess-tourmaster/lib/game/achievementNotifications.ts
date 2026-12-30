import type { AchievementNotification, Prisma } from '@prisma/client';
import jwt, { type Algorithm } from 'jsonwebtoken';
import { getPortalApiBase } from '@/lib/apiBase';
import { prisma } from '@/lib/prisma';
import { MAX_LEVELS } from './rules';
import type { GameMode } from './types';

const GAME_KEY = 'chess-tourmaster';
const RETRY_INTERVAL_MS = 60_000;
const DELIVERY_TIMEOUT_MS = 4_000;
const BATCH_SIZE = 20;

export async function queueAchievementProgress(
  tx: Prisma.TransactionClient,
  attemptId: string,
  userId: number,
  mode: GameMode,
  newClear: boolean,
  newThreeStars: boolean,
) {
  const levels = await tx.levelBest.findMany({
    where: { portal_user_id: userId, game_mode: mode, level: { gte: 1, lte: MAX_LEVELS } },
    select: { best_stars: true },
  });
  await tx.achievementNotification.create({
    data: {
      attempt_id: attemptId,
      portal_user_id: userId,
      game_mode: mode,
      clears: levels.length,
      three_stars: levels.filter(level => level.best_stars === 3).length,
      new_clear: newClear,
      reward_queued: true,
      new_three_stars: newThreeStars,
    },
  });
}

async function sendAchievementProgress(event: AchievementNotification, secret: string, base: string) {
  const token = jwt.sign({
    purpose: 'achievement-progress',
    user_id: String(event.portal_user_id),
    mode: event.game_mode,
    clears: event.clears,
    three_stars: event.three_stars,
    new_clear: event.new_clear,
    new_three_stars: event.new_three_stars,
  }, secret, {
    algorithm: (process.env.TOURMASTER_JWT_ALG || 'HS256') as Algorithm,
    audience: `${GAME_KEY}-achievements`,
    issuer: `${GAME_KEY}-game`,
    expiresIn: 60,
  });
  const response = await fetch(`${base}/api/games/${GAME_KEY}/achievements/events`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const detail = ['account_busy', 'achievement_signing_not_configured', 'invalid_achievement_token']
      .find(code => code === body?.detail);
    throw new DeliveryError(response.status, detail);
  }
  const result = await response.json();
  if (result?.success !== true || result.data?.game_key !== GAME_KEY || !Array.isArray(result.data.accepted)) {
    throw new Error('Portal did not acknowledge achievement progress');
  }
}

class DeliveryError extends Error {
  constructor(readonly status: number, readonly reason?: string) {
    super(`Portal HTTP ${status}${reason ? ' ' + reason : ''}`);
  }
}

const CONCURRENCY = 2;
let delivering = false;
let retryAfter = 0;
let delay = RETRY_INTERVAL_MS;

export async function deliverAchievementNotifications(userId?: number) {
  const secret = process.env.TOURMASTER_JWT_SECRET?.trim();
  if (!secret || delivering || Date.now() < retryAfter) return;
  const base = (process.env.PORTAL_INTERNAL_API_URL?.trim() || getPortalApiBase()).replace(/\/+$/, '');

  delivering = true;
  try {
    const events = await prisma.achievementNotification.findMany({
      where: { portal_user_id: userId, next_attempt_at: { lte: new Date(Date.now()) } },
      orderBy: { next_attempt_at: 'asc' },
      take: BATCH_SIZE,
    });
    for (let i = 0; i < events.length; i += CONCURRENCY) {
      const batch = events.slice(i, i + CONCURRENCY);
      const results = await Promise.allSettled(batch.map(async event => {
        // Claim only due rows. A crashed worker leaves them eligible again after a minute.
        const lease = new Date(Date.now() + RETRY_INTERVAL_MS);
        const claim = await prisma.achievementNotification.updateMany({
          where: { attempt_id: event.attempt_id, next_attempt_at: { lte: new Date(Date.now()) } },
          data: { next_attempt_at: lease },
        });
        if (!claim.count) return false;
        const where = { attempt_id: event.attempt_id, next_attempt_at: lease };
        try {
          await sendAchievementProgress(event, secret, base);
        } catch (error) {
          const message = error instanceof DeliveryError ? error.message : 'Delivery failed';
          console.warn('Achievement notification pending:', message);
          if (error instanceof DeliveryError && (error.reason === 'account_busy'
              || (error.status < 500 && error.status !== 429))) return false;
          await prisma.achievementNotification.updateMany({
            where, data: { next_attempt_at: new Date(Date.now() + delay) },
          });
          throw error;
        }
        await prisma.achievementNotification.deleteMany({ where });
        return true;
      }));
      if (results.some(result => result.status === 'rejected')) {
        retryAfter = Date.now() + delay;
        delay = Math.min(delay * 2, 15 * RETRY_INTERVAL_MS);
        break;
      }
      if (results.some(result => result.status === 'fulfilled' && result.value)) {
        retryAfter = 0;
        delay = RETRY_INTERVAL_MS;
      }
    }
  } catch {
    console.warn('Could not process achievement notifications');
  } finally {
    delivering = false;
  }
}

let retryTimer: NodeJS.Timeout | undefined;

export function startAchievementNotificationRetry() {
  retryTimer ??= setInterval(() => { void deliverAchievementNotifications(); }, RETRY_INTERVAL_MS).unref();
}
