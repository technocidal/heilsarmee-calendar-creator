import { toJpeg } from "https://cdn.jsdelivr.net/npm/html-to-image@1.11.13/+esm";
import { PDFDocument, rgb } from "https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/+esm";
import fontkit from "https://cdn.jsdelivr.net/npm/@pdf-lib/fontkit@1.1.1/+esm";

// ── Constants ────────────────────────────────────────────────────────────────
const GERMAN_MONTHS = ["Januar","Februar","März","April","Mai","Juni","Juli","August","September","Oktober","November","Dezember"];

// Curated fonts shown by default. `pdf` key maps to a TTF pair we can embed in
// vector PDF; null → fall back to DejaVu Sans for PDF (system font still used for JPG/print).
const CURATED_FONTS = [
  { label: "Standard (DejaVu Sans)", css: "'DejaVu Sans', sans-serif", pdf: "dejavu-sans" },
  { label: "DejaVu Serif", css: "'DejaVu Serif', serif", pdf: "dejavu-serif" },
  { label: "DejaVu Sans Mono", css: "'DejaVu Sans Mono', monospace", pdf: "dejavu-mono" },
  { label: "Arial / Helvetica", css: "Arial, Helvetica, sans-serif", pdf: null },
  { label: "Georgia", css: "Georgia, 'Times New Roman', serif", pdf: null },
  { label: "Times New Roman", css: "'Times New Roman', Times, serif", pdf: null },
  { label: "Courier New", css: "'Courier New', Courier, monospace", pdf: null },
  { label: "Verdana", css: "Verdana, Geneva, sans-serif", pdf: null },
  { label: "Trebuchet MS", css: "'Trebuchet MS', sans-serif", pdf: null },
];
// TTF URLs for vector PDF embedding (fontkit needs real TTF/OTF, not WOFF2)
const PDF_FONT_URLS = {
  "dejavu-sans": {
    regular: "https://cdn.jsdelivr.net/npm/dejavu-fonts-ttf@2.37.3/ttf/DejaVuSans.ttf",
    bold:    "https://cdn.jsdelivr.net/npm/dejavu-fonts-ttf@2.37.3/ttf/DejaVuSans-Bold.ttf",
  },
  "dejavu-serif": {
    regular: "https://cdn.jsdelivr.net/npm/dejavu-fonts-ttf@2.37.3/ttf/DejaVuSerif.ttf",
    bold:    "https://cdn.jsdelivr.net/npm/dejavu-fonts-ttf@2.37.3/ttf/DejaVuSerif-Bold.ttf",
  },
  "dejavu-mono": {
    regular: "https://cdn.jsdelivr.net/npm/dejavu-fonts-ttf@2.37.3/ttf/DejaVuSansMono.ttf",
    bold:    "https://cdn.jsdelivr.net/npm/dejavu-fonts-ttf@2.37.3/ttf/DejaVuSansMono-Bold.ttf",
  },
};
// A3 landscape 420×297mm at 96dpi ≈ 1587×1123px; A4 landscape 297×210mm ≈ 1123×794px
const PAPER = {
  A3: { w: 1587, h: 1123, mmW: 420, mmH: 297, fontTitle: 15, fontHeader: 10, fontDay: 11, fontEvent: 8  },
  A4: { w: 1123, h: 794,  mmW: 297, mmH: 210, fontTitle: 13, fontHeader: 8.5, fontDay: 9, fontEvent: 7 },
};
// Portrait variants for the list layout — a list reads better top-to-bottom.
// Font sizes are much larger since we have the full page height.
const PAPER_PORTRAIT = {
  A3: { w: 1123, h: 1587, mmW: 297, mmH: 420, fontTitle: 26, fontHeader: 15, fontDay: 18, fontEvent: 14 },
  A4: { w: 794,  h: 1123, mmW: 210, mmH: 297, fontTitle: 18, fontHeader: 12, fontDay: 13, fontEvent: 10.5 },
};
// Minimum readable font sizes for the list layout (pt) — we shrink toward
// these to fit as many events as possible on one page
const LIST_FONT_MIN = { fontDay: 7, fontEvent: 6 };
// Resolve paper config based on layout
function paperFor(layout, paper) {
  return layout === "list" ? PAPER_PORTRAIT[paper] : PAPER[paper];
}
const JPG_PIXEL_RATIO = 3;   // same 3× quality as before
const PREVIEW_RATIO = 0.45;  // low-res preview images

// ── State ────────────────────────────────────────────────────────────────────
let events = [];       // scraped events
let months = [];       // ["2026-12", …]
let renderNodes = [];  // [{month, label, node}] full-size offscreen nodes

// ── DOM helpers ──────────────────────────────────────────────────────────────
const $ = (id) => document.getElementById(id);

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

function expandMonths(start, end) {
  const out = [];
  let [y, m] = start.split("-").map(Number);
  const [ey, em] = end.split("-").map(Number);
  while (y < ey || (y === ey && m <= em)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

function monthLabel(month, customTitle) {
  if (customTitle) return customTitle;
  const [y, m] = month.split("-").map(Number);
  return `${GERMAN_MONTHS[m - 1]} ${y}`;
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

// Resolve the CSS font-family for rendering. Curated fonts store their full CSS
// stack as the label; system fonts are the bare family name.
function fontCssStack(fontLabel) {
  if (!fontLabel) return null;
  const curated = CURATED_FONTS.find(f => f.label === fontLabel);
  if (curated) return curated.css;
  return `"${fontLabel}", sans-serif`;
}

// Resolve the PDF font key for vector embedding, or null to use DejaVu fallback
function fontPdfKey(fontLabel) {
  if (!fontLabel) return "dejavu-sans";
  const curated = CURATED_FONTS.find(f => f.label === fontLabel);
  return curated?.pdf || null; // null → DejaVu fallback in loadFonts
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
    // preselect via ?corps=<slug> (e.g. ?corps=leipzig), default Leipzig
    const wanted = new URLSearchParams(location.search).get("corps") || "leipzig";
    const match = corps.find(c => c.slug === wanted) || corps.find(c => c.slug === "leipzig");
    if (match) corpsSelect.value = match.url;
  })
  .catch(() => { corpsSelect.innerHTML = '<option value="__custom__">— Eigene URL eingeben —</option>'; });

corpsSelect.addEventListener("change", () => {
  const isCustom = corpsSelect.value === "__custom__" || !corpsSelect.value;
  $("custom_url_field").classList.toggle("hidden", !isCustom);
  if (!isCustom) $("site_url").value = corpsSelect.value;
});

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
        div.appendChild(document.createTextNode(" " + m[2]));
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

// ── Helpers for list layout ──────────────────────────────────────────────────
const GERMAN_WEEKDAYS_SHORT = ["So","Mo","Di","Mi","Do","Fr","Sa"];
const GERMAN_WEEKDAYS_LONG = ["Sonntag","Montag","Dienstag","Mittwoch","Donnerstag","Freitag","Samstag"];

function formatEventDate(isoDate) {
  // isoDate: "2026-12-15" → "Di, 15.12.2026"
  const [y, m, d] = isoDate.split("-").map(Number);
  const dow = new Date(y, m - 1, d).getDay();
  return `${GERMAN_WEEKDAYS_SHORT[dow]}, ${String(d).padStart(2,"0")}.${String(m).padStart(2,"0")}.${y}`;
}

function listRangeLabel(range, customTitle) {
  if (customTitle) return customTitle;
  const [sy, sm] = range.start.split("-").map(Number);
  const [ey, em] = range.end.split("-").map(Number);
  const s = `${GERMAN_MONTHS[sm - 1]} ${sy}`;
  const e = `${GERMAN_MONTHS[em - 1]} ${ey}`;
  return s === e ? s : `${s} – ${e}`;
}

function sortedEventsInRange(range) {
  const startKey = range.start + "-01";
  const [ey, em] = range.end.split("-").map(Number);
  const endDate = new Date(ey, em, 0); // last day of end month
  const endKey = `${ey}-${String(em).padStart(2,"0")}-${String(endDate.getDate()).padStart(2,"0")}`;
  return events
    .filter(e => e.start.slice(0, 10) >= startKey && e.start.slice(0, 10) <= endKey)
    .sort((a, b) => a.start.localeCompare(b.start));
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

  const sorted = sortedEventsInRange(range);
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

// ── JPG download (full 3× res) ───────────────────────────────────────────────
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

// ── Vector PDF via pdf-lib (true vector text, exact page size, multi-page) ───
const RED = rgb(0.784, 0.063, 0.180);   // #c8102e
const TEAL = rgb(0, 0.282, 0.416);       // #00486a
const GRID = rgb(0.87, 0.87, 0.87);
const OTHER_DAY = rgb(0.93, 0.93, 0.93); // out-of-month cells (fc-day-other ≈ rgba(209,209,209,.3) over white)
const WHITE = rgb(1, 1, 1);
const MM = 72 / 25.4;                     // mm → pt
// page margins — generous bottom margin because printers clip at ~5mm hardware margin
const M_TOP = 8 * MM, M_BOT = 14 * MM, M_X = 10 * MM;
const WEEKDAYS = ["Montag","Dienstag","Mittwoch","Donnerstag","Freitag","Samstag","Sonntag"];

function wrapText(text, font, size, maxWidth, firstLineMaxWidth) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  let limit = firstLineMaxWidth ?? maxWidth;
  for (const w of words) {
    const t = line ? line + " " + w : w;
    if (font.widthOfTextAtSize(t, size) <= limit || !line) { line = t; }
    else { lines.push(line); line = w; limit = maxWidth; }
  }
  if (line) lines.push(line);
  return lines;
}

async function drawMonthVector(pdfDoc, fonts, month, label, allEvents, paper, opts) {
  const p = paperFor(opts.layout, paper);
  const W = p.mmW * MM, H = p.mmH * MM;
  const page = pdfDoc.addPage([W, H]);
  const font = fonts.regular;
  const bold = fonts.bold;

  const mX = M_X, mTop = M_TOP;
  let cursorY = H - mTop;

  // title
  if (opts.show_title) {
    const ts = p.fontTitle;
    page.drawText(label, {
      x: (W - bold.widthOfTextAtSize(label, ts)) / 2,
      y: cursorY - ts, size: ts, font: bold, color: RED,
    });
    cursorY -= ts + 1 * MM + 2;
  }

  // weekday header
  const hs = p.fontHeader;
  const gridW = W - 2 * mX;
  const colW = gridW / 7;
  const headBase = cursorY - hs;
  WEEKDAYS.forEach((d, i) => {
    page.drawText(d, {
      x: mX + i * colW + (colW - bold.widthOfTextAtSize(d, hs)) / 2,
      y: headBase, size: hs, font: bold,
    });
  });

  // grid geometry
  const [yy, mo] = month.split("-").map(Number);
  const offset = (new Date(yy, mo - 1, 1).getDay() + 6) % 7; // Monday = 0
  const dim = new Date(yy, mo, 0).getDate();
  const rows = Math.ceil((offset + dim) / 7);
  const bodyTop = headBase - 4;
  const bodyBot = M_BOT;
  const rowH = (bodyTop - bodyBot) / rows;

  // out-of-month cells: light gray fill (like FullCalendar's .fc-day-other)
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < 7; c++) {
      const dayNum = r * 7 + c - offset + 1;
      if (dayNum < 1 || dayNum > dim) {
        page.drawRectangle({
          x: mX + c * colW, y: bodyTop - (r + 1) * rowH,
          width: colW, height: rowH, color: OTHER_DAY,
        });
      }
    }
  }

  // grid lines
  for (let i = 0; i <= 7; i++) {
    page.drawLine({ start: { x: mX + i * colW, y: bodyTop }, end: { x: mX + i * colW, y: bodyBot }, color: GRID, thickness: 0.5 });
  }
  for (let r = 0; r <= rows; r++) {
    page.drawLine({ start: { x: mX, y: bodyTop - r * rowH }, end: { x: mX + gridW, y: bodyTop - r * rowH }, color: GRID, thickness: 0.5 });
  }

  // events grouped by date
  const byDate = {};
  for (const e of allEvents) {
    const key = e.start.slice(0, 10);
    (byDate[key] ||= []).push(e);
  }
  for (const k in byDate) byDate[k].sort((a, b) => a.start.localeCompare(b.start));

  // cells
  const ds = p.fontDay, es = p.fontEvent;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < 7; c++) {
      const dayNum = r * 7 + c - offset + 1;
      if (dayNum < 1 || dayNum > dim) continue;
      const cellX = mX + c * colW;
      const cellTop = bodyTop - r * rowH;
      const cellBot = cellTop - rowH;
      // day number (slightly larger, with a bit more room before the first event)
      page.drawText(String(dayNum), { x: cellX + 3, y: cellTop - ds - 2.5, size: ds, font });
      // events
      const key = `${yy}-${String(mo).padStart(2,"0")}-${String(dayNum).padStart(2,"0")}`;
      let pillY = cellTop - ds - 7;
      for (const ev of (byDate[key] || [])) {
        const m = opts.show_time ? ev.title.match(/^(\d{2}:\d{2})\s+(.*)$/) : null;
        const time = m ? m[1] : null;
        const text = m ? m[2] : ev.title;
        const pad = 2, lineH = es * 1.3;
        const timeW = time ? bold.widthOfTextAtSize(time + " ", es) : 0;
        const lines = wrapText(text, font, es, colW - 2 * pad - 2, colW - 2 * pad - 2 - timeW);
        const pillH = lines.length * lineH + 2 * pad;
        if (pillY - pillH < cellBot + 1) break; // clipped → hide (same as DOM version)
        const pillTop = pillY, pillBot = pillY - pillH;
        page.drawRectangle({ x: cellX + 1, y: pillBot, width: colW - 2, height: pillH, color: TEAL });
        lines.forEach((ln, li) => {
          const baseY = pillTop - pad - es - li * lineH + 1;
          let tx = cellX + 1 + pad;
          if (li === 0 && time) {
            page.drawText(time, { x: tx, y: baseY, size: es, font: bold, color: WHITE });
            tx += timeW;
          }
          page.drawText(ln, { x: tx, y: baseY, size: es, font, color: WHITE });
        });
        pillY = pillBot - 1.5;
      }
    }
  }
}

// ── Vector PDF: list layout (single page, 2 columns if needed) ──────────────
async function drawListVector(pdfDoc, fonts, label, range, paper, opts) {
  const p = paperFor("list", paper);
  const W = p.mmW * MM, H = p.mmH * MM;
  const page = pdfDoc.addPage([W, H]);
  const font = fonts.regular;
  const bold = fonts.bold;

  const mX = M_X, mTop = M_TOP;
  let cursorY = H - mTop;

  // title
  if (opts.show_title) {
    const ts = p.fontTitle;
    page.drawText(label, {
      x: (W - bold.widthOfTextAtSize(label, ts)) / 2,
      y: cursorY - ts, size: ts, font: bold, color: RED,
    });
    cursorY -= ts + 8 * MM;
  }

  const sorted = sortedEventsInRange(range);
  const byDate = [];
  for (const ev of sorted) {
    const key = ev.start.slice(0, 10);
    const last = byDate[byDate.length - 1];
    if (last && last.date === key) last.items.push(ev);
    else byDate.push({ date: key, items: [ev] });
  }

  if (byDate.length === 0) {
    page.drawText("Keine Termine im gewählten Zeitraum.", {
      x: W / 2 - bold.widthOfTextAtSize("Keine Termine im gewählten Zeitraum.", p.fontDay) / 2,
      y: H / 2, size: p.fontDay, font: bold, color: rgb(0.43, 0.43, 0.45),
    });
    return;
  }

  // Always use 2 columns for the list — maximizes information density.
  // Dynamically shrink fonts so as many events as possible fit on one page.
  const availH = cursorY - M_BOT;
  const colGap = 8 * MM;
  const colW = (W - 2 * mX - colGap) / 2;
  const textPad = 2 * MM;
  const evIndent = 3 * MM;
  const groupGap = 2.5 * MM;
  const lineSpacing = 1.25; // line-height multiplier

  // Estimate total wrapped lines at a given event font size to pick a size that fits
  function estimateLines(eventSize) {
    const daySize = eventSize + 1.5;
    const textWpt = colW - textPad - evIndent;
    let total = 0;
    for (const g of byDate) {
      total += 1; // date header line
      for (const ev of g.items) {
        const m = opts.show_time ? ev.title.match(/^(\d{2}:\d{2})\s+(.*)$/) : null;
        const timeW = m ? bold.widthOfTextAtSize(m[1] + " ", eventSize) : 0;
        const lines = wrapText(m ? m[2] : ev.title, font, eventSize, textWpt - timeW);
        total += Math.max(1, lines.length);
      }
      total += groupGap / (eventSize * lineSpacing); // gap as fractional lines
    }
    return total;
  }

  // Binary-search the largest event font size that fits in both columns
  let lo = LIST_FONT_MIN.fontEvent, hi = p.fontEvent;
  const cols = 2;
  const linesPerCol = (total) => total / cols;
  while (lo < hi) {
    const mid = (lo + hi + 0.5) / 2; // round up
    const estLines = estimateLines(mid);
    const daySize = mid + 1.5;
    const neededH = (estLines / cols) * mid * lineSpacing + byDate.length / cols * daySize * lineSpacing;
    if (neededH <= availH) lo = mid; else hi = mid - 0.5;
  }
  const es = Math.max(lo, LIST_FONT_MIN.fontEvent);
  const ds = Math.max(es + 1.5, LIST_FONT_MIN.fontDay);
  const textW = Math.max(colW - textPad, 20 * MM);

  // Stacked layout: date as bold heading, events below with full column width
  const drawGroup = (g, x, yTop) => {
    if (yTop - ds < M_BOT) return M_BOT;
    const dateY = yTop - ds;
    page.drawText(formatEventDate(g.date), { x, y: dateY, size: ds, font: bold, color: TEAL });
    let evY = dateY - es * lineSpacing - 1 * MM;
    for (const ev of g.items) {
      if (evY - es < M_BOT) break;
      const m = opts.show_time ? ev.title.match(/^(\d{2}:\d{2})\s+(.*)$/) : null;
      const time = m ? m[1] : "";
      const text = m ? m[2] : ev.title;
      let tx = x + evIndent;
      const timeW = time ? bold.widthOfTextAtSize(time + " ", es) : 0;
      if (time) {
        page.drawText(time, { x: tx, y: evY, size: es, font: bold });
        tx += timeW;
      }
      const lines = wrapText(text, font, es, textW - evIndent - timeW);
      lines.forEach((ln, li) => {
        if (evY - li * es * lineSpacing - es >= M_BOT) {
          page.drawText(ln, { x: tx, y: evY - li * es * lineSpacing, size: es, font });
        }
      });
      evY -= Math.max(1, lines.length) * es * lineSpacing + 1 * MM;
    }
    const groupH = (dateY - evY) + es + groupGap;
    return yTop - groupH;
  };

  const split = Math.ceil(byDate.length / 2);
  let yL = cursorY;
  for (let i = 0; i < split; i++) yL = drawGroup(byDate[i], mX, yL);
  let yR = cursorY;
  for (let i = split; i < byDate.length; i++) yR = drawGroup(byDate[i], mX + colW + colGap, yR);
}

const fontByteCache = {}; // pdfKey → {regular: ArrayBuffer, bold: ArrayBuffer}
async function loadFonts(doc, pdfKey) {
  // embed real TTFs (full Unicode incl. umlauts) — standard Type1 fonts render
  // unreliably in some viewers and produce duplicate resources in pdf-lib
  doc.registerFontkit(fontkit);
  const key = pdfKey || "dejavu-sans";
  // Cache raw font bytes, NOT embedded fonts — PDFEmbeddedFont objects are
  // tied to their parent PDFDocument and render as garbage in a new document
  // (especially in Firefox)
  if (!fontByteCache[key]) {
    const urls = PDF_FONT_URLS[key] || PDF_FONT_URLS["dejavu-sans"];
    const [reg, bold] = await Promise.all([
      fetch(urls.regular).then(r => r.arrayBuffer()),
      fetch(urls.bold).then(r => r.arrayBuffer()),
    ]);
    fontByteCache[key] = { regular: reg, bold: bold };
  }
  const { regular, bold } = fontByteCache[key];
  return {
    regular: await doc.embedFont(regular),
    bold: await doc.embedFont(bold),
  };
}

async function downloadPdf(opts) {
  const doc = await PDFDocument.create();
  const fonts = await loadFonts(doc, fontPdfKey(opts.font_family));
  const range = monthRange();
  // Always compute months fresh from the current range — don't rely on the
  // global set by renderAll(), which may be stale if the form changed
  const pdfMonths = expandMonths(range.start, range.end);
  if (opts.layout === "list") {
    if (opts.list_scope === "per_month") {
      for (let i = 0; i < pdfMonths.length; i++) {
        const mRange = { start: pdfMonths[i], end: pdfMonths[i] };
        const label = monthLabel(pdfMonths[i], opts.title);
        setStatus(`PDF: ${label} (${i + 1}/${pdfMonths.length})…`);
        await drawListVector(doc, fonts, label, mRange, opts.paper, opts);
      }
    } else {
      const label = listRangeLabel(range, opts.title);
      setStatus(`PDF: ${label}…`);
      await drawListVector(doc, fonts, label, range, opts.paper, opts);
    }
  } else {
    for (let i = 0; i < pdfMonths.length; i++) {
      setStatus(`PDF: ${monthLabel(pdfMonths[i], opts.title)} (${i + 1}/${pdfMonths.length})…`);
      await drawMonthVector(doc, fonts, pdfMonths[i], monthLabel(pdfMonths[i], opts.title), events, opts.paper, opts);
    }
  }
  const bytes = await doc.save();
  const label = opts.layout === "list"
    ? (opts.list_scope === "per_month"
        ? (pdfMonths.length === 1 ? monthLabel(pdfMonths[0], opts.title)
          : `${monthLabel(pdfMonths[0], opts.title)} – ${monthLabel(pdfMonths[pdfMonths.length - 1], opts.title)}`)
        : listRangeLabel(range, opts.title))
    : (pdfMonths.length === 1 ? monthLabel(pdfMonths[0], opts.title)
      : `${monthLabel(pdfMonths[0], opts.title)} – ${monthLabel(pdfMonths[pdfMonths.length - 1], opts.title)}`);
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

// ── Events (form submit / preview) ───────────────────────────────────────────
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
