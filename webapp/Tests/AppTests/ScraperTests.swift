import XCTest
@testable import App

final class ScraperTests: XCTestCase {
    func testParseEventsExtractsTimeAndTitle() throws {
        let html = """
        <div class="listing-row--event">
          <time datetime="2026-12-01T10:00:00+01:00">01.12.2026 10:00–13:00</time>
          <span class="listing-row__headline">Secondhand-Shop und Spendenannahme</span>
        </div>
        <div class="listing-row--event">
          <time datetime="2026-12-06T10:00:00+01:00">06.12.2026</time>
          <span class="listing-row__headline">Gottesdienst</span>
        </div>
        """
        let events = try Scraper.parseEvents(html: html, showTime: true)
        XCTAssertEqual(events.count, 2)
        XCTAssertEqual(events[0].start, "2026-12-01T10:00:00+01:00")
        XCTAssertEqual(events[0].title, "10:00 Secondhand-Shop und Spendenannahme")
        XCTAssertEqual(events[1].title, "Gottesdienst") // no HH:MM in text → no prefix
    }

    func testParseEventsWithoutTime() throws {
        let html = """
        <div class="listing-row--event">
          <time datetime="2026-12-06T10:00:00+01:00">06.12.2026</time>
          <span class="listing-row__headline">Gottesdienst</span>
        </div>
        """
        let events = try Scraper.parseEvents(html: html, showTime: false)
        XCTAssertEqual(events[0].title, "Gottesdienst")
    }

    func testParseSiteURL() throws {
        let (base, path) = try Scraper.parseSiteURL("www.heilsarmee.de/leipzig/termineveranstaltungen.html")
        XCTAssertEqual(base, "https://www.heilsarmee.de")
        XCTAssertEqual(path, "/leipzig/termineveranstaltungen.html")
    }
}
