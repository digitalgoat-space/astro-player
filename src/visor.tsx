/**
 * Visor HUD state that isn't part of the Video.js store: transcript overlay, ambient glow,
 * audio processing toggles, sleep timer, loop and connection quality. One provider per player.
 *
 * Writes to media still go through the Video.js store; the media element's `loop` is the one
 * direct write allowed, and Web Audio reads the element through a MediaElementAudioSourceNode.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { usePlayer, useVideoElement } from './player';
import { readStored, usePlayerOptions, writeStored } from './options';

export type SleepChoice = 'Off' | '10 min' | '15 min' | '30 min' | '60 min' | 'End of video';
export const SLEEP_CHOICES: SleepChoice[] = ['Off', '10 min', '15 min', '30 min', '60 min', 'End of video'];

/** Player colour themes (Settings › Color theme); the palettes live in tokens.css under [data-theme]. */
export type ThemeId = 'electric' | 'violet' | 'emerald' | 'solar' | 'crimson' | 'aurora';
export const THEMES: { id: ThemeId; label: string }[] = [
  { id: 'electric', label: 'Electric Blue' },
  { id: 'violet', label: 'Violet Pulse' },
  { id: 'emerald', label: 'Emerald' },
  { id: 'solar', label: 'Solar Flare' },
  { id: 'crimson', label: 'Crimson' },
  { id: 'aurora', label: 'Aurora' },
];

function isTheme(id: string | null): id is ThemeId {
  return THEMES.some((t) => t.id === id);
}

export type ConnectionLevel = 'good' | 'low' | 'off';
export interface Connection {
  level: ConnectionLevel;
  /** False when the browser exposes no Network Information API: only online / offline is known. */
  measured: boolean;
}

interface Sleep {
  choice: SleepChoice;
  /** Wall-clock deadline for the minute choices. */
  until: number | null;
}

interface VisorValue {
  transcriptOpen: boolean;
  setTranscriptOpen: (open: boolean) => void;
  /** End screen shown (UpNext); the top HUD turns into its heading. */
  endScreen: boolean;
  setEndScreen: (open: boolean) => void;
  /** Seconds left of the end screen's autoplay countdown (null: none running); the mini HUD shows it. */
  upNextCount: number | null;
  setUpNextCount: (count: number | null) => void;
  ambient: boolean;
  setAmbient: (on: boolean) => void;
  stableVolume: boolean;
  setStableVolume: (on: boolean) => void;
  voiceBoost: boolean;
  setVoiceBoost: (on: boolean) => void;
  loop: boolean;
  setLoop: (on: boolean) => void;
  sleep: Sleep;
  setSleep: (choice: SleepChoice) => void;
  /** Called by the end screen once "End of video" has been honoured. */
  clearSleep: () => void;
  connection: Connection;
  theme: ThemeId;
  setTheme: (id: ThemeId) => void;
}

const VisorContext = createContext<VisorValue | null>(null);

/* ---------- Connection (Network Information API where available) ---------- */
interface NetworkInformationLike extends EventTarget {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
}

/** A weaker level must hold this long before the indicator shows it (rides out estimate noise). */
const CONNECTION_DROP_MS = 3000;
/** A recovery must hold this long before the indicator shows it (hysteresis against flapping). */
const CONNECTION_RECOVER_MS = 10_000;
/** A playback stall at least this long marks the connection weak. */
const STALL_LONG_MS = 2000;
/** This many short stalls inside STALL_WINDOW_MS also mark it weak. */
const STALL_COUNT = 3;
const STALL_WINDOW_MS = 30_000;
/** Clean playback for this long after a stall lifts the stall verdict. */
const STALL_CLEAR_MS = 10_000;

function networkInfo(): NetworkInformationLike | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
}

/** The browser's own view: online / offline, plus its throughput estimate where it has one. */
function readConnection(): Connection {
  if (typeof navigator === 'undefined') return { level: 'good', measured: false }; // SSR
  const info = networkInfo();
  if (navigator.onLine === false) return { level: 'off', measured: !!info };
  if (!info) return { level: 'good', measured: false };
  const slow =
    /(^|-)(2g|3g)$/.test(info.effectiveType ?? '') ||
    (info.downlink !== undefined && info.downlink > 0 && info.downlink < 1.5) ||
    (info.rtt !== undefined && info.rtt > 400);
  return { level: slow ? 'low' : 'good', measured: true };
}

/**
 * The player's own view: true while normal-speed playback keeps rebuffering — the signal that
 * matters even when the browser estimate looks fine (slow CDN) or doesn't exist (Firefox, Safari).
 * Seeks, pauses, the warp's fast rates and the initial load don't count: their `waiting` is not
 * a connection problem.
 */
function useStalls(video: HTMLVideoElement | null): boolean {
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    setStalled(false);
    if (!video) return;
    let played = false;
    let longTimer: ReturnType<typeof setTimeout> | undefined;
    let clearTimer: ReturnType<typeof setTimeout> | undefined;
    let stallAt: number | null = null;
    let recent: number[] = [];

    const endStall = () => {
      clearTimeout(longTimer);
      if (stallAt === null) return;
      stallAt = null;
      clearTimeout(clearTimer);
      clearTimer = setTimeout(() => setStalled(false), STALL_CLEAR_MS);
    };
    const onWaiting = () => {
      if (!played || video.seeking || video.paused || video.playbackRate > 2 || stallAt !== null) return;
      const now = performance.now();
      stallAt = now;
      clearTimeout(clearTimer);
      recent = [...recent.filter((t) => now - t < STALL_WINDOW_MS), now];
      if (recent.length >= STALL_COUNT) setStalled(true);
      longTimer = setTimeout(() => setStalled(true), STALL_LONG_MS);
    };
    const onPlaying = () => {
      played = true;
      endStall();
    };
    const onReset = () => {
      // A new source: its stalls are its own
      played = false;
      recent = [];
      endStall();
      clearTimeout(clearTimer);
      setStalled(false);
    };

    video.addEventListener('waiting', onWaiting);
    video.addEventListener('playing', onPlaying);
    video.addEventListener('seeking', endStall);
    video.addEventListener('pause', endStall);
    video.addEventListener('emptied', onReset);
    return () => {
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('seeking', endStall);
      video.removeEventListener('pause', endStall);
      video.removeEventListener('emptied', onReset);
      clearTimeout(longTimer);
      clearTimeout(clearTimer);
    };
  }, [video]);
  return stalled;
}

/**
 * Browser estimate + playback stalls, with hysteresis: going offline and coming back from it show
 * at once; a drop to weak must hold CONNECTION_DROP_MS and a recovery CONNECTION_RECOVER_MS.
 */
function useConnection(video: HTMLVideoElement | null): Connection {
  const [estimate, setEstimate] = useState<Connection>(() => readConnection());
  useEffect(() => {
    const update = () => setEstimate(readConnection());
    const info = networkInfo();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    info?.addEventListener('change', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
      info?.removeEventListener('change', update);
    };
  }, []);

  const stalled = useStalls(video);
  const raw: Connection =
    estimate.level === 'off'
      ? estimate
      : stalled
        ? { level: 'low', measured: true }
        : estimate;

  const [shown, setShown] = useState<Connection>(raw);
  useEffect(() => {
    if (raw.level === shown.level) {
      if (raw.measured !== shown.measured) setShown(raw);
      return;
    }
    if (raw.level === 'off' || shown.level === 'off') {
      setShown(raw);
      return;
    }
    const id = setTimeout(() => setShown(raw), raw.level === 'low' ? CONNECTION_DROP_MS : CONNECTION_RECOVER_MS);
    return () => clearTimeout(id);
    // Primitive deps: `raw` is a fresh object every render
  }, [raw.level, raw.measured, shown.level, shown.measured]);
  return shown;
}

/* ---------- Stable volume + voice boost (Web Audio) ---------- */
/**
 * Routes the element's audio through a compressor (stable volume) and a presence EQ (voice
 * boost). The graph is created lazily inside a user gesture — an AudioContext started without
 * one would stay suspended and silence the player — and is never torn down while the element
 * lives (a media element can only ever have one source node).
 */
function useAudioProcessing(video: HTMLVideoElement | null, stable: boolean, boost: boolean) {
  const graph = useRef<{
    ctx: AudioContext;
    compressor: DynamicsCompressorNode;
    presence: BiquadFilterNode;
    body: BiquadFilterNode;
    element: HTMLVideoElement;
  } | null>(null);
  const wanted = useRef({ stable, boost });
  wanted.current = { stable, boost };
  /**
   * The AudioContext constructor is the expensive part (a synchronous audio-device setup: 90–260 ms
   * measured, vs ~3 ms for the nodes). It is built ahead of time at idle, after the first frame —
   * off the loading path and off the first click — and the graph is wired to it in the first gesture.
   */
  const spare = useRef<AudioContext | null>(null);

  const apply = useCallback(() => {
    const g = graph.current;
    if (!g) return;
    const now = g.ctx.currentTime;
    const { stable: s, boost: b } = wanted.current;
    // Compressor "off" = ratio 1 at 0 dB: an exact pass-through.
    g.compressor.threshold.setTargetAtTime(s ? -24 : 0, now, 0.05);
    g.compressor.ratio.setTargetAtTime(s ? 4 : 1, now, 0.05);
    g.presence.gain.setTargetAtTime(b ? 6 : 0, now, 0.05);
    g.body.gain.setTargetAtTime(b ? -3 : 0, now, 0.05);
    video?.closest('.astro')?.setAttribute('data-audio', [s && 'stable', b && 'voice'].filter(Boolean).join(' ') || 'direct');
  }, [video]);

  const ensure = useCallback(() => {
    if (!video || graph.current?.element === video) return;
    if (!wanted.current.stable && !wanted.current.boost) return;
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    try {
      const ctx = spare.current ?? new Ctx();
      spare.current = null;
      // A context built at idle (no gesture yet) may be suspended: this runs inside the gesture.
      void ctx.resume().catch(() => {});
      const source = ctx.createMediaElementSource(video);
      const body = new BiquadFilterNode(ctx, { type: 'lowshelf', frequency: 220, gain: 0 });
      const presence = new BiquadFilterNode(ctx, { type: 'peaking', frequency: 3000, Q: 0.9, gain: 0 });
      const compressor = new DynamicsCompressorNode(ctx, { knee: 24, attack: 0.004, release: 0.25, threshold: 0, ratio: 1 });
      source.connect(body).connect(presence).connect(compressor).connect(ctx.destination);
      graph.current = { ctx, compressor, presence, body, element: video };
      apply();
    } catch {
      // Unsupported or already routed elsewhere: keep direct playback.
    }
  }, [video, apply]);

  // Toggling a setting happens inside a click, so the graph can start right away. Mount is not a
  // toggle: building the graph there put the AudioContext's ~300 ms constructor on the loading
  // path. Default-on settings are wired on the first interaction instead (below).
  const applied = useRef({ stable, boost });
  useEffect(() => {
    if (applied.current.stable !== stable || applied.current.boost !== boost) {
      applied.current = { stable, boost };
      ensure();
    }
    apply();
  }, [stable, boost, ensure, apply]);

  // Default-on settings attach on the first interaction with the player (a user gesture, so the
  // context starts running). Bound to pointerdown, ahead of the click that starts playback.
  useEffect(() => {
    const container = video?.closest('.astro');
    if (!video || !container) return;
    const gesture = () => ensure();
    const resume = () => void graph.current?.ctx.resume().catch(() => {});
    container.addEventListener('pointerdown', gesture);
    container.addEventListener('keydown', gesture);
    video.addEventListener('play', resume);
    return () => {
      container.removeEventListener('pointerdown', gesture);
      container.removeEventListener('keydown', gesture);
      video.removeEventListener('play', resume);
    };
  }, [video, ensure]);

  // Pre-build the context once the picture is up and the main thread is idle.
  useEffect(() => {
    if (!video) return;
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    let idle = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const build = () => {
      if (graph.current || spare.current || (!wanted.current.stable && !wanted.current.boost)) return;
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      try {
        if (Ctx) spare.current = new Ctx();
      } catch {
        // No audio device / unsupported: the gesture path builds (or skips) it later.
      }
    };
    const schedule = () => {
      if (w.requestIdleCallback) idle = w.requestIdleCallback(build, { timeout: 4000 });
      else timer = setTimeout(build, 1500); // Safari < 18: no requestIdleCallback
    };
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) schedule();
    else video.addEventListener('loadeddata', schedule, { once: true });
    return () => {
      video.removeEventListener('loadeddata', schedule);
      if (idle) w.cancelIdleCallback?.(idle);
      clearTimeout(timer);
    };
  }, [video]);

  useEffect(
    () => () => {
      void graph.current?.ctx.close().catch(() => {});
      void spare.current?.close().catch(() => {});
      graph.current = null;
      spare.current = null;
    },
    [],
  );
}

export function VisorProvider({ children }: { children: ReactNode }) {
  const store = usePlayer();
  const video = useVideoElement();
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [endScreen, setEndScreen] = useState(false);
  const [upNextCount, setUpNextCount] = useState<number | null>(null);
  const [ambient, setAmbient] = useState(true);
  const [stableVolume, setStableVolume] = useState(true);
  const [voiceBoost, setVoiceBoost] = useState(false);
  const [loop, setLoop] = useState(false);
  const [sleep, setSleepState] = useState<Sleep>({ choice: 'Off', until: null });
  const { storageKey, defaultTheme, onThemeChange } = usePlayerOptions();
  const themeKey = storageKey ? `${storageKey}.theme` : null;
  // Read on mount, so the saved theme is there on the first frame and survives source remounts.
  const [theme, setThemeState] = useState<ThemeId>(() => {
    const saved = readStored(themeKey);
    return isTheme(saved) ? saved : defaultTheme;
  });
  const connection = useConnection(video);

  const onThemeChangeRef = useRef(onThemeChange);
  onThemeChangeRef.current = onThemeChange;
  const setTheme = useCallback(
    (id: ThemeId) => {
      setThemeState(id);
      writeStored(themeKey, id);
      onThemeChangeRef.current?.(id);
    },
    [themeKey],
  );

  // Stable identities: consumers use these in effect dependencies.
  const setSleep = useCallback((choice: SleepChoice) => {
    const minutes = Number.parseInt(choice, 10);
    setSleepState({ choice, until: Number.isFinite(minutes) ? Date.now() + minutes * 60_000 : null });
  }, []);
  const clearSleep = useCallback(() => setSleepState({ choice: 'Off', until: null }), []);

  useAudioProcessing(video, stableVolume, voiceBoost);

  // Loop is the one media property written directly. "End of video" suspends it until the end.
  useEffect(() => {
    if (video) video.loop = loop && sleep.choice !== 'End of video';
  }, [video, loop, sleep.choice]);

  // Minute timers pause playback (a deliberate pause — the Freeze Field engages as usual).
  useEffect(() => {
    if (sleep.until === null) return;
    const id = setTimeout(() => {
      store.pause();
      setSleepState({ choice: 'Off', until: null });
    }, Math.max(0, sleep.until - Date.now()));
    return () => clearTimeout(id);
  }, [sleep.until, store]);

  const value = useMemo<VisorValue>(
    () => ({
      transcriptOpen,
      setTranscriptOpen,
      endScreen,
      setEndScreen,
      upNextCount,
      setUpNextCount,
      ambient,
      setAmbient,
      stableVolume,
      setStableVolume,
      voiceBoost,
      setVoiceBoost,
      loop,
      setLoop,
      sleep,
      setSleep,
      clearSleep,
      connection,
      theme,
      setTheme,
    }),
    [transcriptOpen, endScreen, upNextCount, ambient, stableVolume, voiceBoost, loop, sleep, setSleep, clearSleep, connection, theme, setTheme],
  );

  return <VisorContext.Provider value={value}>{children}</VisorContext.Provider>;
}

export function useVisor(): VisorValue {
  const ctx = useContext(VisorContext);
  if (!ctx) throw new Error('useVisor must be used inside <VisorProvider>');
  return ctx;
}

/** Remaining time of a minute sleep timer, refreshed every 15 s ("12 min"). */
export function useSleepLabel(): string {
  const { sleep } = useVisor();
  const [, tick] = useState(0);
  useEffect(() => {
    if (sleep.until === null) return;
    const id = setInterval(() => tick((n) => n + 1), 15_000);
    return () => clearInterval(id);
  }, [sleep.until]);
  if (sleep.until === null) return sleep.choice;
  return `${Math.max(1, Math.ceil((sleep.until - Date.now()) / 60_000))} min`;
}

/** Keep the Video.js controls up while `active` (transcript open, end screen…). */
export function useControlsLock(active: boolean) {
  const store = usePlayer();
  useEffect(() => {
    if (!active) return;
    return store.requestControlsLock();
  }, [active, store]);
}
