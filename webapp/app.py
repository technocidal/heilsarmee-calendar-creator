#!/usr/bin/env python3
"""Thin server: serves the static client + JSON endpoints for scraping.
All rendering (calendar, JPG, PDF) happens client-side in the browser."""

import os
import re
from datetime import datetime

from flask import Flask, jsonify, render_template, request

from scraper import fetch_corps, scrape_events

app = Flask(__name__, static_folder="static", template_folder="templates")


@app.route("/")
def index():
    return render_template("index.html", default_month=datetime.today().strftime("%Y-%m"))


@app.route("/api/corps")
def api_corps():
    try:
        return jsonify(fetch_corps())
    except Exception as e:
        return jsonify({"error": str(e)}), 502


@app.route("/api/events")
def api_events():
    """Scrape events for a Heilsarmee event-list URL. Cached 2h server-side."""
    site_url = (request.args.get("url") or "").strip()
    if not site_url:
        return jsonify({"error": "Parameter 'url' fehlt."}), 400
    if not re.match(r"^https?://", site_url):
        return jsonify({"error": "Ungültige URL."}), 400
    show_time = request.args.get("time", "1") != "0"
    try:
        events = scrape_events(site_url, show_time=show_time)
        return jsonify({"count": len(events), "events": events})
    except Exception as e:
        return jsonify({"error": str(e)}), 502


@app.route("/healthz")
def healthz():
    return "ok"


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 8080)))
