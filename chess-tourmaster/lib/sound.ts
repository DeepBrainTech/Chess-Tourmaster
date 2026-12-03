type Effect = 'move' | 'collect' | 'victory' | 'fire-countdown';

const MOVE_SOUND_GAIN = 2;
// fire-countdown.wav stores one second per digit, then the burn cue.
const BURN_CUE_OFFSET = 3;

let context: AudioContext | null = null;
let soundEnabled = true;
const buffers = new Map<Effect, Promise<AudioBuffer>>();
const gameSounds = new Set<() => void>();
const countdownSounds = new Set<() => void>();
const previewSounds = new Set<() => void>();

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioContextClass = window.AudioContext
    || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!context && AudioContextClass) context = new AudioContextClass();
  if (context?.state === 'suspended') void context.resume().catch(() => {});
  return context;
}

function loadEffect(audio: AudioContext, effect: Effect): Promise<AudioBuffer> {
  const cached = buffers.get(effect);
  if (cached) return cached;

  const pending = fetch(`/music/${effect}.wav`).then(async response => {
    if (!response.ok) throw new Error(`Could not load sound effect ${effect}`);
    return audio.decodeAudioData(await response.arrayBuffer());
  }).catch(error => {
    buffers.delete(effect);
    throw error;
  });
  buffers.set(effect, pending);
  return pending;
}

function playEffect(effect: Effect, volume = 1, sounds = gameSounds, offset = 0, duration?: number): void {
  if ((!soundEnabled && sounds !== previewSounds) || volume <= 0) return;
  const audio = getAudioContext();
  if (!audio) return;

  let source: AudioBufferSourceNode | undefined;
  const stop = () => {
    sounds.delete(stop);
    source?.stop();
  };
  sounds.add(stop);
  void loadEffect(audio, effect).then(buffer => {
    if (!sounds.has(stop)) return;
    const gain = audio.createGain();
    gain.gain.value = volume;
    source = audio.createBufferSource();
    source.buffer = buffer;
    source.connect(gain).connect(audio.destination);
    source.addEventListener('ended', () => {
      sounds.delete(stop);
      source?.disconnect();
      gain.disconnect();
    }, { once: true });
    source.start(0, offset, duration);
  }).catch(() => sounds.delete(stop));
}

export function setSoundEnabled(enabled: boolean): void {
  if (soundEnabled === enabled) return;
  soundEnabled = enabled;
  if (enabled) return;
  stopCountdown();
  gameSounds.forEach(stop => stop());
}

export function initSound(): void {
  const audio = getAudioContext();
  if (!audio || !soundEnabled) return;
  const clips = ['move', 'victory', 'fire-countdown'] as const;
  clips.forEach(clip => { void loadEffect(audio, clip).catch(() => {}); });
}

export function playMove(volume = 1): void {
  playEffect('move', volume * MOVE_SOUND_GAIN);
}

export function playCollect(): void {
  playEffect('collect');
}

export function playVictory(volume = 1): void {
  playEffect('victory', volume);
}

export function stopVolumePreview(): void {
  previewSounds.forEach(stop => stop());
}

export function previewVolume(volume: number): void {
  stopVolumePreview();
  playEffect('victory', volume, previewSounds);
}

export function playBurn(): void {
  stopCountdown();
  playEffect('fire-countdown', 1, gameSounds, BURN_CUE_OFFSET);
}

export function playCountdown(seconds: 1 | 2 | 3): void {
  stopCountdown();
  playEffect('fire-countdown', 1, countdownSounds, BURN_CUE_OFFSET - seconds, 1);
}

export function stopCountdown(): void {
  countdownSounds.forEach(stop => stop());
}
