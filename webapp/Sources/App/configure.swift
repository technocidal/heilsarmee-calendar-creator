import Foundation
import Logging
import Valkey
import Vapor

func configure(_ app: Application) async throws {
    // Log all requests at .debug (visible with LOG_LEVEL=debug); routine request
    // noise stays out of the default info threshold. ErrorMiddleware unchanged.
    app.middleware = Middlewares()
    app.middleware.use(RouteLoggingMiddleware(logLevel: .debug))
    app.middleware.use(ErrorMiddleware.default(environment: app.environment))
    app.middleware.use(app.makeFileMiddleware())

    let logger = Logger(label: "ha-kalender")

    // Valkey cache (VALKEY_URL, e.g. redis://valkey:6379); falls back to memory
    if let url = ProcessInfo.processInfo.environment["VALKEY_URL"], !url.isEmpty {
        let comps = URLComponents(string: url)!
        let host = comps.host ?? "localhost"
        let port = comps.port ?? 6379
        let client = ValkeyClient(.hostname(host, port: port))
        Task { await client.run() } // connection pool background process, lives for app lifetime
        Cache.shared = Cache(valkey: client, ttl: 7200)
        logger.debug("Cache: Valkey at \(host):\(port)")
    } else {
        Cache.shared = Cache(valkey: nil, ttl: 7200)
        logger.debug("Cache: in-memory (VALKEY_URL not set)")
    }

    try routes(app)

    // Initialize MCP HTTP server (endpoint mounted at /mcp in routes)
    await MCPServer.setupHTTP(app: app)
}
