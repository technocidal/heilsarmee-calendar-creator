import XCTest
@testable import App
import Vapor

final class LoggingConfigTests: XCTestCase {
    func testRouteLoggingAtDebugAndErrorMiddlewarePreserved() async throws {
        let app = try Application(.testing)
        try await configure(app)
        let middlewares = app.middleware.resolve()

        // Exactly one route logger, at .debug — Vapor's default .info logger is replaced.
        let routeLoggers = middlewares.compactMap { $0 as? RouteLoggingMiddleware }
        XCTAssertEqual(routeLoggers.count, 1)
        XCTAssertEqual(routeLoggers.first?.logLevel, .debug)

        // ErrorMiddleware.default(environment:) is preserved.
        XCTAssertTrue(middlewares.contains { $0 is ErrorMiddleware })

        try await app.shutdown()
    }
}
