import { toJpeg } from "html-to-image";
import {
  GERMAN_MONTHS, CURATED_FONTS, fontCssStack, paperFor,
  expandMonths, monthLabel, listRangeLabel, formatEventDate, sortedEventsInRange,
  renderPdf,
} from "./pdf-render.mjs";

const JPG_PIXEL_RATIO = 3;   // same 3× quality as before
const PREVIEW_RATIO = 0.45;  // low-res preview images

// ── State ────────────────────────────────────────────────────────────────────
let events = [];       // scraped events
let months = [];       // ["2026-12", …]
let renderNodes = [];  // [{month, label, node}] full-size offscreen nodes

// ── DOM helpers ──────────────────────────────────────────────────────────────
const $ = (id) => document.getElementById(id);

// localStorage wrapper that never throws (private mode, quota, …)
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};

function fillSelect(sel, values, labels, selected) {
  sel.innerHTML = "";
  values.forEach((v, i) => {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = labels ? labels[i] : v;
    if (v === selected) o.selected = true;
    sel.appendChild(o);
  });
}

function monthRange() {
  const start = $("start_year").value + "-" + $("start_month").value;
  let end = $("end_year").value + "-" + $("end_month").value;
  if (end < start) end = start;
  return { start, end };
}

function getOptions() {
  const corpsVal = $("corps_select").value;
  return {
    site_url: (corpsVal && corpsVal !== "__custom__") ? corpsVal : $("site_url").value.trim(),
    paper: $("paper").value,
    format: $("format").value,
    layout: $("layout").value,
    list_scope: $("list_scope").value,
    show_time: $("show_time").checked,
    show_title: $("show_title").checked,
    title: $("title").value.trim() || null,
    font_family: $("font_family").value || null,
  };
}

function setStatus(msg, isError = false) {
  const s = $("status");
  s.classList.remove("hidden");
  $("status-message").textContent = msg;
  $("status-message").style.color = isError ? "#c8102e" : "";
}

// TelemetryDeck pageviews are sent automatically by the websdk <script> in index.html.

// ── Year/month dropdowns ─────────────────────────────────────────────────────
{
  const now = new Date();
  const curYear = now.getFullYear();
  const [defY, defM] = (window.DEFAULT_MONTH || "").split("-").map(Number);
  const years = [];
  for (let y = curYear - 1; y <= curYear + 2; y++) years.push(y);
  const months = [];
  for (let m = 1; m <= 12; m++) months.push(String(m).padStart(2, "0"));
  fillSelect($("start_year"), years, null, defY);
  fillSelect($("start_month"), months, GERMAN_MONTHS, String(defM).padStart(2, "0"));
  fillSelect($("end_year"), years, null, defY);
  fillSelect($("end_month"), months, GERMAN_MONTHS, String(defM).padStart(2, "0"));
}

// ── Corps dropdown ───────────────────────────────────────────────────────────
const corpsSelect = $("corps_select");
fetch("/api/corps")
  .then(r => r.json())
  .then(corps => {
    corpsSelect.innerHTML = "";
    const custom = document.createElement("option");
    custom.value = "__custom__";
    custom.textContent = "— Eigene URL eingeben —";
    corpsSelect.appendChild(custom);
    for (const c of corps) {
      const o = document.createElement("option");
      o.value = c.url;
      const cleaned = c.name.replace(/^(Gemeinde|Die Heilsarmee in)\s*/i, "").trim();
      // avoid "Dresden — Dresden": if the name is just the city, show the city once
      o.textContent = cleaned.toLowerCase() === c.city.toLowerCase()
        ? c.city
        : `${c.city} — ${cleaned}`;
      corpsSelect.appendChild(o);
    }
    // preselect: ?corps=<slug> > last used (localStorage) > Leipzig.
    // localStorage survives the page reloads mobile browsers do on app switch.
    const wantedSlug = new URLSearchParams(location.search).get("corps");
    const saved = store.get("corps_url");
    let match = wantedSlug ? corps.find(c => c.slug === wantedSlug) : null;
    if (!match && saved && saved !== "__custom__") match = corps.find(c => c.url === saved);
    if (!match && saved !== "__custom__") match = corps.find(c => c.slug === "leipzig");
    corpsSelect.value = match ? match.url : "__custom__";
    if (!match) {
      const savedUrl = store.get("site_url");
      if (savedUrl) $("site_url").value = savedUrl;
    }
    $("custom_url_field").classList.toggle("hidden", corpsSelect.value !== "__custom__");
  })
  .catch(() => { corpsSelect.innerHTML = '<option value="__custom__">— Eigene URL eingeben —</option>'; });

corpsSelect.addEventListener("change", () => {
  const isCustom = corpsSelect.value === "__custom__" || !corpsSelect.value;
  $("custom_url_field").classList.toggle("hidden", !isCustom);
  if (!isCustom) {
    $("site_url").value = corpsSelect.value;
    store.set("corps_url", corpsSelect.value);
  } else {
    store.set("corps_url", "__custom__");
  }
});

$("site_url").addEventListener("input", () => store.set("site_url", $("site_url").value));

// ── Font picker ──────────────────────────────────────────────────────────────
const fontSelect = $("font_family");
const systemFontsCheckbox = $("show_system_fonts");

function addFontOption(value, label, style) {
  const o = document.createElement("option");
  o.value = value;
  o.textContent = label;
  if (style) o.style.fontFamily = style;
  fontSelect.appendChild(o);
}

function populateCuratedFonts() {
  fontSelect.innerHTML = "";
  for (const f of CURATED_FONTS) {
    addFontOption(f.label, f.label, f.css);
  }
}

// Detect installed system fonts. queryLocalFonts() is Chromium-only; on other
// browsers we fall back to a canvas-based probe of a small candidate list.
async function detectSystemFonts() {
  // Preferred: Local Font Access API (Chrome/Edge 103+)
  if ("queryLocalFonts" in window) {
    try {
      const fonts = await queryLocalFonts();
      const names = [...new Set(fonts.map(f => f.family))].sort((a, b) => a.localeCompare(b, "de"));
      return names;
    } catch { /* permission denied or unsupported — fall through */ }
  }
  // Fallback: canvas measurement probe against common font names
  const candidates = [
    "Arial","Helvetica","Helvetica Neue","Times New Roman","Times","Georgia","Courier New",
    "Verdana","Trebuchet MS","Comic Sans MS","Impact","Palatino","Garamond","Bookman",
    "Arial Black","Tahoma","Calibri","Cambria","Candara","Consolas","Constantia","Corbel",
    "Segoe UI","Roboto","Open Sans","Lato","Montserrat","Inter","Noto Sans","Noto Serif",
    "Source Sans Pro","PT Sans","PT Serif","Ubuntu","Fira Sans","IBM Plex Sans",
    "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji","System UI","San Francisco",
    "SF Pro Text","SF Pro Display","Helvetica Neue DeskInterface","Lucida Grande","Geneva",
    "Palatino Linotype","Book Antiqua","MS Sans Serif","MS Serif","Wingdings","Symbol",
    "DejaVu Sans","DejaVu Serif","DejaVu Sans Mono","Liberation Sans","Liberation Serif",
    "Liberation Mono","Noto Sans Mono","Noto Serif Display","Charter","Optima","Futura",
    "Century Gothic","Franklin Gothic","Gill Sans","Rockwell","Courier","Monaco","Andale Mono",
  ];
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const testText = "mmmmmmmmmmlliiiiii";
  ctx.font = "72px monospace";
  const baseline = ctx.measureText(testText).width;
  const found = [];
  for (const name of candidates) {
    ctx.font = `72px "${name}", monospace`;
    if (ctx.measureText(testText).width !== baseline) found.push(name);
  }
  return found;
}

async function populateSystemFonts() {
  fontSelect.innerHTML = "";
  const loading = document.createElement("option");
  loading.value = "";
  loading.textContent = "Lade Systemschriftarten…";
  fontSelect.appendChild(loading);
  fontSelect.disabled = true;
  try {
    const names = await detectSystemFonts();
    fontSelect.innerHTML = "";
    if (names.length === 0) {
      const none = document.createElement("option");
      none.value = "";
      none.textContent = "(Keine Systemschriftarten erkannt — Browser unterstützt es nicht)";
      fontSelect.appendChild(none);
    } else {
      for (const name of names) {
        addFontOption(name, name, `"${name}"`);
      }
    }
  } catch {
    fontSelect.innerHTML = '<option value="">(Fehler beim Laden der Schriftarten)</option>';
  } finally {
    fontSelect.disabled = false;
  }
}

populateCuratedFonts();

systemFontsCheckbox.addEventListener("change", () => {
  if (systemFontsCheckbox.checked) populateSystemFonts();
  else populateCuratedFonts();
});

// Show/hide the list scope dropdown based on layout selection
$("layout").addEventListener("change", () => {
  $("list_scope_field").classList.toggle("hidden", $("layout").value !== "list");
});

// ── Calendar rendering (client-side FullCalendar) ────────────────────────────
function buildCalendarEl(month, label, paper, opts, mode) {
  // mode: "px" → fixed pixel size for image capture; "mm" → mm size for print
  const p = paperFor(opts.layout, paper);
  const el = document.createElement("div");
  el.className = "cal-page";
  // attach to the document BEFORE cal.render() — FullCalendar measures the
  // container at render time and computes 0 column widths when detached
  const host = mode === "px" ? $("render-root") : $("print-root");
  host.appendChild(el);
  if (mode === "px") {
    el.style.width = p.w + "px";
    el.style.height = p.h + "px";
  } else {
    el.style.width = p.mmW + "mm";
    el.style.height = p.mmH + "mm";
  }
  el.innerHTML = `
    <h1 class="cal-title" ${opts.show_title ? "" : 'style="display:none"'}>${escapeHtml(label)}</h1>
    <div class="cal-mount"></div>`;
  const fontStack = fontCssStack(opts.font_family);
  const style = document.createElement("style");
  style.textContent = `
    .cal-page { background:#fff; display:flex; flex-direction:column; padding:8mm 10mm 14mm; gap:1mm; box-sizing:border-box; overflow:hidden;
                -webkit-print-color-adjust:exact; print-color-adjust:exact; ${fontStack ? `font-family:${fontStack};` : ""} }
    .cal-title { text-align:center; color:#c8102e; font-size:${p.fontTitle}pt; }
    .cal-mount { flex:1 1 auto; min-height:0; }
    .cal-page .fc-col-header-cell-cushion { font-weight:bold; font-size:${p.fontHeader}pt; }
    .cal-page .fc-daygrid-day-number { font-size:${p.fontDay}pt; }
    .cal-page .fc-day-today { background:transparent !important; }
    .cal-page .fc-daygrid-event { background:#00486a; border:1.5pt solid #00486a; white-space:normal !important; }
    .cal-page .fc-event-title { font-size:${p.fontEvent}pt; white-space:normal !important; }
    .cal-page .fc-daygrid-day-events { overflow:hidden; }
    .cal-page .ev-time { font-weight:bold; }`;
  el.appendChild(style);

  const mount = el.querySelector(".cal-mount");
  const fcHeight = "100%";
  const cal = new FullCalendar.Calendar(mount, {
    initialView: "dayGridMonth",
    initialDate: month + "-01",
    locale: "de",
    firstDay: 1,
    timeZone: "Europe/Berlin",
    events: events,
    height: fcHeight,
    fixedWeekCount: false,
    dayMaxEvents: false,
    eventDisplay: "block",
    showNonCurrentDates: false,
    headerToolbar: false,
    dayHeaderFormat: { weekday: "long" },
    eventContent: (arg) => {
      const m = arg.event.title.match(/^([0-9]{2}:[0-9]{2}) ([^]*)/);
      const div = document.createElement("div");
      if (m) {
        const t = document.createElement("strong");
        t.className = "ev-time";
        t.textContent = m[1];
        div.appendChild(t);
        div.appendChild(document.createTextNode(" " + m[2]));
      } else {
        div.textContent = arg.event.title;
      }
      return { domNodes: [div] };
    },
  });
  cal.render();
  // hide pills clipped by cell boundary
  setTimeout(() => {
    el.querySelectorAll(".fc-daygrid-day").forEach(day => {
      const eventsEl = day.querySelector(".fc-daygrid-day-events");
      if (!eventsEl) return;
      const limit = eventsEl.getBoundingClientRect().bottom;
      eventsEl.querySelectorAll(".fc-daygrid-event-harness").forEach(h => {
        const pill = h.querySelector(".fc-daygrid-event") || h;
        if (pill.getBoundingClientRect().bottom > limit + 1) h.style.visibility = "hidden";
      });
    });
  }, 100);
  return el;
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
}

// ── List layout: DOM rendering (for JPG capture & print) ────────────────────
function buildListEl(label, paper, opts, range, mode) {
  const p = paperFor("list", paper);
  const el = document.createElement("div");
  el.className = "cal-page list-page";
  const host = mode === "px" ? $("render-root") : $("print-root");
  host.appendChild(el);
  if (mode === "px") {
    el.style.width = p.w + "px";
    el.style.height = p.h + "px";
  } else {
    el.style.width = p.mmW + "mm";
    el.style.height = p.mmH + "mm";
  }

  const sorted = sortedEventsInRange(events, range);
  // group by date
  const byDate = [];
  for (const ev of sorted) {
    const key = ev.start.slice(0, 10);
    const last = byDate[byDate.length - 1];
    if (last && last.date === key) last.items.push(ev);
    else byDate.push({ date: key, items: [ev] });
  }

  const titleHtml = opts.show_title
    ? `<h1 class="cal-title">${escapeHtml(label)}</h1>` : "";
  const rowsHtml = byDate.map(g => {
    const dateStr = formatEventDate(g.date);
    const itemsHtml = g.items.map(ev => {
      const m = opts.show_time ? ev.title.match(/^(\d{2}:\d{2})\s+(.*)$/) : null;
      const time = m ? m[1] : "";
      const text = m ? m[2] : ev.title;
      return `<li><span class="ev-time">${escapeHtml(time)}</span>${escapeHtml(text)}</li>`;
    }).join("");
    return `<div class="list-date-row"><div class="list-date">${escapeHtml(dateStr)}</div><ul class="list-events">${itemsHtml}</ul></div>`;
  }).join("");

  // Estimate if content fits on one column: portrait pages are taller,
  // Always 2 columns for maximum information density
  const rowCount = byDate.length;
  const useTwoCols = rowCount > 8; // only go single-column for very few events

  el.innerHTML = `
    ${titleHtml}
    <div class="list-body ${useTwoCols ? "two-cols" : ""}">
      ${rowsHtml || '<p class="list-empty">Keine Termine im gewählten Zeitraum.</p>'}
    </div>`;
  const fontStack = fontCssStack(opts.font_family);
  const style = document.createElement("style");
  style.textContent = `
    .cal-page { background:#fff; display:flex; flex-direction:column; padding:8mm 10mm 14mm; box-sizing:border-box; overflow:hidden;
                -webkit-print-color-adjust:exact; print-color-adjust:exact; ${fontStack ? `font-family:${fontStack};` : ""} }
    .cal-title { text-align:center; color:#c8102e; font-size:${p.fontTitle}pt; margin-bottom:8mm; }
    .list-body { flex:1 1 auto; overflow:hidden; }
    .list-body.two-cols { column-count:2; column-gap:10mm; column-fill:balance; }
    .list-date-row { display:flex; gap:5mm; margin-bottom:3.5mm; break-inside:avoid; }
    .list-date { font-weight:bold; font-size:${p.fontDay}pt; color:#00486a; min-width:38mm; flex-shrink:0; }
    .list-events { list-style:none; margin:0; padding:0; flex:1; }
    .list-events li { font-size:${p.fontEvent}pt; margin-bottom:1.5mm; line-height:1.4; }
    .list-events .ev-time { font-weight:bold; margin-right:2mm; }
    .list-empty { font-size:${p.fontDay}pt; color:#6e6e73; text-align:center; margin-top:20mm; }`;
  el.appendChild(style);
  return el;
}

// ── Render all months offscreen at full res ──────────────────────────────────
function renderAll(opts, range) {
  const root = $("render-root");
  root.innerHTML = "";
  renderNodes = [];
  months = expandMonths(range.start, range.end);
  if (opts.layout === "list") {
    if (opts.list_scope === "per_month") {
      for (const month of months) {
        const mRange = { start: month, end: month };
        const label = monthLabel(month, opts.title);
        const node = buildListEl(label, opts.paper, opts, mRange, "px");
        renderNodes.push({ month, label, node });
      }
    } else {
      const label = listRangeLabel(range, opts.title);
      const node = buildListEl(label, opts.paper, opts, range, "px");
      renderNodes.push({ month: range.start, label, node });
    }
  } else {
    const p = paperFor(opts.layout, opts.paper);
    for (const month of months) {
      const label = monthLabel(month, opts.title);
      const node = buildCalendarEl(month, label, opts.paper, opts, "px");
      renderNodes.push({ month, label, node });
    }
  }
}

// ── Preview (low-res JPG per month, shown inline) ───────────────────────────
async function showPreview() {
  const gallery = $("preview-gallery");
  gallery.innerHTML = "";
  const isList = $("layout").value === "list";
  $("preview-count").textContent = isList
    ? `(${renderNodes.length} Seite${renderNodes.length > 1 ? "n" : ""})`
    : `(${renderNodes.length} Monat${renderNodes.length > 1 ? "e" : ""})`;
  for (const { label, node } of renderNodes) {
    setStatus(`Vorschau: ${label}…`);
    const dataUrl = await toJpeg(node, { pixelRatio: PREVIEW_RATIO, quality: 0.9, backgroundColor: "#ffffff" });
    const fig = document.createElement("figure");
    fig.className = "preview-item";
    const cap = document.createElement("figcaption");
    cap.textContent = label;
    const img = document.createElement("img");
    img.src = dataUrl;
    img.alt = `Vorschau ${label}`;
    fig.appendChild(cap);
    fig.appendChild(img);
    gallery.appendChild(fig);
  }
}

// ── JPG download (full 3× res) ─────────────────────────────────────────────
function triggerDownload(dataUrl, filename) {
  // iOS Safari ignores a.download on data: URLs and chokes on multi-MB data URLs —
  // convert to a Blob object URL first, which downloads reliably on mobile
  const a = document.createElement("a");
  a.download = filename;
  if (dataUrl.startsWith("data:")) {
    const [meta, b64] = dataUrl.split(",");
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    a.href = URL.createObjectURL(new Blob([bytes], { type: meta.split(":")[1].split(";")[0] }));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  } else {
    a.href = dataUrl;
    a.click();
  }
}

async function downloadJpgs() {
  for (const { label, node } of renderNodes) {
    setStatus(`JPG: ${label}…`);
    const dataUrl = await toJpeg(node, { pixelRatio: JPG_PIXEL_RATIO, quality: 0.98, backgroundColor: "#ffffff" });
    triggerDownload(dataUrl, label.replace(/\s+/g, "_") + ".jpg");
    await new Promise(r => setTimeout(r, 500)); // let each download start
  }
}

// ── Vector PDF via the shared renderer (pdf-render.mjs — the exact same code
// the Node sidecar runs for the MCP generate_pdf tool) ───────────────────────
async function generatePdfBytes(opts) {
  return renderPdf(events, opts, monthRange());
}

async function downloadPdf(opts) {
  const { bytes, label } = await generatePdfBytes(opts);
  const fname = label.replace(/\s+/g, "_") + ".pdf";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  a.download = fname;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ── Vector PDF via print dialog (secondary; dialog defaults may vary) ────────
function printPdf(opts) {
  const printRoot = $("print-root");
  printRoot.innerHTML = "";
  const p = paperFor(opts.layout, opts.paper);

  const orientation = opts.layout === "list" ? "portrait" : "landscape";
  // Explicitly empty all margin boxes to suppress browser header/footer
  // (URL, date, page numbers) that some browsers add despite margin:0
  $("print-page-size").textContent =
    `@page { size: ${p.mmW}mm ${p.mmH}mm; margin: 0;
      @top-left { content: none; } @top-center { content: none; } @top-right { content: none; }
      @bottom-left { content: none; } @bottom-center { content: none; } @bottom-right { content: none; }
    }`;
  const range = monthRange();
  if (opts.layout === "list") {
    if (opts.list_scope === "per_month") {
      for (const month of months) {
        const mRange = { start: month, end: month };
        const label = monthLabel(month, opts.title);
        const page = buildListEl(label, opts.paper, opts, mRange, "mm");
        page.classList.add("print-page");
      }
    } else {
      const label = listRangeLabel(range, opts.title);
      const page = buildListEl(label, opts.paper, opts, range, "mm");
      page.classList.add("print-page");
    }
  } else {
    for (const month of months) {
      const label = monthLabel(month, opts.title);
      const page = buildCalendarEl(month, label, opts.paper, opts, "mm");
      page.classList.add("print-page");
    }
  }
  setStatus("Druckdialog geöffnet — als PDF speichern…");
  setTimeout(() => window.print(), 300);
}

// ── Events (form submit / preview) ─────────────────────────────────────────
async function loadAndRender() {
  const opts = getOptions();
  const range = monthRange();
  if (!opts.site_url) throw new Error("Bitte zuerst ein Korps wählen oder eine URL eingeben.");
  setStatus("Lade Veranstaltungen…");
  const res = await fetch(`/api/events?url=${encodeURIComponent(opts.site_url)}&time=${opts.show_time ? 1 : 0}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Fehler beim Laden der Termine.");
  events = data.events;
  setStatus(`${data.count} Veranstaltungen geladen. Rendere Kalender…`);
  renderAll(opts, range);
  await new Promise(r => setTimeout(r, 600)); // let FullCalendar settle
  return opts;
}

const previewBtn = $("preview-btn");
if (previewBtn) previewBtn.addEventListener("click", async () => {
  previewBtn.disabled = true;
  try {
    const opts = await loadAndRender();
    $("preview").classList.remove("hidden");
    await showPreview();
    $("download-row").classList.remove("hidden");
    $("print-alt")?.classList.remove("hidden");
    const showPdf = opts.format !== "jpg";
    const showJpg = opts.format !== "pdf";
    $("jpg-btn").classList.toggle("hidden", !showJpg);
    $("pdf-btn").classList.toggle("hidden", !showPdf);
    $("print-alt")?.classList.toggle("hidden", !showPdf);
    setStatus("Vorschau bereit — JPG/PDF unten herunterladen.");
  } catch (err) {
    setStatus("❌ " + err.message, true);
  } finally {
    previewBtn.disabled = false;
  }
});

$("gen-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("submit-btn");
  btn.disabled = true;
  try {
    const opts = await loadAndRender();
    $("preview").classList.remove("hidden");
    await showPreview();
    $("download-row").classList.remove("hidden");
    $("print-alt")?.classList.toggle("hidden", opts.format === "jpg");
    $("jpg-btn").classList.toggle("hidden", opts.format === "pdf");
    $("pdf-btn").classList.toggle("hidden", opts.format === "jpg");
    setStatus("Fertig — unten herunterladen oder drucken.");
  } catch (err) {
    setStatus("❌ " + err.message, true);
  } finally {
    btn.disabled = false;
  }
});

$("jpg-btn").addEventListener("click", async () => {
  $("jpg-btn").disabled = true;
  try { await downloadJpgs(); setStatus("JPGs heruntergeladen."); }
  catch (err) { setStatus("❌ " + err.message, true); }
  finally { $("jpg-btn").disabled = false; }
});

$("pdf-btn").addEventListener("click", async () => {
  $("pdf-btn").disabled = true;
  try { await downloadPdf(getOptions()); setStatus("PDF heruntergeladen."); }
  catch (err) { setStatus("❌ " + err.message, true); }
  finally { $("pdf-btn").disabled = false; }
});

$("print-btn")?.addEventListener("click", () => {
  printPdf(getOptions());
});

// ── WebMCP bridge ────────────────────────────────────────────────────────────
// Expose internals so webmcp.js can register tools that reuse this module's
// rendering pipeline (no duplicated logic).
window.__haKalender = {
  getOptions,
  loadAndRender,
  generatePdfBytes,
  monthRange,
  expandMonths,
};
window.__haKalenderReady = true;
