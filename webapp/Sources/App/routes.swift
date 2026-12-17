import Foundation
import HTTPTypes
import Vapor

func routes(_ app: Application) throws {
    // index.html with the current month injected
    app.get { req async throws -> Response in
        let path = app.directoryConfiguration.publicDirectory + "index.html"
        let today = Date().formatted(.iso8601.year().month())
        let html = try String(contentsOfFile: path, encoding: .utf8)
            .replacingOccurrences(of: "{{ default_month }}", with: today)
        return Response(
            status: .ok,
            headers: [.contentType: "text/html; charset=utf-8"],
            body: .init(string: html)
        )
    }

    app.get("healthz") { req in
        "ok"
    }

    // "Secret" download link for PDFs generated via the MCP generate_pdf tool.
    // The PDF bytes are stored in the shared cache under a random token (see MCPServer).
    app.get("dl", ":token") { req async throws -> Response in
        guard let token = req.parameters.get("token"), token.count >= 16 else {
            throw Abort(.notFound)
        }
        guard let stored: MCPServer.StoredPdf = await Cache.shared.get("pdf:\(token)", as: MCPServer.StoredPdf.self),
              let data = Data(base64Encoded: stored.base64) else {
            throw Abort(.notFound)
        }
        var headers = HTTPFields()
        headers[.contentType] = "application/pdf"
        headers[.init("Content-Disposition")] = "attachment; filename=\"\(stored.filename)\""
        return Response(status: .ok, headers: headers, body: .init(data: data))
    }

    app.get("api", "corps") { req async throws -> [Corps] in
        try await Scraper.fetchCorps(app.client)
    }

    struct EventsResponse: Content {
        let count: Int
        let events: [HaEvent]
    }

    app.get("api", "events") { req async throws -> EventsResponse in
        guard let url: String = req.query["url"], url.hasPrefix("http") else {
            throw Abort(.badRequest, reason: "Parameter 'url' fehlt oder ist ungültig.")
        }
        let showTime = req.query["time"] != "0"
        let events = try await Scraper.scrapeEvents(app.client, siteURL: url, showTime: showTime)
        return EventsResponse(count: events.count, events: events)
    }

    // MCP Streamable HTTP endpoint — POST/GET/DELETE /mcp
    app.on(.POST, "mcp", body: .collect(maxSize: "1mb")) { req async throws -> Response in
        try await MCPServer.handleHTTPRequest(req)
    }
    app.on(.GET, "mcp") { req async throws -> Response in
        try await MCPServer.handleHTTPRequest(req)
    }
    app.on(.DELETE, "mcp") { req async throws -> Response in
        try await MCPServer.handleHTTPRequest(req)
    }
}
