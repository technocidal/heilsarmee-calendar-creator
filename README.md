# Heilsarmee Calendar

Webapp that turns the public event list of any Heilsarmee corps on
[heilsarmee.de](https://www.heilsarmee.de) into print-ready calendars and event
lists (PDF + JPG).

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
# optional: LOG_LEVEL=debug to also log requests and routine startup details
# (default threshold is info; warnings/errors are always shown)
```

Tests: `swift test` (in `webapp/`).

### MCP server

The app speaks MCP (Model Context Protocol) on three transports:

**stdio** (local MCP clients — Claude Desktop, pi, etc.):

```bash
swift run App mcp
```

**HTTP** (streamable HTTP, mounted at `/mcp` on the running web server):

```
POST http://localhost:8080/mcp
```

**WebMCP** (browser-integrated agents — Chrome 149+, Brave Leo, ChatGPT Desktop):
the web page registers tools via `document.modelContext` (`webmcp.js`), reusing
the exact same pdf-lib rendering pipeline as the UI — no duplicated logic.

Tools (all three transports):

- **`list_corps`** — all Heilsarmee corps with city, name, slug, and event-list URL (JSON)
- **`get_events`** — scrape a corps event list by URL; args: `url` (required), `time` (optional bool)
- **`generate_pdf`** — scrape events and generate a print-ready PDF; args: `url` (required), `corps`/`title`, `layout` (`list`|`calendar`), `paper` (`A4`|`A3`), `time` (bool), `start_month`/`end_month` (`YYYY-MM`, default: current month). Returns the PDF as an **embedded MCP resource** (blob, `application/pdf`) plus a **resource link** to a secret download URL (`/dl/<random token>`, served from the cache) and a text item with JSON metadata (`size_bytes`, `event_count`, `download_url`, `filename`).

`generate_pdf` (stdio/HTTP) renders via a Node sidecar (`renderer-server.mjs`,
started by `docker-entrypoint.sh`) that runs **`Public/pdf-render.mjs` — the exact
same module the web UI uses** — so MCP output is pixel-identical to the web download.
The WebMCP `generate_pdf` delegates to the browser's renderer directly. Renderer URL
and public base URL are configurable via `PDF_RENDERER_URL` (default
`http://127.0.0.1:3001/render`) and `PUBLIC_URL`. For local stdio use, run
`node webapp/renderer-server.mjs` alongside `swift run App mcp`.

### Architecture

- **Backend**: Vapor 5 (Swift) — thin proxy that scrapes heilsarmee.de event
  lists (no CORS headers, so server-side) and serves static files. Results
  cached in Valkey for 2 h (in-memory fallback). Runs on Linux in Docker
  (`swift:6.4-jammy`), alongside a Node 20 sidecar that renders MCP PDFs with the
  shared `Public/pdf-render.mjs` module.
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
