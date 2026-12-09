# Heilsarmee Calendar

Webapp that turns the public event list of any Heilsarmee corps on
[heilsarmee.de](https://www.heilsarmee.de) into print-ready calendars and event
lists (PDF + JPG). Live at **https://ha-kalender.technocidal.com**.

## Features

- **Two layouts**: month calendar (landscape) or event list (portrait, all
  months on one page or one page per month, auto 2-column with dynamic font
  sizing)
- **Font picker**: curated fonts plus an optional "show all system fonts" mode.
  System fonts work in JPG and print output; vector PDF embeds matching fonts
- **Output**: JPG, vector PDF (selectable text), or print dialog
- **Paper formats**: A3 / A4

## How it works

1. **Pick a corps** — all locations come from heilsarmee.de's official
   interactive-map API, or paste a custom event-list URL
2. **Scrape** — the backend fetches the public event list server-side
   (heilsarmee.de sends no CORS headers)
3. **Render in your browser** — the result is exported as JPG or PDF
   entirely client-side

## Development

### Run locally

```bash
cd webapp
swift run App serve --hostname 0.0.0.0 --port 8080
# optional: VALKEY_URL=redis://localhost:6379 for a shared cache
# valkey: docker run -d -p 6379:6379 valkey/valkey:8
```

Tests: `swift test` (in `webapp/`).

A lightweight mock server (static files + sample API data, no Swift needed)
is available for frontend-only testing:

```bash
python3 mock_server.py   # serves on :8080
```

### Architecture

- **Backend**: Vapor 5 (Swift) — thin proxy that scrapes heilsarmee.de event
  lists (no CORS headers, so server-side) and serves static files. Results
  cached in Valkey for 2 h (in-memory fallback). Runs on Linux in Docker
  (`swift:6.4-jammy`).
- **Frontend**: vanilla JS — FullCalendar for the month grid, html-to-image
  for JPG capture (3× resolution), pdf-lib for vector PDF (embedded TTF fonts,
  selectable text, exact A3/A4 page sizes). All rendering is client-side.
- **Fonts**: the font picker uses the Local Font Access API on Chromium with
  a canvas-measurement fallback elsewhere. Vector PDF embeds DejaVu TTFs
  from CDN; system fonts only render in JPG/print output.
- **List layout**: portrait pages, always 2-column, font size binary-searched
  to fit the available page height (min 6pt). Print output suppresses browser
  headers/footers via empty `@page` margin boxes.

### Deploy

A prebuilt image is published on every push:

```bash
# with Valkey cache (recommended)
docker run -d -p 8080:8080 \
  -e VALKEY_URL=redis://valkey:6379 \
  --network ha-kalender \
  ghcr.io/technocidal/ha-kalender

docker run -d --name valkey --network ha-kalender valkey/valkey:8
```

Without Valkey the app falls back to an in-memory cache:

```bash
docker run -d -p 8080:8080 ghcr.io/technocidal/ha-kalender
```

Put a reverse proxy (Caddy, nginx, …) in front for HTTPS. CI
(`.github/workflows/ci.yml`) builds and publishes `latest` on main and
semver tags on `v*.*.*`.

<a href="https://0rwx.com">
    <img src="https://0rwx.com/static/AI-W.png" width="44"/>
</a>
