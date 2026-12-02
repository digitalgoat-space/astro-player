import { useTemporal } from '../engine/TemporalContext';
import './TemporalFields.css';

/**
 * Suspended particles of the freeze field — the reference's seeded layout (26 dots), so every
 * render places them identically. Positions are artboard (1280 × 720) coordinates.
 */
const PARTICLES = (() => {
  let seed = 7;
  const rnd = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
  return Array.from({ length: 26 }, () => {
    const size = 1.5 + rnd() * 2.5;
    return {
      x: 40 + rnd() * 1200,
      y: 40 + rnd() * 640,
      size,
      duration: 2.4 + rnd() * 3,
      delay: -(rnd() * 4),
    };
  });
})();

/** Motion field shown while TIME WARP runs (either way): radial streaks + edge acceleration blur. */
export function WarpField() {
  const direction = useTemporal((s) => s.warp?.direction);
  return (
    <div className="astro-warp-field" data-direction={direction} aria-hidden="true">
      <div className="astro-warp-field-streaks" />
      <div className="astro-warp-field-edges" />
    </div>
  );
}

/**
 * FREEZE FIELD (reference .frz): a cold colour wash and edge glow over the held frame, a flash
 * on entry, a hex lattice at the rim, two scan lines sweeping down, corner brackets that lock
 * on and suspended particles. The picture itself desaturates (skin CSS).
 */
export function FreezeField() {
  const frozen = useTemporal((s) => s.mode === 'frozen');
  const thawing = useTemporal((s) => s.thawing);
  const state = frozen ? 'active' : thawing ? 'thawing' : undefined;

  return (
    <div className="astro-freeze-field" data-state={state} aria-hidden="true">
      <div className="astro-freeze-field-tint" />
      <div className="astro-freeze-field-edge" />
      <div className="astro-freeze-field-flash" />
      <svg className="astro-freeze-field-hex" viewBox="0 0 1280 720" preserveAspectRatio="xMidYMid slice">
        <defs>
          <pattern id="astro-hex" width="56" height="100" patternUnits="userSpaceOnUse" patternTransform="scale(.5)">
            <path d="M28 66L0 50L0 16L28 0L56 16L56 50L28 66L28 100" />
          </pattern>
        </defs>
        <rect width="1280" height="720" fill="url(#astro-hex)" />
      </svg>
      <div className="astro-freeze-field-scan" data-line="1">
        <div className="astro-freeze-field-band" />
        <div className="astro-freeze-field-line" />
      </div>
      <div className="astro-freeze-field-scan" data-line="2">
        <div className="astro-freeze-field-line" />
      </div>
      {(['tl', 'tr', 'bl', 'br'] as const).map((c) => (
        <div key={c} className="astro-freeze-field-corner" data-corner={c} />
      ))}
      <div className="astro-freeze-field-particles">
        {PARTICLES.map((p, i) => (
          <span
            key={i}
            style={
              {
                '--p-x': p.x,
                '--p-y': p.y,
                '--p-size': p.size,
                '--p-duration': `${p.duration.toFixed(2)}s`,
                '--p-delay': `${p.delay.toFixed(2)}s`,
              } as React.CSSProperties
            }
          />
        ))}
      </div>
    </div>
  );
}

/** Live region for the custom temporal features (Video.js StatusAnnouncer covers the store's state). */
export function TemporalAnnouncer() {
  const announcement = useTemporal((s) => s.announcement);
  return (
    <div className="astro-visually-hidden" role="status">
      {announcement && <span key={announcement.nonce}>{announcement.text}</span>}
    </div>
  );
}
