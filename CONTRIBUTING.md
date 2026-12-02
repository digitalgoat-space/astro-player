# Contributing to ASTRO

Thanks for your interest in ASTRO. Bug reports, ideas and pull requests are all welcome.

## Before you start

- **Bugs and feature ideas:** open an [issue](https://github.com/digitalgoat-space/astro-player/issues/new/choose) first, so we can agree on the approach before you write code.
- **Security problems:** don't open a public issue. See [SECURITY.md](SECURITY.md).
- **Paid custom work** (brand themes, custom skins or features): see [Custom work](ROADMAP.md#custom-work).

## Setup

You need **Node.js 20+** and **ffmpeg** (with `ffprobe`) on your `PATH`.

```sh
git clone https://github.com/digitalgoat-space/astro-player.git
cd astro-player
npm install
npm run dev        # example page at http://localhost:5174
```

The first `npm run dev` downloads one minute of *Tears of Steel* (Blender Foundation, CC BY 3.0)
and prepares it with `astro-media`. Later runs reuse it.

## Checks

Run these before you open a pull request. CI runs the same ones.

```sh
npm run typecheck
npm test           # builds synthetic test media on the first run
npm run build
```

## Rules for changes

ASTRO is used inside other people's pages, so a few rules keep it safe to drop in:

- **Isolation.** Every class is `astro-*`, state goes on `data-*` attributes, and nothing touches
  `:root`, `html` or `body`.
- **Tokens are public API.** Hosts override CSS custom properties on `.astro-player`. Adding a token
  is fine; renaming or removing one is a breaking change.
- **Semver.** `AstroPlayer`, `THEMES`, `TEMPORAL` and the exported types change only additively in a
  minor version.
- **Accessibility.** New controls need a label, keyboard access and a visible focus state, and new
  animations must respect `prefers-reduced-motion`.
- **No copyrighted media.** Don't commit video, audio or screenshots of third-party content. Test
  media is generated; demo media is downloaded at dev time and credited.

## Pull requests

1. Fork the repo and create a branch from `main` (`fix/mini-player-drag`, `feat/custom-theme`).
2. Keep each pull request to one change, with a clear title.
3. Describe what changed and why. For visual changes, add before/after screenshots or a short clip.
4. Add a line to `CHANGELOG.md` under *Unreleased*.

## Code of conduct

By taking part you agree to follow our [Code of Conduct](CODE_OF_CONDUCT.md).
