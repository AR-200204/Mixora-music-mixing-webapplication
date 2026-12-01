/**
 * Ensures only one playback source in the app is audible at a time
 * (e.g. the project engine vs. the single-file WaveSurfer preview).
 *
 * Whoever starts playing claims playback; the previous owner is asked to pause.
 */
export interface PlaybackOwner {
  id: string;
  pause: () => void;
}

let current: PlaybackOwner | null = null;

export function claimPlayback(owner: PlaybackOwner): void {
  if (current && current.id !== owner.id) {
    const previous = current;
    current = owner;
    try {
      previous.pause();
    } catch {
      /* ignore owner errors */
    }
    return;
  }
  current = owner;
}

export function releasePlayback(id: string): void {
  if (current?.id === id) current = null;
}

export function currentPlaybackOwner(): string | null {
  return current?.id ?? null;
}
