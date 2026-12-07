# Heilsarmee Calendar

Webapp that turns the public event list of any Heilsarmee corps on
[heilsarmee.de](https://www.heilsarmee.de) into print-ready monthly calendars
(PDF + JPG). Live at **https://ha-kalender.technocidal.com**.

## How it works

1. **Pick a corps** — all 46 locations come from heilsarmee.de's official
   interactive-map API, or paste a custom event-list URL
2. **Scrape** — the Vapor 5 (Swift) backend fetches the paginated public event
   list (heilsarmee.de sends no CORS headers, so this must happen server-side).
   Results are cached in **Valkey** for 2 h
3. **Render — in your browser**: FullCalendar draws the month, `html-to-image`
   produces the JPG (3× resolution), and pdf-lib draws a **true vector PDF**
   (exact A3/A4 landscape, one page per month, embedded DejaVu fonts, selectable
   text). No server-side rendering, no Playwright

The backend is a thin proxy + static file server; all rendering is client-side.

## Run locally

```bash
cd webapp
swift run App serve --hostname 0.0.0.0 --port 8080
# optional: VALKEY_URL=redis://localhost:6379 for a shared cache
# valkey: docker run -d -p 6379:6379 valkey/valkey:8
```

Tests: `swift test` (in `webapp/`).

## Deploy

CI (`.github/workflows/ci.yml`) runs tests and publishes
`ghcr.io/technocidal/ha-kalender` on every push (`latest` on main, semver on
`v*.*.*` tags). On **ialmenos** the service runs behind Caddy
(`ha-kalender.technocidal.com`) with Watchtower auto-updates; Valkey runs as a
sidecar container. See `../infrastructure/ialmenos/`.

## Print margins

Pages use 8mm top / 10mm sides / 14mm bottom — safely beyond the ~4.2mm
worst-case printer hardware margin (Brother/Epson specs) and the 13mm prepress
minimum (IngramSpark), so nothing gets clipped on printouts.

<a href="https://0rwx.com">
    <img src="https://0rwx.com/static/AI-W.png" width="44"/>
</a>
