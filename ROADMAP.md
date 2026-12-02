# Roadmap

Where `astro-player` is going: skin updates, new features, and custom work. Nothing here is a
promise or a date. Items move between sections as they are decided. What has shipped is in
`CHANGELOG.md`.

Status marks: **planned** (decided, will be done), **candidate** (wanted, not scheduled),
**idea** (worth discussing, nothing decided).

## Rules that every update follows

- **Semver for the public API.** `AstroPlayer`, `THEMES`, `TEMPORAL` and the
  exported types change only in a major version, or additively in a minor one.
- **Tokens are part of the API.** Hosts override tokens on `.astro-player`, so
  renaming or removing a token is a breaking change. Adding one is not.
- **A visual refresh of the skin is a minor version** if no prop, type or token disappears. It is
  listed in `CHANGELOG.md` with before/after screenshots.
- **Isolation stays.** Every new class is `astro-*`, state goes on `data-*`, nothing touches
  `:root`, `html` or `body`.
- **No third-party or copyrighted media** in the repo or the screenshots. The example plays "Tears of
  Steel" (Blender Foundation, CC BY 3.0), downloaded at dev time, never committed, always credited.
  Custom work for a client never brings the client's media into this repo.

## 0.1.x: first release (planned)

The remaining steps before the first release:

1. Visual check of the player in a browser after the extraction (tokens outside `.astro`, the
   `astro-` rename, missing fields, the progressive path, fonts).
2. git, the GitHub repo, the first CI run.
3. README screenshot / GIF, `CHANGELOG.md` date, npm publish of 0.1.0.

## Skins

Today there is one skin (the Visor HUD) with six accent themes (`THEMES`: electric, violet,
emerald, solar, crimson, aurora). A theme swaps only the accent tokens.

| Item | Status | Notes |
|---|---|---|
| Document the token set as a theming guide | candidate | Which tokens a host may override, with examples. Needed before anyone builds a custom theme |
| Custom theme from the host | candidate | A way to register a theme beyond the six (a token map / `data-theme` value) and show it in the Settings swatches. Today `ThemeId` is a closed union |
| New built-in themes | idea | Each new accent token goes into all six theme blocks |
| Visual refresh of the Visor HUD | idea | Minor version, token names kept |
| A second skin (e.g. a flat, minimal skin without the 3D planes) | idea | Same engine, same props; the skin is chosen by a prop. Large change: the component tree and CSS of a second layout |
| Light theme | idea | The HUD is drawn for dark video; would need contrast checks for every panel |

## Features

| Item | Status | Notes |
|---|---|---|
| Labels in other languages (i18n) | candidate | The UI strings and `aria-label`s are English, written in the components. A `labels` prop or a locale map |
| Widen the `@videojs/react` range | candidate | Blocked by `applyQualityPick` (`quality.ts`) using `@videojs/spf` internals. Re-check on each Video.js 10.x release |
| HLS buffer settings | candidate | The engine keeps 30 s ahead and `<HlsVideo>` doesn't expose it (README → Known limits) |
| More player events for the host | idea | e.g. time update, ended, quality change, warp used — for analytics |
| Keyboard remapping | idea | The keymap is fixed today (README → Keyboard) |
| Chapters, subtitles and transcript from external APIs | idea | Today they come from files in `AstroMediaConfig` |
| `astro-media` CLI improvements | idea | More renditions, AV1/HEVC ladders, chapter thumbnails |

## Custom work

ASTRO is open source (MIT). On top of it, the owner takes paid custom orders for visuals and
features. The terms below are a draft until the owner sets them.

**What can be ordered**

- **Custom theme:** the client's brand colours as an accent theme, fonts set through `--font-display`, `--font-title`, `--font-label`.
- **Custom skin / visual change:** layout or styling beyond the token set, built from a design
  (Figma or a reference).
- **Custom feature:** a new panel, control, integration (analytics, an API for chapters or
  subtitles, DRM sources) or behaviour.
- **Integration help:** wiring the player into the client's site, preparing media with
  `astro-media`.

**Where custom work lives** (to decide per order)

- **Upstream:** a change that is useful to everyone goes into this package, and the client gets it
  in a normal release. Usually the cheaper option for the client.
- **Client-only:** brand themes and client-specific features live in the client's code (token
  overrides, a wrapper component) or in a private fork. They don't enter this repo.

**How an order runs** (draft)

1. Brief: what, for which site, design files, deadline.
2. Estimate and quote; agree upstream or client-only.
3. Build, with a preview the client reviews.
4. Delivery: a release of `astro-player`, or the client's code / fork.

## Contact

Custom orders and questions go to **DigitalGoat**:

- Website: [digitalgoat.space](https://digitalgoat.space) · orders: [digitalgoat.space/connect](https://digitalgoat.space/connect)
- E-mail: [connect@digitalgoat.space](mailto:connect@digitalgoat.space)
- Telegram: [t.me/digital_goat](https://t.me/digital_goat) · WhatsApp: [+995 591 99 44 94](https://wa.me/995591994494)
- Discord: [discord.gg/raqmTTFnsu](https://discord.gg/raqmTTFnsu)
- X: [@digitalgoat_io](https://x.com/digitalgoat_io) · LinkedIn: [digitalgoatspace](https://www.linkedin.com/company/digitalgoatspace/)
- Dribbble: [digitalgoat_space](https://dribbble.com/digitalgoat_space) · Behance: [digitalgoat_space](https://www.behance.net/digitalgoat_space) · Instagram: [digitalgoat.space](https://www.instagram.com/digitalgoat.space)

Bugs and feature requests for the open-source package: [GitHub issues](https://github.com/digitalgoat-space/astro-player/issues).
