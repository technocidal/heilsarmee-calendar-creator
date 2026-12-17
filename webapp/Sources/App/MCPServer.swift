import Foundation
import MCP
import Vapor

/// MCP server exposing Heilsarmee corps directory, event scraping, and PDF generation.
///
/// Two transports:
/// - **stdio**: `swift run App mcp` — for local MCP clients (Claude Desktop, pi, etc.)
/// - **HTTP**: mounted at `POST/GET/DELETE /mcp` in the Vapor web app — streamable HTTP
enum MCPServer {

    // MARK: - PDF renderer sidecar + download links

    /// A generated PDF stored in the shared cache, served at /dl/<token>.
    struct StoredPdf: Codable, Sendable {
        let filename: String
        let base64: String
    }

    private struct RenderOpts: Codable, Sendable {
        let layout: String
        let paper: String
        let list_scope: String
        let show_time: Bool
        let show_title: Bool
        let title: String?
        let font_family: String?
    }

    private struct MonthRange: Codable, Sendable {
        let start: String
        let end: String
    }

    private struct RenderRequest: Codable, Sendable {
        let events: [HaEvent]
        let opts: RenderOpts
        let range: MonthRange
    }

    /// Call the Node renderer sidecar (runs the same Public/pdf-render.mjs as the
    /// web UI) and return the PDF bytes + label. Throws if the sidecar is unreachable.
    private static func renderPdfViaService(
        _ httpClient: Client,
        url: String,
        events: [HaEvent],
        opts: RenderOpts,
        range: MonthRange
    ) async throws -> (data: Data, label: String) {
        let response = try await httpClient.post(
            URI(string: url),
            content: RenderRequest(events: events, opts: opts, range: range)
        )
        guard response.status == .ok else {
            throw Abort(.badGateway, reason: "PDF-Renderer antwortet mit HTTP \(response.status.code).")
        }
        guard let data = try await response.body.data() else {
            throw Abort(.badGateway, reason: "Leere Antwort vom PDF-Renderer.")
        }
        let label = response.headers[.init("x-pdf-label")]?.removingPercentEncoding ?? "kalender"
        return (data, label)
    }

    private static func randomToken() -> String {
        (0..<16).map { _ in String(format: "%02x", Int.random(in: 0...255)) }.joined()
    }

    // MARK: - Shared server builder

    /// Build an MCP `Server` with all tools registered. The caller supplies the
    /// Vapor app's HTTP client for scraping (tools need it to fetch heilsarmee.de).
    static func makeServer(httpClient: Client) async -> Server {
        let server = Server(
            name: "Heilsarmee Kalender",
            version: "1.0.0",
            capabilities: .init(tools: .init(listChanged: false))
        )

        await server.withMethodHandler(ListTools.self) { _ in
            .init(tools: Self.tools)
        }
        await server.withMethodHandler(CallTool.self) { params in
            await Self.handleCall(params, httpClient: httpClient)
        }
        return server
    }

    // MARK: - stdio transport

    /// Run the MCP server over stdio. Blocks until the transport closes.
    static func runStdio() async throws {
        let app = try await Application.make(.detect())
        defer { Task { try? await app.asyncShutdown() } }

        let server = await makeServer(httpClient: app.client)
        let transport = StdioTransport()
        try await server.start(transport: transport)
        await server.waitUntilCompleted()
    }

    // MARK: - HTTP transport (mounted in Vapor routes)

    /// The shared HTTP transport + server for the web endpoint. Created once at app startup.
    static var httpTransport: StatefulHTTPServerTransport?
    static var httpServer: Server?

    /// Initialize the HTTP MCP server. Call once from `configure(_:)`.
    static func setupHTTP(app: Application) async {
        let server = await makeServer(httpClient: app.client)
        let transport = StatefulHTTPServerTransport()
        try? await server.start(transport: transport)
        httpServer = server
        httpTransport = transport
    }

    /// Vapor route handler for `/mcp` — bridges Vapor requests to the MCP HTTP transport.
    static func handleHTTPRequest(_ req: Request) async throws -> Response {
        guard let transport = httpTransport else {
            throw Abort(.internalServerError, reason: "MCP HTTP transport not initialized")
        }
        let httpReq = MCP.HTTPRequest(
            method: req.method.rawValue,
            headers: Dictionary(uniqueKeysWithValues: req.headers.map { (String($0.name), $0.value) }),
            body: req.body.data,
            path: req.uri.path
        )
        let httpResp = await transport.handleRequest(httpReq)

        var headers = HTTPFields()
        for (k, v) in httpResp.headers {
            headers[.init(k)] = v
        }
        let response = Response(status: .init(code: httpResp.statusCode), headers: headers)
        switch httpResp {
        case .stream(let sseStream, _):
            response.headers[.contentType] = "text/event-stream"
            // Pipe the SSE stream into the Vapor response body
            response.body = try .init(stream: { writer in
                for try await chunk in sseStream {
                    try await writer.write(chunk)
                }
            }, count: nil)
        default:
            if let data = httpResp.bodyData {
                response.body = .init(data: data)
            }
        }
        return response
    }

    // MARK: - Tool call dispatch

    private static func handleCall(
        _ params: CallTool.Params,
        httpClient: Client
    ) async -> CallTool.Result {
        do {
            switch params.name {
            case "list_corps":
                let corps = try await Scraper.fetchCorps(httpClient)
                let data = try JSONEncoder().encode(corps)
                let json = String(decoding: data, as: UTF8.self)
                return .init(content: [.text(text: json, annotations: nil, _meta: nil)], isError: false)

            case "get_events":
                guard let url = params.arguments?["url"]?.stringValue, url.hasPrefix("http") else {
                    return .init(content: [.text(text: "Parameter 'url' fehlt oder ist ungültig (muss mit http beginnen).", annotations: nil, _meta: nil)], isError: true)
                }
                let showTime = params.arguments?["time"]?.boolValue ?? true
                let events = try await Scraper.scrapeEvents(httpClient, siteURL: url, showTime: showTime)
                let response = ["count": events.count, "events": events] as [String: Any]
                let data = try JSONSerialization.data(withJSONObject: response)
                let json = String(decoding: data, as: UTF8.self)
                return .init(content: [.text(text: json, annotations: nil, _meta: nil)], isError: false)

            case "generate_pdf":
                guard let url = params.arguments?["url"]?.stringValue, url.hasPrefix("http") else {
                    return .init(content: [.text(text: "Parameter 'url' fehlt oder ist ungültig (muss mit http beginnen).", annotations: nil, _meta: nil)], isError: true)
                }
                let corpsName = params.arguments?["corps"]?.stringValue ?? "Heilsarmee"
                let layout = params.arguments?["layout"]?.stringValue ?? "list"
                let paperStr = params.arguments?["paper"]?.stringValue ?? "A4"
                let showTime = params.arguments?["time"]?.boolValue ?? true
                // month range — default: current month
                let comps = Calendar.current.dateComponents([.year, .month], from: Date())
                let currentMonth = String(format: "%04d-%02d", comps.year ?? 2026, comps.month ?? 1)
                let startMonth = params.arguments?["start_month"]?.stringValue ?? currentMonth
                let endMonth = params.arguments?["end_month"]?.stringValue ?? startMonth

                let events = try await Scraper.scrapeEvents(httpClient, siteURL: url, showTime: showTime)

                let renderOpts = RenderOpts(
                    layout: layout, paper: paperStr, list_scope: "all",
                    show_time: showTime, show_title: true,
                    title: corpsName, font_family: nil
                )
                let range = MonthRange(start: startMonth, end: endMonth)
                let rendererURL = ProcessInfo.processInfo.environment["PDF_RENDERER_URL"] ?? "http://127.0.0.1:3001/render"

                var pdfData: Data
                var label: String
                if let rendered = try? await renderPdfViaService(httpClient, url: rendererURL, events: events, opts: renderOpts, range: range) {
                    // Primary path: same pdf-render.mjs code as the web UI (Node sidecar)
                    pdfData = rendered.data
                    label = rendered.label
                } else {
                    // Fallback: pure-Swift PDFWriter (e.g. local stdio MCP without the sidecar)
                    let paper: PDFWriter.Paper
                    switch (paperStr.uppercased(), layout.lowercased()) {
                    case ("A3", "calendar"): paper = .a3Landscape
                    case ("A4", "calendar"): paper = .a4Landscape
                    case ("A3", _):          paper = .a3Portrait
                    default:                   paper = .a4Portrait
                    }
                    if layout.lowercased() == "calendar", let firstMonth = events.first.map({ String($0.start.prefix(7)) }) {
                        pdfData = PDFWriter.monthCalendarPDF(events: events, corpsName: corpsName, month: firstMonth, paper: paper)
                    } else {
                        pdfData = PDFWriter.eventListPDF(events: events, corpsName: corpsName, paper: paper, showTime: showTime)
                    }
                    label = corpsName
                }

                // Store the PDF and hand out a "secret" download URL (/dl/<random token>),
                // plus the file itself as an embedded MCP resource.
                let token = randomToken()
                let filename = label.replacingOccurrences(of: " ", with: "_")
                    .replacingOccurrences(of: "[^A-Za-z0-9._-]", with: "", options: .regularExpression) + ".pdf"
                await Cache.shared.set("pdf:\(token)", StoredPdf(filename: filename, base64: pdfData.base64EncodedString()))

                let baseURL = (ProcessInfo.processInfo.environment["PUBLIC_URL"] ?? "https://ha-kalender.technocidal.com")
                    .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
                let downloadURL = "\(baseURL)/dl/\(token)"

                let meta: [String: Any] = [
                    "format": "pdf",
                    "size_bytes": pdfData.count,
                    "layout": layout,
                    "paper": paperStr,
                    "event_count": events.count,
                    "filename": filename,
                    "download_url": downloadURL,
                ]
                let metaData = try JSONSerialization.data(withJSONObject: meta)
                let metaJson = String(decoding: metaData, as: UTF8.self)

                return .init(content: [
                    .resource(resource: .binary(pdfData, uri: "ha-kalender://pdf/\(token)", mimeType: "application/pdf"), annotations: nil, _meta: nil),
                    .resourceLink(uri: downloadURL, name: filename, title: nil, description: "Generiertes PDF herunterladen", mimeType: "application/pdf", annotations: nil),
                    .text(text: metaJson, annotations: nil, _meta: nil),
                ], isError: false)

            default:
                return .init(content: [.text(text: "Unbekanntes Tool: \(params.name)", annotations: nil, _meta: nil)], isError: true)
            }
        } catch {
            return .init(content: [.text(text: "Fehler: \(error)", annotations: nil, _meta: nil)], isError: true)
        }
    }

    // MARK: - Tool definitions

    private static let tools: [Tool] = [
        Tool(
            name: "list_corps",
            description: "List all Heilsarmee corps (locations) in Germany with their city, name, slug, and event-list URL. Returns a JSON array.",
            inputSchema: .object([
                "type": "object",
                "properties": .object([:]),
            ])
        ),
        Tool(
            name: "get_events",
            description: "Scrape the public event list (Termine/Veranstaltungen) of a Heilsarmee corps from its URL. Returns a JSON object with 'count' and 'events' (each event has 'start' ISO-8601 datetime and 'title').",
            inputSchema: .object([
                "type": "object",
                "properties": .object([
                    "url": .object([
                        "type": "string",
                        "description": "The corps event-list URL, e.g. https://www.heilsarmee.de/leipzig/termineveranstaltungen.html (from list_corps)"
                    ]),
                    "time": .object([
                        "type": "boolean",
                        "description": "If true (default), prepend the HH:MM time to each event title"
                    ]),
                ]),
                "required": .array([.string("url")]),
            ])
        ),
        Tool(
            name: "generate_pdf",
            description: "Scrape a Heilsarmee corps event list and generate a print-ready PDF with the exact same renderer as the web UI (pdf-render.mjs via the Node sidecar). Returns the PDF as an embedded resource plus a resource link to a secret download URL (/dl/<token>, valid while cached), and a text item with JSON metadata (size, event count, download_url, filename).",
            inputSchema: .object([
                "type": "object",
                "properties": .object([
                    "url": .object([
                        "type": "string",
                        "description": "The corps event-list URL (from list_corps)"
                    ]),
                    "corps": .object([
                        "type": "string",
                        "description": "Display name for the corps title in the PDF (default: 'Heilsarmee')"
                    ]),
                    "layout": .object([
                        "type": "string",
                        "enum": .array([.string("list"), .string("calendar")]),
                        "description": "PDF layout: 'list' (event list, portrait) or 'calendar' (month grid, landscape). Default: 'list'"
                    ]),
                    "paper": .object([
                        "type": "string",
                        "enum": .array([.string("A4"), .string("A3")]),
                        "description": "Paper size. Default: 'A4'"
                    ]),
                    "time": .object([
                        "type": "boolean",
                        "description": "If true (default), include HH:MM times in event titles"
                    ]),
                    "start_month": .object([
                        "type": "string",
                        "description": "Start month 'YYYY-MM' (default: current month)"
                    ]),
                    "end_month": .object([
                        "type": "string",
                        "description": "End month 'YYYY-MM' (default: start_month)"
                    ]),
                ]),
                "required": .array([.string("url")]),
            ])
        ),
    ]
}
