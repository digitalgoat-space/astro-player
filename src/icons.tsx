/**
 * ASTRO icon set — the Visor HUD glyphs: one 24-unit grid, 1.6 stroke, round joins, currentColor.
 * Every icon is decorative (aria-hidden); the owning control carries the name.
 *
 * Hover / focus micro-interactions are marked with `data-icon-anim` and run from icons.css
 * when the control's hover zone is hovered or holds keyboard focus.
 */
import type { CSSProperties, SVGProps } from 'react';
import './icons.css';

type IconProps = SVGProps<SVGSVGElement>;

/** Stagger for a drawn stroke. */
const delay = (s: number) => ({ '--icon-delay': `${s}s` }) as CSSProperties;

function Svg({ children, ...props }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="1em"
      height="1em"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {children}
    </svg>
  );
}

/*
 * Play ⇄ pause morph (reference): two filled shapes whose path data transitions — the pause
 * bars fold into the two halves of the play triangle. Equal command lists keep `d` interpolable.
 * The left half runs 0.5 past the join (x 14.5, still on the triangle's edges): two halves that only
 * touch leave an antialiased hairline seam down the middle.
 */
const MORPH = {
  pause: ['M6 4L10 4L10 20L6 20Z', 'M14 4L18 4L18 20L14 20Z'],
  play: ['M8 4L14.5 8L14.5 16L8 20Z', 'M14 7.7L21 12L21 12L14 16.3Z'],
} as const;

export const PlayPauseIcon = ({ playing, ...p }: IconProps & { playing: boolean }) => {
  const [a, b] = MORPH[playing ? 'pause' : 'play'];
  return (
    <Svg {...p} data-icon="play-pause" stroke="none">
      <path d={a} style={{ d: `path('${a}')` } as CSSProperties} fill="currentColor" />
      <path d={b} style={{ d: `path('${b}')` } as CSSProperties} fill="currentColor" />
    </Svg>
  );
};

export const ReplayIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" />
    <path d="M4.5 4.5v3.8h3.8" />
  </Svg>
);

/** Replay arrow of the end screen buttons (reference .ue-b). */
export const ReplayArrowIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 12a9 9 0 1 0 2.6-6.4" />
    <path d="M3 3v5h5" />
  </Svg>
);

const SPEAKER = 'M4 9h4l5-4v14l-5-4H4z';

export const VolumeHighIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d={SPEAKER} />
    <path d="M16.5 9a4 4 0 0 1 0 6" pathLength={1} data-icon-anim="draw" />
    <path d="M19 6.5a7.5 7.5 0 0 1 0 11" pathLength={1} data-icon-anim="draw" style={delay(0.14)} />
  </Svg>
);

/** Muted: the speaker shakes and the cross pops in, drawing its two strokes. */
export const VolumeMutedIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d={SPEAKER} data-icon-anim="shake" />
    <g data-icon-anim="pop">
      <path d="M16 9l5 6" pathLength={1} data-icon-anim="draw-x" style={delay(0.08)} />
      <path d="M21 9l-5 6" pathLength={1} data-icon-anim="draw-x" style={delay(0.22)} />
    </g>
  </Svg>
);

/** Dial with a sweeping needle — playback speed. */
export const SpeedIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="13" r="8" />
    <path d="M12 13l4-3" data-icon-anim="needle" />
  </Svg>
);

/** Rounded loop whose two arcs chase around the path; the arrowheads ride along it. */
export const LoopIcon = (p: IconProps) => (
  <Svg {...p}>
    <path
      d="M4 12V11A5 5 0 0 1 9 6H17A3 3 0 0 1 20 9V13A5 5 0 0 1 15 18H7A3 3 0 0 1 4 15Z"
      pathLength={100}
      strokeDasharray="35.3 14.7"
      data-icon-anim="snake"
    />
    <path d="M-1.5 -3l3 3-3 3" data-icon-anim="lap-1" />
    <path d="M-1.5 -3l3 3-3 3" data-icon-anim="lap-2" />
  </Svg>
);

/** A rounded screen whose outline draws on hover, with a short label fading up inside it. */
function LabelledScreen({ letters, ...p }: IconProps & { letters: { text: string; x: number; anim: string; size?: number }[] }) {
  return (
    <Svg {...p}>
      <rect x="2.5" y="5" width="19" height="14" rx="2.5" pathLength={1} data-icon-anim="draw-box" />
      {letters.map((l) => (
        <text
          key={l.anim}
          className="astro-icon-glyph-text"
          x={l.x}
          y="15.2"
          textAnchor="middle"
          fontSize={l.size ?? 7.5}
          fontWeight="700"
          fill="currentColor"
          stroke="none"
          data-icon-anim={l.anim}
        >
          {l.text}
        </text>
      ))}
    </Svg>
  );
}

/**
 * Picture-in-picture: the screen draws itself while the mini window flies in from big to its
 * corner and the arrow nudges toward it; the window fills in while picture-in-picture is on
 * (button's data-pip, icons.css).
 */
export const PipIcon = (p: IconProps) => (
  <Svg {...p} data-icon="pip">
    <rect x="2.5" y="5" width="19" height="14" rx="2.5" pathLength={1} data-icon-anim="draw-box" />
    <path d="M6.5 8.5L10.5 12.5M10.5 9.3V12.5H7.3" data-icon-anim="pip-arrow" />
    <rect x="12.5" y="12.5" width="6" height="4" rx="1" data-icon-anim="pip-win" />
  </Svg>
);

export const CaptionsIcon = (p: IconProps) => (
  <LabelledScreen
    {...p}
    letters={[
      { text: 'C', x: 9.2, anim: 'fade-1' },
      { text: 'C', x: 14.8, anim: 'fade-2' },
    ]}
  />
);

/** The screen carries the quality class (2K, FHD, HD, LQ…); three letters set smaller to fit the box. */
export const QualityIcon = ({ tier = 'HD', ...p }: IconProps & { tier?: string }) => (
  <LabelledScreen {...p} letters={[{ text: tier, x: 12, anim: 'fade', size: tier.length > 2 ? 6.2 : 7.5 }]} />
);

/**
 * Transcript: three lines and a chevron; while the transcript is open the outer lines swing
 * into an X (styled from the button's aria-expanded in icons.css).
 */
export const TranscriptIcon = (p: IconProps) => (
  <Svg {...p} data-icon="transcript">
    <path d="M4 12h16" pathLength={1} data-line="1" data-icon-anim="draw-line" />
    <path d="M11 12h9" pathLength={1} data-line="2" data-icon-anim="draw-line" style={delay(0.12)} />
    <path d="M4 12h16" pathLength={1} data-line="3" data-icon-anim="draw-line" style={delay(0.24)} />
    <g data-line="4">
      <path d="M4 9.5l3 2.5-3 2.5" data-icon-anim="nudge" />
    </g>
  </Svg>
);

/** Gear — settings. Spins half a turn on hover. */
export const SettingsIcon = (p: IconProps) => (
  <Svg {...p} data-icon-anim="gear">
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
    <circle cx="12" cy="12" r="3" />
  </Svg>
);

/** Four corners that spring outward in turn on hover. */
export const FullscreenEnterIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 9V4h5" data-icon-anim="corner-1" />
    <path d="M15 4h5v5" data-icon-anim="corner-2" />
    <path d="M20 15v5h-5" data-icon-anim="corner-3" />
    <path d="M9 20H4v-5" data-icon-anim="corner-4" />
  </Svg>
);

export const FullscreenExitIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9 4v5H4" data-icon-anim="corner-1" />
    <path d="M20 9h-5V4" data-icon-anim="corner-2" />
    <path d="M15 20v-5h5" data-icon-anim="corner-3" />
    <path d="M4 15h5v5" data-icon-anim="corner-4" />
  </Svg>
);

export const CloseIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 6l12 12M18 6L6 18" />
  </Svg>
);

/** Mini player close (Figma "Close.svg"): an X in a ring. */
export const CloseCircleIcon = (p: IconProps) => (
  <Svg strokeWidth={1.5} {...p}>
    <circle cx="12" cy="12" r="10.75" />
    <path d="M8.75 8.75l6.5 6.5M15.25 8.75l-6.5 6.5" />
  </Svg>
);

export const CheckIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 12l5 5 9-10" />
  </Svg>
);

export const ChevronRightIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9 6l6 6-6 6" />
  </Svg>
);

export const ChevronLeftIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M15 6l-6 6 6 6" />
  </Svg>
);

/* ---------- Settings row glyphs (reference IC set) ---------- */
const rowIcon = (d: string) => (p: IconProps) => (
  <Svg {...p}>
    <path d={d} />
  </Svg>
);

/*
 * The settings rows' glyphs animate like the Loop row's: their panel opens inside the settings
 * hover zone, so the icons.css hover / focus rules run them as the rows appear.
 */

/** Level meter in a ring: the bars jump and settle level, one after another. */
export const StableVolumeIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0" />
    <path d="M8 10.5v3" data-icon-anim="eq" />
    <path d="M10.7 8.5v7" data-icon-anim="eq" style={delay(0.07)} />
    <path d="M13.3 9.5v5" data-icon-anim="eq" style={delay(0.14)} />
    <path d="M16 11v2" data-icon-anim="eq" style={delay(0.21)} />
  </Svg>
);

/** Speaker whose two waves draw out, as on the volume rail. */
export const VoiceBoostIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 9.5h3l4-3.5v12l-4-3.5H4z" />
    <path d="M15 9.5a3.5 3.5 0 0 1 0 5" pathLength={1} data-icon-anim="draw" />
    <path d="M17.8 7a7 7 0 0 1 0 10" pathLength={1} data-icon-anim="draw" style={delay(0.14)} />
  </Svg>
);

/** A screen that draws itself while its glow rays flare out around it. */
export const AmbientIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M7 9h10v6H7z" pathLength={1} data-icon-anim="draw-box" />
    <path
      d="M12 3.5v2M12 18.5v2M4.6 5.6l1.4 1.4M18 17l1.4 1.4M4.6 18.4L6 17M18 7l1.4-1.4M3 12h1.5M19.5 12H21"
      data-icon-anim="rays"
    />
  </Svg>
);

/** Calibration dial: its scale lines draw out from the centre line in turn. */
export const DisplayIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 3v18" />
    <path d="M12 7.5h4.8" pathLength={1} data-icon-anim="draw-line" />
    <path d="M12 11h6" pathLength={1} data-icon-anim="draw-line" style={delay(0.08)} />
    <path d="M12 14.5h5.6" pathLength={1} data-icon-anim="draw-line" style={delay(0.16)} />
    <path d="M12 18h3.4" pathLength={1} data-icon-anim="draw-line" style={delay(0.24)} />
  </Svg>
);

/** Crescent moon that rocks into place. */
export const SleepIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 3a6 6 0 0 0 9 9a9 9 0 1 1-9-9z" data-icon-anim="moon" />
  </Svg>
);
export const FitIcon = rowIcon('M3.5 5.5h17v13h-17zM8 9h8v6H8z');
export const FillIcon = rowIcon('M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5');
export const ResetIcon = rowIcon('M4 4v6h6M4.6 15a8 8 0 1 0 1.9-8.3L4 10');
/* ---------- Connection glyphs ---------- */
export const SignalBarsIcon = (p: SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 20 16" aria-hidden="true" focusable="false" {...p}>
    <rect data-bar="1" x="0" y="11" width="3.4" height="5" rx="1" />
    <rect data-bar="2" x="5.5" y="8" width="3.4" height="8" rx="1" />
    <rect data-bar="3" x="11" y="4.5" width="3.4" height="11.5" rx="1" />
    <rect data-bar="4" x="16.5" y="0.5" width="3.4" height="15.5" rx="1" />
    <path data-bar="x" d="M-1 -1L21 17" />
  </svg>
);

export const NoConnectionIcon = (p: IconProps) => (
  <Svg {...p} strokeWidth={2}>
    <path d="M1.5 8.5a15.5 15.5 0 0 1 21 0" />
    <path d="M5 12.2a10.5 10.5 0 0 1 14 0" />
    <path d="M8.6 15.8a5.2 5.2 0 0 1 6.8 0" />
    <circle cx="12" cy="19.5" r=".8" />
    <path d="M3 3l18 18" data-icon-anim="blink" />
  </Svg>
);

export const LowConnectionIcon = (p: IconProps) => (
  <Svg {...p} strokeWidth={2}>
    <path d="M4 20v-3M9 20v-6" />
    <path d="M14 20v-9M19 20V6" opacity={0.3} />
  </Svg>
);

export const ConnectionOkIcon = (p: IconProps) => (
  <Svg {...p} strokeWidth={2}>
    <path d="M1.5 8.5a15.5 15.5 0 0 1 21 0" />
    <path d="M5 12.2a10.5 10.5 0 0 1 14 0" />
    <path d="M9 16.5l2.2 2.2L15.5 14.5" />
  </Svg>
);

/**
 * Mini dock orb: the screen the feed went out to, faintly lit inside, and the mini window in its
 * bottom-right corner (MiniDock.css flies it in from the middle, `mini-dock-window`).
 */
export const MiniScreenIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2.4" y="4.5" width="19.2" height="15" rx="3" fill="currentColor" fillOpacity={0.2} />
    <rect className="astro-mini-dock-window" x="12.5" y="12.5" width="6" height="4" rx="1" fill="currentColor" fillOpacity={0.4} stroke="none" />
  </Svg>
);

/** Back to the player: two arrows out to opposite corners — the picture growing back (MiniDock). */
export const DockReturnIcon = (p: IconProps) => (
  <Svg strokeWidth={1.8} {...p}>
    <path className="astro-mini-dock-arrow" data-corner="tl" d="M10 10L4.5 4.5M4.5 9.5v-5h5" />
    <path className="astro-mini-dock-arrow" data-corner="br" d="M14 14l5.5 5.5M19.5 14.5v5h-5" />
  </Svg>
);
