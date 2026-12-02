/**
 * astro-player — ASTRO, a cinematic React video player: a Video.js v10 skin with a Visor HUD,
 * Time Warp (forward and reverse), a mini player and six colour themes.
 *
 *   import { AstroPlayer } from 'astro-player';
 *   import 'astro-player/style.css';
 *   import 'astro-player/fonts.css'; // optional: ASTRO's own faces
 */
import './styles/tokens.css';
import './styles/base.css';

export { AstroPlayer, type AstroPlayerProps } from './AstroPlayer';
export { THEMES, type ThemeId } from './visor';
export { TEMPORAL, type AstroMediaConfig, type AstroSubtitle, type TemporalConfig } from './config';
