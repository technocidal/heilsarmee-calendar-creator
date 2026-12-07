# Heilsarmee Leipzig Calendar PDF Generator

Scrapes the public event list from [heilsarmee.de/leipzig](https://www.heilsarmee.de/leipzig/termineveranstaltungen.html?view=list) and renders **one print-ready A3 landscape PDF per month** using FullCalendar.

## Usage

```bash
python3 generate_pdf.py --help
```

- `--paper A3|A4` — paper size (default: A3)
- `--font-title`, `--font-header`, `--font-day`, `--font-event` — override default font sizes
- `--list-path PATH` — URL path to the event list
- `--out-dir DIR` — output directory (default: output)
- `--start YYYY-MM` — first month (default: current month)
- `--end YYYY-MM` — last month (default: same as --start)
- `--no-time` — hide event times
- `--no-title` — hide the month title
- `--title TEXT` — custom title text (default: German month name + year)

## How it works

1. **Scrape** — `requests` + `BeautifulSoup` fetch all paginated upcoming events from the public list view (no login required)
2. **Render** — each month is rendered as a FullCalendar `dayGridMonth` page inside a headless Chromium (Playwright), styled to match the site's colours (`#c8102e` red, `#00486a` teal)
3. **Shrink-to-fit** — if a dense month overflows A3 height, a second render pass widens the viewport so the scaled-down content still fills the full page width
4. **Save** — individual month PDFs are saved with names like `2026-05 Kalender.pdf`

## Webapp

A client-side webapp (`webapp/`) lets anyone pick a Heilsarmee corps (all 46
listed via the official interactive-map API) and download PDF + JPG calendars.
Deployed on **ialmenos** at `https://ha-kalender.technocidal.com`.

**Architecture:** the backend is a thin **Vapor 5 (Swift)** server — it only
scrapes the event list (heilsarmee.de blocks cross-origin fetches, parsed with
SwiftSoup) and serves the static client. All rendering happens in the visitor's
browser: FullCalendar renders the month, `html-to-image` produces the JPG (3×
resolution), and the PDF is drawn as true vector via pdf-lib (exact A3/A4
landscape, one page per month). Scraped events are cached in-memory for 2 h.
No Playwright/Chromium needed.

```bash
cd webapp
swift run App serve --hostname 0.0.0.0 --port 8080   # local dev
```

### Build & push

```bash
cd webapp
./build-and-push            # pushes ghcr.io/technocidal/ha-kalender:latest
```

Watchtower on ialmenos picks up the new image automatically. The Caddyfile and
`docker-compose.yml` in `../infrastructure/ialmenos/` are already wired up.

### Run locally

```bash
cd webapp
pip install -r requirements.txt
python3 app.py              # → http://localhost:8080
```

<a href="https://0rwx.com">
    <img src="https://0rwx.com/static/AI-W.png" width="44"/>
</a>
