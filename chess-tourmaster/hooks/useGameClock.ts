'use client';

import { useLayoutEffect, useRef } from 'react';
import { GameClock } from '@/lib/game/clock';

function untilNextSecond(elapsedMs: number) {
  return 1000 - (elapsedMs % 1000);
}

export function useGameClock(startedAt: number, running: boolean, position: string, fire: boolean,
  onTick: (seconds: number, fireRemainingMs: number) => void) {
  const clock = useRef(new GameClock());
  const callback = useRef(onTick);
  useLayoutEffect(() => { callback.current = onTick; }, [onTick]);
  useLayoutEffect(() => { clock.current = new GameClock(); }, [startedAt]);
  useLayoutEffect(() => {
    const gameClock = clock.current;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      const sample = gameClock.update(performance.now(), running, position, fire);
      callback.current(sample.seconds, sample.fireRemainingMs);
      if (!running || (fire && sample.fireRemainingMs === 0)) return;

      const nextGameSecond = untilNextSecond(gameClock.activeMs);
      const nextUpdate = fire
        ? Math.min(nextGameSecond, untilNextSecond(gameClock.fireMs), sample.fireRemainingMs)
        : nextGameSecond;
      timeout = setTimeout(update, Math.ceil(nextUpdate));
    };
    update();
    return () => clearTimeout(timeout);
  }, [startedAt, running, position, fire]);
}
