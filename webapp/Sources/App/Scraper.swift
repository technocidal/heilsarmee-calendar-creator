import Foundation
import SwiftSoup
import HTTPTypes
import Vapor

// MARK: - Models

struct HaEvent: Content, Sendable {
    let start: String
    let title: String
}

struct Corps: Content, Sendable {
    let city: String
    let name: String
    let slug: String
    let url: String
}

// MARK: - Corps directory API payloads

private struct MapResponse: Codable {
    let locations: [MapLocation]
}
private struct MapLocation: Codable {
    let name: String
    let url: String?
    let address: MapAddress?
}
private struct MapAddress: Codable {
    let city: String?
}

// MARK: - Scraper

enum ScraperError: Error, AbortError {
    case invalidURL
    case fetchFailed(String)

    var status: HTTPResponse.Status { .badGateway }
    var reason: String {
        switch self {
        case .invalidURL: return "Ungültige URL."
        case .fetchFailed(let m): return m
        }
    }
}

enum Scraper {
    static let corpsAPI = "https://www.heilsarmee.de/_interactive-map/index/6/16932/de"

    /// The corps directory changes rarely, so cache it far longer than events.
    static let corpsCacheTTL = 7 * 24 * 3600 // 7 days

    /// Split a full event-list URL into (base, path).
    static func parseSiteURL(_ url: String) throws -> (base: String, path: String) {
        var s = url.trimmingCharacters(in: .whitespaces)
        if !s.hasPrefix("http") { s = "https://" + s }
        guard let u = URL(string: s), let scheme = u.scheme, let host = u.host else {
            throw ScraperError.invalidURL
        }
        return ("\(scheme)://\(host)", u.path.isEmpty ? "/" : u.path)
    }

    /// Hard cap on a single upstream request. The Flask predecessor used
    /// `requests … timeout=15`; AHC's default has no read timeout, so without
    /// this a hung heilsarmee.de response stalls /api/* (and the corps picker)
    /// for the full client deadline instead of failing fast.
    private static let upstreamTimeout: Duration = .seconds(15)

    private static func fetch(_ client: Client, _ url: String, query: [String: String] = [:], accept: String = "text/html, application/json") async throws -> String {
        var components = URLComponents(string: url)!
        if !query.isEmpty {
            components.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) }
        }
        let res = try await client.get(URI(string: components.string!), headers: [.accept: accept]) { req in
            req.timeout = upstreamTimeout
        }
        guard res.status == .ok else { throw ScraperError.fetchFailed("HTTP \(res.status.code) für \(url)") }
        guard let text = try await res.body.string() else { throw ScraperError.fetchFailed("Leere Antwort von \(url)") }
        return text
    }

    static func fetchCorps(_ client: Client) async throws -> [Corps] {
        if let cached: [Corps] = await Cache.shared.get("corps", as: [Corps].self, ttl: corpsCacheTTL) {
            return cached
        }
        // The API needs Accept: application/json or it redirects to a .html page
        let json = try await fetch(client, corpsAPI, accept: "application/json")
        let data = Data(json.utf8)
        let decoded = try JSONDecoder().decode(MapResponse.self, from: data)
        let corps = decoded.locations.compactMap { loc -> Corps? in
            guard let url = loc.url,
                  let m = url.range(of: #"https?://www\.heilsarmee\.de/([a-z0-9-]+)\.html"#, options: .regularExpression),
                  let slug = url[m].split(separator: "/").last?.replacingOccurrences(of: ".html", with: "") else {
                return nil
            }
            return Corps(
                city: loc.address?.city ?? "",
                name: loc.name,
                slug: String(slug),
                url: "https://www.heilsarmee.de/\(slug)/termineveranstaltungen.html"
            )
        }.sorted { ($0.city.lowercased(), $0.name.lowercased()) < ($1.city.lowercased(), $1.name.lowercased()) }
        await Cache.shared.set("corps", corps, ttl: corpsCacheTTL)
        return corps
    }

    static func scrapeEvents(_ client: Client, siteURL: String, showTime: Bool) async throws -> [HaEvent] {
        let (base, path) = try parseSiteURL(siteURL)
        let cacheKey = "events:\(base)\(path):\(showTime)"
        if let cached: [HaEvent] = await Cache.shared.get(cacheKey, as: [HaEvent].self) {
            return cached
        }

        func fetchPage(_ page: Int) async throws -> String {
            var q = ["view": "list"]
            if page > 1 { q["page_e"] = "\(page)" }
            return try await fetch(client, base + path, query: q)
        }

        let first = try await fetchPage(1)
        let doc = try SwiftSoup.parse(first)
        let pages = (try? doc.select(".pagination__link a").array()
            .compactMap { try? Int($0.text().trimmingCharacters(in: .whitespaces)) }
            .max()) ?? 1

        var events = try parseEvents(html: first, showTime: showTime)
        if pages > 1 {
            // fetch remaining pages in bounded batches of 4, preserving page order
            let rest: [HaEvent] = try await withThrowingTaskGroup(of: (Int, [HaEvent]).self) { group in
                var pending: [Int] = []
                var results: [(Int, [HaEvent])] = []
                var nextPage = 2
                func fill() {
                    while pending.count < 4, nextPage <= pages {
                        let p = nextPage; nextPage += 1
                        pending.append(p)
                        group.addTask { (p, try parseEvents(html: await fetchPage(p), showTime: showTime)) }
                    }
                }
                fill()
                while let (idx, evs) = try await group.next() {
                    results.append((idx, evs))
                    pending.removeAll { $0 == idx }
                    fill()
                }
                return results.sorted { $0.0 < $1.0 }.flatMap { $0.1 }
            }
            events += rest
        }
        await Cache.shared.set(cacheKey, events)
        return events
    }

    static func parseEvents(html: String, showTime: Bool) throws -> [HaEvent] {
        let doc = try SwiftSoup.parse(html)
        var events: [HaEvent] = []
        for row in try doc.select(".listing-row--event").array() {
            guard let timeEl = try? row.select("time").first() else { continue }
            let dt = (try? timeEl.attr("datetime")) ?? ""
            let headline = try? row.select(".listing-row__headline").first()?.text()
            var title = (headline ?? (try? row.text()))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if showTime, let attributed = try? timeEl.text() {
                let timeText = String(attributed)
                if let r = timeText.range(of: "\\d{2}:\\d{2}", options: .regularExpression) {
                    title = "\(timeText[r]) \(title)"
                }
            }
            events.append(HaEvent(start: dt, title: title))
        }
        return events
    }
}
