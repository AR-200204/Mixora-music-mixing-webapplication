import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AudioEngine } from '@/audio-engine/AudioEngine';
import type { EngineSnapshot } from '@/audio-engine/types';
import { audioAssetService } from '@/db/audioAssetService';
import type { ProjectRecord } from '@/types/project';

export interface UseAudioEngineResult {
  engine: AudioEngine;
  snapshot: EngineSnapshot;
  /** High-frequency playback position (seconds) updated via requestAnimationFrame while playing. */
  position: number;
  play: () => Promise<void>;
  pause: () => void;
  resume: () => Promise<void>;
  togglePlay: () => Promise<void>;
  stop: () => void;
  seek: (positionSec: number) => void;
  restart: () => Promise<void>;
}

/**
 * React hook that manages a dedicated `AudioEngine` instance for the active project.
 *
 * - Keeps the engine's project graph synchronized with `project` without
 *   restarting playback when track volume/mute/solo or master volume change.
 * - Uses `requestAnimationFrame` reading `engine.getPosition()` directly from
 *   the AudioContext clock for smooth playhead updates.
 * - Disposes the engine cleanly when unmounting.
 */
export function useAudioEngine(project: ProjectRecord | null): UseAudioEngineResult {
  const engineRef = useRef<AudioEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new AudioEngine({
      loadAssetBlob: async (assetId: string) => {
        const asset = await audioAssetService.getAsset(assetId);
        return asset?.blob ?? null;
      },
    });
  }
  const engine = engineRef.current;

  const subscribe = useCallback(
    (onStoreChange: () => void) => engine.subscribe(() => onStoreChange()),
    [engine],
  );

  const snapshot = useSyncExternalStore(subscribe, engine.getSnapshot, engine.getSnapshot);
  const [position, setPosition] = useState<number>(() => snapshot.position);

  // Sync project data into the engine whenever `project` changes
  useEffect(() => {
    engine.setProject(project);
  }, [engine, project]);

  // Keep `position` in sync with snapshot changes when not actively running rAF
  useEffect(() => {
    setPosition(engine.getPosition());
  }, [engine, snapshot]);

  // Smooth rAF playhead loop while playing
  useEffect(() => {
    if (snapshot.state !== 'playing') return;
    let rafId = 0;
    const loop = () => {
      setPosition(engine.getPosition());
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [engine, snapshot.state]);

  // Dispose AudioContext and scheduled nodes on unmount
  useEffect(() => {
    return () => {
      engine.dispose();
    };
  }, [engine]);

  const play = useCallback(() => engine.play(), [engine]);
  const pause = useCallback(() => engine.pause(), [engine]);
  const resume = useCallback(() => engine.resume(), [engine]);
  const togglePlay = useCallback(() => engine.togglePlay(), [engine]);
  const stop = useCallback(() => engine.stop(), [engine]);
  const seek = useCallback((pos: number) => engine.seek(pos), [engine]);
  const restart = useCallback(() => engine.restart(), [engine]);

  return {
    engine,
    snapshot,
    position,
    play,
    pause,
    resume,
    togglePlay,
    stop,
    seek,
    restart,
  };
}
