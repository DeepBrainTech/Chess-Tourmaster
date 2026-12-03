import type { CSSProperties } from 'react';
import { FIRE_LIMIT_MS } from '@/lib/game/rules';
import styles from './FireTileEffect.module.css';

export type FireTileState = {
  charred: boolean;
  paused: boolean;
};

export default function FireTileEffect({ charred, paused }: FireTileState) {
  return <span className={styles.effect} aria-hidden="true" data-fire-stage={charred ? 'charred' : 'heating'}
    data-fire-paused={paused} style={{ '--fire-duration': `${FIRE_LIMIT_MS}ms` } as CSSProperties}>
    <span className={styles.fill} />
    <span className={styles.ash} />
  </span>;
}
