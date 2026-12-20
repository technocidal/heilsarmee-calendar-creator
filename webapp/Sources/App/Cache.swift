import Foundation
import Valkey

/// Shared TTL cache backed by Valkey when configured (VALKEY_URL),
/// falling back to in-memory storage otherwise.
final class Cache: @unchecked Sendable {
    nonisolated(unsafe) static var shared = Cache()

    private let valkey: ValkeyClient?
    private let ttl: Int
    private let memory = MemoryStore()

    init(valkey: ValkeyClient? = nil, ttl: Int = 7200) {
        self.valkey = valkey
        self.ttl = ttl
    }

    func get<T: Codable & Sendable>(_ key: String, as type: T.Type) async -> T? {
        await get(key, as: type, ttl: ttl)
    }

    func get<T: Codable & Sendable>(_ key: String, as type: T.Type, ttl: Int) async -> T? {
        if let valkey {
            guard let resp = try? await valkey.get(ValkeyKey(key)),
                  let data = String(decoding: resp, as: UTF8.self).data(using: .utf8) else { return nil }
            return try? JSONDecoder().decode(T.self, from: data)
        }
        guard let data = await memory.get(key, ttl: TimeInterval(ttl)) else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }

    func set<T: Codable & Sendable>(_ key: String, _ value: T) async {
        await set(key, value, ttl: ttl)
    }

    func set<T: Codable & Sendable>(_ key: String, _ value: T, ttl: Int) async {
        guard let data = try? JSONEncoder().encode(value),
              let json = String(data: data, encoding: .utf8) else { return }
        if let valkey {
            _ = try? await valkey.set(ValkeyKey(key), value: json, expiration: .seconds(ttl))
            return
        }
        await memory.set(key, data: data, ttl: TimeInterval(ttl))
    }
}

/// Actor-isolated in-memory fallback store.
private actor MemoryStore {
    private var storage: [String: (Data, Date, TimeInterval)] = [:]

    func get(_ key: String, ttl: TimeInterval) -> Data? {
        // The entry's own stored TTL is authoritative — a long-lived entry (e.g.
        // the corps list) stays valid even when read through the default short TTL.
        guard let entry = storage[key],
              Date().timeIntervalSince(entry.1) < entry.2 else { return nil }
        return entry.0
    }

    func set(_ key: String, data: Data, ttl: TimeInterval) {
        storage[key] = (data, Date(), ttl)
    }
}
