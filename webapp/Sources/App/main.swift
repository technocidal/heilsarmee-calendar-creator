import Configuration
import ConsoleLogger
import Vapor

@main
struct Entrypoint {
    static func main() async throws {
        // "mcp" subcommand — stdio transport for local MCP clients (Claude Desktop etc.)
        if CommandLine.arguments.count > 1 && CommandLine.arguments[1] == "mcp" {
            try await MCPServer.runStdio()
            return
        }

        // Console logger honoring LOG_LEVEL (default threshold: info).
        // Bootstrapped only on the server path — stdout is the MCP stdio channel.
        let configReader = ConfigReader(providers: [
            CommandLineArgumentsProvider(),
            EnvironmentVariablesProvider(),
        ])
        ConsoleLogger.bootstrapWithConfigReader(config: configReader)

        let app = try Application(configReader: configReader)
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
