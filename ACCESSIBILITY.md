# Accessibility

ASTRO is built to be used by everyone: with a mouse, a touch screen, a keyboard or a screen reader.
A video player sits inside other people's products, so accessibility is part of the design, not an
add-on.

## What ASTRO supports

- **Full keyboard use.** Every control works from the keyboard, with a visible focus state. See the
  [keyboard map](README.md#keyboard): Space / K, arrows, J / L, M, F, I, C, 0–9, Home, End and Esc.
- **Labelled controls.** Every button, slider and panel has an accessible name and the right role
  (`slider`, `switch`, `menu`, `radiogroup`), so screen readers announce what it is and its state.
- **Live announcements.** Changes that happen without a click, such as volume, seeking and connection
  state, are announced to screen readers.
- **Captions and transcript.** Subtitle tracks from WebVTT, a draggable subtitle plate that can be moved
  away from important parts of the picture, and a full transcript panel.
- **Reduced motion.** Every animation honours `prefers-reduced-motion`. With it on, the HUD, panels and
  Time Warp effects switch to simple fades or no motion at all.
- **Comfortable targets.** Controls are sized to be easy to hit with a finger or a quick mouse movement.
- **Feedback without the HUD.** Volume and seeking show a visible readout even when the controls are
  hidden.

## Supported environments

ASTRO targets current evergreen browsers: Chrome / Edge, Safari and Firefox, on desktop and mobile.
Screen reader testing is ongoing; reports from users of
VoiceOver, NVDA, JAWS and TalkBack are especially welcome.

## Known limitations

- **No formal audit yet.** ASTRO follows WCAG 2.2 practices but has not been through an independent
  accessibility audit.
- **English only.** UI labels and `aria-label`s are in English. Translations are on the
  [roadmap](ROADMAP.md).
- **Fixed keymap.** Keyboard shortcuts can't be remapped yet.
- **The picture itself.** ASTRO can't make the video content accessible on its own: captions,
  transcripts and audio description depend on the media you provide.

## Report a barrier

If something in ASTRO is hard or impossible to use, please tell us.

- Open an [issue](https://github.com/digitalgoat-space/astro-player/issues/new/choose) and mention
  **accessibility** in the title, with your browser, operating system and any assistive technology you use.
- Or email [connect@digitalgoat.space](mailto:connect@digitalgoat.space).

Accessibility issues are treated as bugs and are prioritised.
