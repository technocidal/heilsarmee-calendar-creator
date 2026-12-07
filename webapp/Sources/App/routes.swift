import Foundation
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
}
