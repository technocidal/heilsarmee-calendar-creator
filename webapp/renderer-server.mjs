// Node sidecar that renders PDFs with the exact same code as the web UI
// (Public/pdf-render.mjs). The Swift backend calls POST /render for the MCP
// generate_pdf tool, so MCP output is pixel-identical to the web download.
//
// Run: node renderer-server.mjs   (listens on 127.0.0.1:3001 by default)
import http from "node:http";
import { renderPdf } from "./Public/pdf-render.mjs";

const PORT = Number(process.env.RENDERER_PORT || 3001);
const HOST = process.env.RENDERER_HOST || "127.0.0.1";

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "GET" && req.url === "/healthz") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("ok");
      return;
    }
    if (req.method === "POST" && req.url === "/render") {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const { events, opts, range } = body;
      if (!Array.isArray(events) || !opts || !range || !range.start || !range.end) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "body must be { events: [], opts: {...}, range: { start, end } }" }));
        return;
      }
      const { bytes, label } = await renderPdf(events, opts, range);
      res.writeHead(200, {
        "content-type": "application/pdf",
        "content-length": bytes.length,
        "x-pdf-label": encodeURIComponent(label), // filename-safe label, URI-encoded
      });
      res.end(Buffer.from(bytes));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
  } catch (err) {
    res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: String((err && err.message) || err) }));
  }
});

server.listen(PORT, HOST, () => {
  console.log(`pdf renderer listening on http://${HOST}:${PORT}`);
});
