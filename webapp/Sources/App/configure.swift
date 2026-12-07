import Vapor

func configure(_ app: Application) async throws {
    app.middleware.use(app.makeFileMiddleware())
    try routes(app)
}
