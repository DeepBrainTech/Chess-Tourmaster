import { useEffect, useRef } from 'react';
import type { GameMode } from '@/lib/game/types';

const tracks = {
  home: '/music/home.ogg',
  classic: '/music/classic.ogg',
  math_tour: '/music/math.ogg',
};

export function useBackgroundMusic(view: 'home' | GameMode | null, enabled: boolean, volume: number) {
  const player = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    const audio = new Audio();
    audio.loop = true;
    audio.preload = 'none';
    player.current = audio;
    return () => {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      player.current = null;
    };
  }, []);

  useEffect(() => {
    if (player.current) player.current.volume = volume;
  }, [volume]);

  useEffect(() => {
    const audio = player.current;
    if (!audio) return;
    if (!view || !enabled) {
      audio.pause();
      return;
    }

    const source = tracks[view];
    if (audio.getAttribute('src') !== source) audio.src = source;

    let active = true;
    const stopRetrying = () => {
      window.removeEventListener('click', play);
      window.removeEventListener('keydown', play);
    };
    const play = () => {
      stopRetrying();
      void audio.play().catch((error: unknown) => {
        if (active && error instanceof DOMException && error.name === 'NotAllowedError') {
          window.addEventListener('click', play);
          window.addEventListener('keydown', play);
        }
      });
    };
    play();

    return () => {
      active = false;
      stopRetrying();
    };
  }, [view, enabled]);
}
