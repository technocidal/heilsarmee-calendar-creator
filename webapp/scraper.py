"""Server-side scraping only (CORS-blocked on heilsarmee.de).
Everything else — render, JPG, PDF — happens client-side."""

import re
import threading
import time
from urllib.parse import urlparse

import requests
from bs4 import BeautifulSoup

CACHE_TTL = 7200  # 2 hours
_cache: dict[str, tuple[float, object]] = {}
_cache_lock = threading.Lock()

CORPS_API = "https://www.heilsarmee.de/_interactive-map/index/6/16932/de"


def _cache_get(key: str):
    with _cache_lock:
        entry = _cache.get(key)
        if entry and time.time() - entry[0] < CACHE_TTL:
            return entry[1]
    return None


def _cache_set(key: str, value):
    with _cache_lock:
        _cache[key] = (time.time(), value)


def parse_site_url(url: str) -> tuple[str, str]:
    url = url.strip()
    if not url.startswith("http"):
        url = "https://" + url
    parsed = urlparse(url)
    return f"{parsed.scheme}://{parsed.netloc}", parsed.path or "/"


def fetch_corps() -> list[dict]:
    cached = _cache_get("corps")
    if cached is not None:
        return cached
    r = requests.get(CORPS_API, timeout=15, headers={"Accept": "application/json"})
    r.raise_for_status()
    data = r.json()
    corps = []
    for loc in data.get("locations", []):
        m = re.match(r"https?://www\.heilsarmee\.de/([a-z0-9-]+)\.html", loc.get("url", ""))
        if not m:
            continue
        slug = m.group(1)
        corps.append({
            "city": loc.get("address", {}).get("city", ""),
            "name": loc.get("name", ""),
            "slug": slug,
            "url": f"https://www.heilsarmee.de/{slug}/termineveranstaltungen.html",
        })
    corps.sort(key=lambda c: (c["city"].lower(), c["name"].lower()))
    _cache_set("corps", corps)
    return corps


def _fetch_page(base_url: str, list_path: str, page_num: int) -> BeautifulSoup:
    params = {"view": "list"}
    if page_num > 1:
        params["page_e"] = page_num
    r = requests.get(base_url + list_path, params=params, timeout=15)
    r.raise_for_status()
    return BeautifulSoup(r.text, "html.parser")


def _total_pages(soup: BeautifulSoup) -> int:
    nums = [int(a.text.strip()) for a in soup.select(".pagination__link a") if a.text.strip().isdigit()]
    return max(nums) if nums else 1


def _parse_events(soup: BeautifulSoup, show_time: bool) -> list[dict]:
    events = []
    for row in soup.select(".listing-row--event"):
        time_el = row.select_one("time")
        if not time_el:
            continue
        dt = time_el.get("datetime", "")
        title = (row.select_one(".listing-row__headline") or row).get_text(strip=True)
        if show_time:
            m = re.search(r"(\d{2}:\d{2})", time_el.get_text(strip=True))
            if m:
                title = f"{m.group(1)} {title}"
        events.append({"start": dt, "title": title})
    return events


def scrape_events(site_url: str, show_time: bool = True) -> list[dict]:
    base_url, list_path = parse_site_url(site_url)
    cache_key = f"events:{base_url}{list_path}:{show_time}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached
    first = _fetch_page(base_url, list_path, 1)
    pages = _total_pages(first)
    all_events = _parse_events(first, show_time)
    for p in range(2, pages + 1):
        all_events.extend(_parse_events(_fetch_page(base_url, list_path, p), show_time))
    _cache_set(cache_key, all_events)
    return all_events
