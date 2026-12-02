import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useTemporalConfig } from '../options';
import { usePlayer, useVideoElement } from '../player';
import { TemporalEngine, type TemporalSnapshot } from './TemporalEngine';

const EngineContext = createContext<TemporalEngine | null>(null);

/** Creates one TemporalEngine per player and wires it to the Video.js store and media. */
export function TemporalProvider({ fps, children }: { fps?: number; children: ReactNode }) {
  const store = usePlayer();
  const media = useVideoElement();
  const TEMPORAL = useTemporalConfig();
  const [engine] = useState(
    () =>
      new TemporalEngine({
        fps,
        fallbackFps: TEMPORAL.fallbackFps,
        warpRate: TEMPORAL.warpRate,
        warpSpan: TEMPORAL.warpSpan,
      }),
  );

  useEffect(() => {
    if (media) engine.attach(store, media);
  }, [engine, store, media]);

  // Forward Warp quality pin: under Auto, hold the rendition playing now (Video.js' own selection
  // action, the same rendition, so the engine has nothing to switch or flush), and go back to Auto
  // only if the selection is still that pin — a quality the viewer picks meanwhile stays.
  const activeId = usePlayer((s) => s.activeVideoRendition?.id ?? null);
  const selectedId = usePlayer((s) => s.videoRenditionList.find((r) => r.selected)?.id ?? null);
  const renditions = useRef({ activeId, selectedId });
  renditions.current = { activeId, selectedId };
  useEffect(() => {
    engine.setQualityLock({
      pin: () => {
        const { activeId: id, selectedId: chosen } = renditions.current;
        if (chosen || !id) return null;
        store.selectVideoRendition(id);
        return () => {
          if (renditions.current.selectedId === id) store.selectVideoRendition('auto');
        };
      },
    });
    return () => engine.setQualityLock(null);
  }, [engine, store]);

  useEffect(() => () => engine.dispose(), [engine]);

  return <EngineContext.Provider value={engine}>{children}</EngineContext.Provider>;
}

export function useTemporalEngine(): TemporalEngine {
  const engine = useContext(EngineContext);
  if (!engine) throw new Error('useTemporalEngine must be used inside <TemporalProvider>');
  return engine;
}

/** Subscribe to a slice of the temporal state. */
export function useTemporal<T>(selector: (s: TemporalSnapshot) => T): T {
  const engine = useTemporalEngine();
  return useSyncExternalStore(
    engine.subscribe,
    () => selector(engine.getSnapshot()),
    () => selector(engine.getSnapshot()),
  );
}
