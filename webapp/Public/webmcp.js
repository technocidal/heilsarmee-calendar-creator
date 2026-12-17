// WebMCP — expose the calendar creator's existing client-side logic as MCP tools
// to browser-integrated AI agents (Chrome 149+ origin trial, Brave Leo, ChatGPT
// Desktop). Reuses the same pdf-lib rendering as the UI — no duplicated logic.
//
// Polyfill: @w3c/webmcp-polyfill provides document.modelContext where the browser
// doesn't natively support it (for local dev/testing).
import "https://cdn.jsdelivr.net/npm/@w3c/webmcp-polyfill@latest/dist/bundled/webmcp-polyfill.min.js";

// ── Helpers ──────────────────────────────────────────────────────────────────

function toBase64(bytes) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function textResult(text) {
  return { content: [{ type: "text", text }] };
}

function errorResult(msg) {
  return { content: [{ type: "text", text: msg }], isError: true };
}

// Access app.js internals via window (app.js is a module, so we expose what we need)
// We dynamically import the same module scope isn't possible, so app.js exposes
// a small bridge on window.__haKalender for WebMCP tools.
async function ha() {
  return window.__haKalender;
}

// ── Tool registration ───────────────────────────────────────────────────────

async function registerWebMCPTools() {
  if (!document.modelContext) {
    console.info("WebMCP not available in this browser/context — tools not registered.");
    return;
  }

  const bridge = await ha();
  if (!bridge) {
    console.warn("WebMCP: app bridge not ready yet, skipping tool registration.");
    return;
  }

  // Tool: list_corps — fetch the corps directory from the backend API
  await document.modelContext.registerTool({
    name: "list_corps",
    description: "List all Heilsarmee corps (locations) in Germany with city, name, slug, and event-list URL. Returns a JSON array.",
    inputSchema: { type: "object", properties: {} },
    async execute() {
      try {
        const res = await fetch("/api/corps");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const corps = await res.json();
        return textResult(JSON.stringify(corps));
      } catch (err) {
        return errorResult(`Fehler: ${err.message}`);
      }
    },
  });

  // Tool: get_events — scrape a corps event list via the backend proxy
  await document.modelContext.registerTool({
    name: "get_events",
    description: "Scrape the public event list (Termine/Veranstaltungen) of a Heilsarmee corps from its URL. Returns JSON with count and events (start ISO-8601 + title).",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "The corps event-list URL, e.g. https://www.heilsarmee.de/leipzig/termineveranstaltungen.html" },
        time: { type: "boolean", description: "If true (default), prepend HH:MM to each event title" },
      },
      required: ["url"],
    },
    async execute({ url, time = true }) {
      try {
        if (!url || !url.startsWith("http")) return errorResult("Parameter 'url' fehlt oder ist ungültig.");
        const res = await fetch(`/api/events?url=${encodeURIComponent(url)}&time=${time ? 1 : 0}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return textResult(JSON.stringify(data));
      } catch (err) {
        return errorResult(`Fehler: ${err.message}`);
      }
    },
  });

  // Tool: generate_pdf — full pipeline: scrape + render vector PDF with pdf-lib
  // (same code path as the UI's PDF download button — no duplicated rendering logic)
  await document.modelContext.registerTool({
    name: "generate_pdf",
    description: "Scrape a Heilsarmee corps event list and generate a print-ready vector PDF using the app's pdf-lib renderer. Returns JSON with base64-encoded PDF, filename, size, and event count.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "The corps event-list URL (from list_corps)" },
        corps: { type: "string", description: "Display name / title for the PDF (default: month label)" },
        layout: { type: "string", enum: ["calendar", "list"], description: "Layout: 'calendar' (month grid, landscape) or 'list' (event list, portrait). Default: 'calendar'" },
        paper: { type: "string", enum: ["A4", "A3"], description: "Paper size. Default: 'A3'" },
        start_month: { type: "string", description: "Start month 'YYYY-MM' (default: current month)" },
        end_month: { type: "string", description: "End month 'YYYY-MM' (default: start month)" },
        font: { type: "string", description: "Font label from the font picker (default: DejaVu Sans)" },
        time: { type: "boolean", description: "Include HH:MM times in event titles (default: true)" },
        list_scope: { type: "string", enum: ["all", "per_month"], description: "For list layout: 'all' months on pages or 'per_month'. Default: 'all'" },
      },
      required: ["url"],
    },
    async execute(args) {
      try {
        const {
          url, corps = null, layout = "calendar", paper = "A3",
          start_month = null, end_month = null, font = null,
          time = true, list_scope = "all",
        } = args;
        if (!url || !url.startsWith("http")) return errorResult("Parameter 'url' fehlt oder ist ungültig.");

        // 1. Scrape events via backend
        const res = await fetch(`/api/events?url=${encodeURIComponent(url)}&time=${time ? 1 : 0}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

        // 2. Set the form fields so the app's rendering pipeline uses these options
        const $ = (id) => document.getElementById(id);
        // Use custom URL field
        $("corps_select").value = "__custom__";
        $("custom_url_field")?.classList.remove("hidden");
        $("site_url").value = url;
        $("paper").value = paper;
        $("layout").value = layout;
        $("list_scope").value = list_scope;
        $("show_time").checked = time;
        if (corps) $("title").value = corps;
        if (font) {
          const sel = $("font_family");
          const opt = [...sel.options].find(o => o.text === font || o.value === font);
          if (opt) sel.value = opt.value;
        }
        // Set month range
        const now = new Date();
        const defMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
        const startM = start_month || defMonth;
        const endM = end_month || startM;
        const [sy, sm] = startM.split("-");
        const [ey, em] = endM.split("-");
        $("start_year").value = sy;
        $("start_month").value = sm;
        $("end_year").value = ey;
        $("end_month").value = em;

        // 3. Run the app's load + render (populates global `events` and `months`)
        await bridge.loadAndRender();

        // 4. Generate PDF bytes using the exact same code as the download button
        const opts = bridge.getOptions();
        const { bytes, label } = await bridge.generatePdfBytes(opts);
        const base64 = toBase64(bytes);

        return textResult(JSON.stringify({
          format: "pdf",
          filename: label.replace(/\s+/g, "_") + ".pdf",
          size_bytes: bytes.length,
          layout,
          paper,
          event_count: data.count,
          base64,
        }));
      } catch (err) {
        return errorResult(`Fehler: ${err.message}`);
      }
    },
  });

  console.info("WebMCP tools registered: list_corps, get_events, generate_pdf");
}

// Register once the app bridge is ready (app.js sets window.__haKalender at the end)
if (window.__haKalenderReady) {
  registerWebMCPTools();
} else {
  // app.js sets this after module evaluation; poll briefly
  const check = setInterval(() => {
    if (window.__haKalenderReady) {
      clearInterval(check);
      registerWebMCPTools();
    }
  }, 100);
  setTimeout(() => clearInterval(check), 10000);
}
