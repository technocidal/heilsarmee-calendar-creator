import Vapor

@main
struct Entrypoint {
    static func main() async throws {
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
