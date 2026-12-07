import Foundation

/// Simple in-memory TTL cache with structured-concurrency-safe locking.
actor TTLCache {
    static let shared = TTLCache()

    private struct Entry {
        let value: Codable & Sendable
        let timestamp: Date
    }

    private var storage: [String: (any Codable & Sendable, Date)] = [:]
    private let ttl: TimeInterval

    init(ttl: TimeInterval = 7200) {
        self.ttl = ttl
    }

    func get<T: Codable & Sendable>(_ key: String, as type: T.Type) -> T? {
        guard let entry = storage[key], Date().timeIntervalSince(entry.1) < ttl else { return nil }
        return entry.0 as? T
    }

    func set<T: Codable & Sendable>(_ key: String, _ value: T) {
        storage[key] = (value, Date())
    }
}
