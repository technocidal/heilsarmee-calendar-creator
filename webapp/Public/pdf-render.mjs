// Shared vector-PDF rendering module — used by the browser UI (app.js) and by
// the Node renderer sidecar (renderer-server.mjs), so the MCP generate_pdf tool
// produces pixel-identical output to the web download button. No DOM access here.
//
// Bare specifiers resolve differently per environment:
//   browser → import map in index.html (jsdelivr CDN)
//   Node    → node_modules (webapp/package.json)
import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";

// ── Constants ────────────────────────────────────────────────────────────────
export const GERMAN_MONTHS = ["Januar","Februar","März","April","Mai","Juni","Juli","August","September","Oktober","November","Dezember"];
const GERMAN_WEEKDAYS_SHORT = ["So","Mo","Di","Mi","Do","Fr","Sa"];
const WEEKDAYS = ["Montag","Dienstag","Mittwoch","Donnerstag","Freitag","Samstag","Sonntag"];

// Curated fonts shown by default. `pdf` key maps to a TTF pair we can embed in
// vector PDF; null → fall back to DejaVu Sans for PDF (system font still used for JPG/print).
export const CURATED_FONTS = [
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
// TTF URLs for vector PDF embedding (fontkit needs real TTF/OTF, not WOFF2).
// Fetched with global fetch — works in browsers and Node 18+.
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
export function paperFor(layout, paper) {
  return layout === "list" ? PAPER_PORTRAIT[paper] : PAPER[paper];
}

// Resolve the CSS font-family for rendering. Curated fonts store their full CSS
// stack as the label; system fonts are the bare family name.
export function fontCssStack(fontLabel) {
  if (!fontLabel) return null;
  const curated = CURATED_FONTS.find(f => f.label === fontLabel);
  if (curated) return curated.css;
  return `"${fontLabel}", sans-serif`;
}

// Resolve the PDF font key for vector embedding, or null to use DejaVu fallback
export function fontPdfKey(fontLabel) {
  if (!fontLabel) return "dejavu-sans";
  const curated = CURATED_FONTS.find(f => f.label === fontLabel);
  return curated?.pdf || null; // null → DejaVu fallback in loadFonts
}

export function expandMonths(start, end) {
  const out = [];
  let [y, m] = start.split("-").map(Number);
  const [ey, em] = end.split("-").map(Number);
  while (y < ey || (y === ey && m <= em)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

export function monthLabel(month, customTitle) {
  if (customTitle) return customTitle;
  const [y, m] = month.split("-").map(Number);
  return `${GERMAN_MONTHS[m - 1]} ${y}`;
}

export function formatEventDate(isoDate) {
  // isoDate: "2026-12-15" → "Di, 15.12.2026"
  const [y, m, d] = isoDate.split("-").map(Number);
  const dow = new Date(y, m - 1, d).getDay();
  return `${GERMAN_WEEKDAYS_SHORT[dow]}, ${String(d).padStart(2,"0")}.${String(m).padStart(2,"0")}.${y}`;
}

export function listRangeLabel(range, customTitle) {
  if (customTitle) return customTitle;
  const [sy, sm] = range.start.split("-").map(Number);
  const [ey, em] = range.end.split("-").map(Number);
  const s = `${GERMAN_MONTHS[sm - 1]} ${sy}`;
  const e = `${GERMAN_MONTHS[em - 1]} ${ey}`;
  return s === e ? s : `${s} – ${e}`;
}

export function sortedEventsInRange(events, range) {
  const startKey = range.start + "-01";
  const [ey, em] = range.end.split("-").map(Number);
  const endDate = new Date(ey, em, 0); // last day of end month
  const endKey = `${ey}-${String(em).padStart(2,"0")}-${String(endDate.getDate()).padStart(2,"0")}`;
  return events
    .filter(e => e.start.slice(0, 10) >= startKey && e.start.slice(0, 10) <= endKey)
    .sort((a, b) => a.start.localeCompare(b.start));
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
async function drawListVector(pdfDoc, fonts, label, range, paper, opts, allEvents) {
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

  const sorted = sortedEventsInRange(allEvents, range);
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

// Pure entry point shared by the web UI and the Node renderer sidecar.
//   events: [{ start: "YYYY-MM-DD…", title: "…" }]
//   opts:   { layout, paper, list_scope, show_time, show_title, title, font_family }
//   range:  { start: "YYYY-MM", end: "YYYY-MM" }
// Returns { bytes: Uint8Array, label: string }.
export async function renderPdf(events, opts, range) {
  const doc = await PDFDocument.create();
  const fonts = await loadFonts(doc, fontPdfKey(opts.font_family));
  const pdfMonths = expandMonths(range.start, range.end);
  if (opts.layout === "list") {
    if (opts.list_scope === "per_month") {
      for (let i = 0; i < pdfMonths.length; i++) {
        const mRange = { start: pdfMonths[i], end: pdfMonths[i] };
        await drawListVector(doc, fonts, monthLabel(pdfMonths[i], opts.title), mRange, opts.paper, opts, events);
      }
    } else {
      await drawListVector(doc, fonts, listRangeLabel(range, opts.title), range, opts.paper, opts, events);
    }
  } else {
    for (let i = 0; i < pdfMonths.length; i++) {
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
  return { bytes, label };
}
