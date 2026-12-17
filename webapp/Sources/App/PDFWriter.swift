import Foundation

/// Minimal pure-Swift PDF writer for simple text documents.
/// Works on Linux (no CoreGraphics/PDFKit dependency).
/// Supports: A4/A3 portrait/landscape pages, Helvetica text, multi-page.
enum PDFWriter {

    struct Page {
        let width: Double   // points (1pt = 1/72 inch)
        let height: Double
        var lines: [(text: String, x: Double, y: Double, size: Double)] = []

        init(width: Double, height: Double) {
            self.width = width
            self.height = height
        }

        mutating func addLine(_ text: String, x: Double, y: Double, size: Double = 10) {
            lines.append((text, x, y, size))
        }
    }

    /// Paper sizes in points (72pt = 1 inch). Width/height already swapped for landscape.
    enum Paper {
        case a4Portrait, a4Landscape, a3Portrait, a3Landscape

        var size: (w: Double, h: Double) {
            switch self {
            case .a4Portrait:  return (595.28, 841.89)
            case .a4Landscape: return (841.89, 595.28)
            case .a3Portrait:  return (841.89, 1190.55)
            case .a3Landscape: return (1190.55, 841.89)
            }
        }
    }

    /// Generate a PDF from pages. Returns the PDF file bytes.
    static func generate(pages: [Page]) -> Data {
        var objects: [String] = []
        // Object numbering: 1 = Catalog, 2 = Pages, then per page: Page + Content
        // We build objects sequentially.

        let pageCount = pages.count
        var pageObjNums: [Int] = []
        var contentObjNums: [Int] = []

        // Reserve: 1=Catalog, 2=Pages, 3=Font
        var nextObj = 4
        for _ in pages {
            pageObjNums.append(nextObj); nextObj += 1
            contentObjNums.append(nextObj); nextObj += 1
        }

        // Object 1: Catalog
        objects.append("<< /Type /Catalog /Pages 2 0 R >>")
        // Object 2: Pages
        let kids = pageObjNums.map { "\($0) 0 R" }.joined(separator: " ")
        objects.append("<< /Type /Pages /Kids [\(kids)] /Count \(pageCount) >>")
        // Object 3: Font (Helvetica, standard 14 font — no embedding needed)
        objects.append("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")

        for (i, page) in pages.enumerated() {
            let pageNum = pageObjNums[i]
            let contentNum = contentObjNums[i]

            // Page object
            objects.append("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 \(page.width) \(page.height)] /Resources << /Font << /F1 3 0 R >> >> /Contents \(contentNum) 0 R >>")

            // Content stream
            var stream = "BT\n"
            for line in page.lines {
                // Escape parentheses and backslashes in text
                let escaped = line.text
                    .replacingOccurrences(of: "\\", with: "\\\\")
                    .replacingOccurrences(of: "(", with: "\\(")
                    .replacingOccurrences(of: ")", with: "\\)")
                stream += "/F1 \(line.size) Tf \(line.x) \(line.y) Td (\(escaped)) Tj ET\n"
            }
            let contentData = stream.data(using: .utf8)!
            objects.append("<< /Length \(contentData.count) >>\nstream\n\(stream)endstream")
        }

        // Assemble PDF
        var pdf = Data()
        pdf.append("%PDF-1.4\n".data(using: .utf8)!)

        var offsets: [Int] = []
        for (idx, obj) in objects.enumerated() {
            offsets.append(pdf.count)
            pdf.append("\(idx + 1) 0 obj\n\(obj)\nendobj\n".data(using: .utf8)!)
        }

        let xrefOffset = pdf.count
        pdf.append("xref\n0 \(objects.count + 1)\n".data(using: .utf8)!)
        pdf.append("0000000000 65535 f \n".data(using: .utf8)!)
        for offset in offsets {
            pdf.append(String(format: "%010d 00000 n \n", offset).data(using: .utf8)!)
        }
        pdf.append("trailer\n<< /Size \(objects.count + 1) /Root 1 0 R >>\nstartxref\n\(xrefOffset)\n%%EOF".data(using: .utf8)!)

        return pdf
    }

    // MARK: - Calendar / event list layouts

    private static let germanMonths = ["Januar","Februar","März","April","Mai","Juni",
                                       "Juli","August","September","Oktober","November","Dezember"]

    /// Build a simple event-list PDF (one page per month, portrait, A4 or A3).
    static func eventListPDF(
        events: [HaEvent],
        corpsName: String,
        paper: Paper = .a4Portrait,
        showTime: Bool = true
    ) -> Data {
        let (w, h) = paper.size
        let margin: Double = 40
        let titleSize: Double = paper == .a4Portrait ? 18 : 26
        let headerSize: Double = paper == .a4Portrait ? 12 : 15
        let daySize: Double = paper == .a4Portrait ? 11 : 14
        let eventSize: Double = paper == .a4Portrait ? 9 : 12
        let lineHeight: Double = eventSize + 3

        // Group events by month "YYYY-MM"
        var byMonth: [String: [HaEvent]] = [:]
        for ev in events {
            let key = String(ev.start.prefix(7))
            byMonth[key, default: []].append(ev)
        }
        let months = byMonth.keys.sorted()

        var pages: [Page] = []
        for month in months {
            var page = Page(width: w, height: h)
            let label = monthLabel(month)
            page.addLine("\(corpsName) — \(label)", x: margin, y: h - margin, size: titleSize)
            // underline
            page.addLine(String(repeating: "─", count: Int((w - 2 * margin) / (titleSize * 0.5))), x: margin, y: h - margin - 6, size: titleSize * 0.4)

            var y = h - margin - 30
            let monthEvents = (byMonth[month] ?? []).sorted { $0.start < $1.start }
            var lastDay = ""
            for ev in monthEvents {
                let day = String(ev.start.prefix(10)) // YYYY-MM-DD
                let dayLabel = germanDate(day)
                if day != lastDay {
                    if y < margin + lineHeight { break }
                    page.addLine(dayLabel, x: margin, y: y, size: headerSize)
                    y -= headerSize + 4
                    lastDay = day
                }
                if y < margin + lineHeight { break }
                var title = ev.title
                if showTime, let r = title.range(of: "\\d{2}:\\d{2}", options: .regularExpression) {
                    // already has time prefix
                }
                page.addLine("  • \(title)", x: margin + 10, y: y, size: eventSize)
                y -= lineHeight
            }
            pages.append(page)
        }
        if pages.isEmpty {
            var page = Page(width: w, height: h)
            page.addLine("\(corpsName) — Keine Termine gefunden.", x: margin, y: h - margin, size: titleSize)
            pages.append(page)
        }
        return generate(pages: pages)
    }

    /// Build a simple month-calendar grid PDF (landscape).
    static func monthCalendarPDF(
        events: [HaEvent],
        corpsName: String,
        month: String, // "YYYY-MM"
        paper: Paper = .a4Landscape
    ) -> Data {
        let (w, h) = paper.size
        let margin: Double = 30
        let titleSize: Double = paper == .a4Landscape ? 14 : 18
        let headerSize: Double = paper == .a4Landscape ? 8 : 10
        let daySize: Double = paper == .a4Landscape ? 8 : 10
        let eventSize: Double = paper == .a4Landscape ? 6 : 7

        let label = monthLabel(month)
        var page = Page(width: w, height: h)
        page.addLine("\(corpsName) — \(label)", x: margin, y: h - margin, size: titleSize)

        // Parse month
        let parts = month.split(separator: "-").map { Int($0)! }
        let year = parts[0], mon = parts[1]
        let firstWeekday = weekdayOf(year: year, month: mon, day: 1) // 1=Mon..7=Sun
        let daysInMonth = daysIn(year: year, month: mon)

        let gridTop = h - margin - 25
        let gridLeft = margin
        let cols = 7
        let cellW = (w - 2 * margin) / Double(cols)
        let cellH = (gridTop - margin) / 6.0 // up to 6 rows

        // Weekday headers (Mon..Sun)
        let weekdays = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"]
        for (i, wd) in weekdays.enumerated() {
            page.addLine(wd, x: gridLeft + Double(i) * cellW + 3, y: gridTop - 10, size: headerSize)
        }

        // Group events by day
        var eventsByDay: [Int: [HaEvent]] = [:]
        for ev in events where ev.start.hasPrefix(month) {
            if let d = Int(ev.start.dropFirst(8).prefix(2)) {
                eventsByDay[d, default: []].append(ev)
            }
        }

        for day in 1...daysInMonth {
            let idx = (day + firstWeekday - 2) // 0-based cell index
            let col = idx % cols
            let row = idx / cols
            let x = gridLeft + Double(col) * cellW
            let y = gridTop - 22 - Double(row) * cellH
            page.addLine("\(day)", x: x + 3, y: y + cellH - daySize - 2, size: daySize)
            var ey = y + cellH - daySize - 6
            for ev in (eventsByDay[day] ?? []).sorted(by: { $0.start < $1.start }) {
                if ey < y + 2 { break }
                var t = ev.title
                if let r = t.range(of: "\\d{2}:\\d{2}", options: .regularExpression) {
                    t = String(t[r]) + " " + t[t.range(of: "\\d{2}:\\d{2}", options: .regularExpression)!.upperBound...].trimmingCharacters(in: .whitespaces)
                }
                // Truncate long titles
                if t.count > 22 { t = String(t.prefix(20)) + "…" }
                page.addLine(t, x: x + 3, y: ey, size: eventSize)
                ey -= eventSize + 1
            }
        }
        return generate(pages: [page])
    }

    // MARK: - Helpers

    private static func monthLabel(_ month: String) -> String {
        let parts = month.split(separator: "-").map { Int($0)! }
        return "\(germanMonths[parts[1] - 1]) \(parts[0])"
    }

    private static func germanDate(_ iso: String) -> String {
        // "2026-12-01" → "Mo, 01.12.2026"
        let parts = iso.split(separator: "-").map { Int($0)! }
        let wd = weekdayOf(year: parts[0], month: parts[1], day: parts[2])
        let names = ["", "Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"]
        return "\(names[wd]), \(String(format: "%02d", parts[2])).\(String(format: "%02d", parts[1])).\(parts[0])"
    }

    private static func weekdayOf(year: Int, month: Int, day: Int) -> Int {
        // Zeller-like: returns 1=Monday..7=Sunday
        var y = year, m = month
        if m < 3 { m += 12; y -= 1 }
        let h = (day + (13 * (m + 1)) / 5 + y + y / 4 - y / 100 + y / 400) % 7
        // h: 0=Saturday, 1=Sunday, 2=Monday, ... 6=Friday
        return ((h + 5) % 7) + 1
    }

    private static func daysIn(year: Int, month: Int) -> Int {
        switch month {
        case 1, 3, 5, 7, 8, 10, 12: return 31
        case 4, 6, 9, 11: return 30
        case 2: return (year % 4 == 0 && year % 100 != 0) || year % 400 == 0 ? 29 : 28
        default: return 30
        }
    }
}
