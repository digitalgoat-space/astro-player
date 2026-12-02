# Security Policy

## Supported versions

| Version | Supported |
| ------- | --------- |
| 0.1.x   | Yes       |
| < 0.1   | No        |

## Reporting a vulnerability

Please **do not open a public issue** for security problems.

Report privately through either channel:

- GitHub: [Report a vulnerability](https://github.com/digitalgoat-space/astro-player/security/advisories/new)
  (Security tab → "Report a vulnerability")
- Email: connect@digitalgoat.space

Include the affected version, steps to reproduce, and the impact you expect.

You will get a reply within 7 days. Once the issue is confirmed, a fix is released and the
advisory is published with credit to the reporter, unless you ask to stay anonymous.

## Scope

In scope:

- The `astro-player` React component and its stylesheets
- The `astro-media` CLI (`bin/astro-media.mjs`)

Out of scope — please report these upstream:

- Video.js (`@videojs/react`, `@videojs/spf`): https://github.com/videojs/video.js
- ffmpeg, which `astro-media` calls but does not ship
- React and other peer dependencies
