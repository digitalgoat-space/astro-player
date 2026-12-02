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

1. The GitHub repo and the first CI run.
2. README screenshot / GIF, `CHANGELOG.md` date, npm publish of 0.1.0.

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

ASTRO is open source under the MIT license and free to use in any project. For teams that need
more, **DIGITALGOAT** designs and builds custom themes, skins and features on top of it.

### What we build

- **Brand themes.** Your colours as an accent theme, your typefaces through `--font-display`,
  `--font-title` and `--font-label`.
- **Custom skins.** Layout and styling beyond the token set, built from your Figma file or a reference.
- **Custom features.** New panels and controls, analytics, chapters or subtitles from your API,
  DRM sources, or any behaviour your product needs.
- **Integration.** Setting the player up in your site or app and preparing your media with `astro-media`.

### Where the work lives

- **In ASTRO.** Improvements that help everyone are released in the package, and you receive them
  in a regular version. This is usually the faster and more affordable route.
- **In your codebase.** Brand themes and features specific to your product stay in your code or a
  private fork, and never enter this repository.

We agree on the right option for each project before work starts.

### How a project runs

1. **Brief:** what you need, where the player will live, design files and timeline.
2. **Proposal:** scope, estimate and where the work will live.
3. **Build:** with a live preview you review along the way.
4. **Delivery:** a new ASTRO release, or code handed over to your team.

### Get in touch

- Website: [digitalgoat.space](https://digitalgoat.space) · Project enquiries: [digitalgoat.space/connect](https://digitalgoat.space/connect)
- Email: [connect@digitalgoat.space](mailto:connect@digitalgoat.space)
- Telegram: [t.me/digital_goat](https://t.me/digital_goat) · Discord: [discord.gg/raqmTTFnsu](https://discord.gg/raqmTTFnsu)
- X: [@digitalgoat_io](https://x.com/digitalgoat_io) · LinkedIn: [digitalgoatspace](https://www.linkedin.com/company/digitalgoatspace/)

Bugs and feature requests for the open-source package go to [GitHub issues](https://github.com/digitalgoat-space/astro-player/issues).
