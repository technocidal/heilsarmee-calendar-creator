import Vapor

@main
struct Entrypoint {
    static func main() async throws {
        // "mcp" subcommand — stdio transport for local MCP clients (Claude Desktop etc.)
        if CommandLine.arguments.count > 1 && CommandLine.arguments[1] == "mcp" {
            try await MCPServer.runStdio()
            return
        }

        let app = try Application()
        do {
            try await configure(app)
            try await app.run()
            try await app.shutdown()
        } catch {
            try? await app.shutdown()
            throw error
        }
    }
}
