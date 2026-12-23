import Foundation
import Security

struct OAuthTokens: Codable, Equatable, Sendable {
    var accessToken: String
    var refreshToken: String
    var expiresAt: Date
}

/// After a restart, background sync can read tokens once the phone has been unlocked.
/// ThisDeviceOnly prevents migration to another phone from a backup.
struct TokenStore: Sendable {
    /// Tests must use their own Keychain service.
    let service: String
    #if DEBUG
    var failsSaves = false
    var failsDeletes = false
    #endif

    init(service: String = "com.drstanfield.healthroadmap.oauth") {
        self.service = service
    }

    func save(_ tokens: OAuthTokens, for provider: CloudProvider) throws {
        #if DEBUG
        guard !failsSaves else { throw KeychainError(status: errSecNotAvailable) }
        #endif
        let data = try JSONEncoder().encode(tokens)
        let query = baseQuery(provider)
        let update: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        var status = SecItemUpdate(query as CFDictionary, update as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(query.merging(update) { $1 } as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw KeychainError(status: status) }
    }

    func load(_ provider: CloudProvider) -> OAuthTokens? {
        var query = baseQuery(provider)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return try? JSONDecoder().decode(OAuthTokens.self, from: data)
    }

    func accessibility(_ provider: CloudProvider) -> String? {
        var query = baseQuery(provider)
        query[kSecReturnAttributes as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let attributes = item as? [String: Any] else { return nil }
        return attributes[kSecAttrAccessible as String] as? String
    }

    /// True even if the provider already had no item.
    @discardableResult
    func delete(_ provider: CloudProvider) -> Bool {
        #if DEBUG
        guard !failsDeletes else { return false }
        #endif
        let status = SecItemDelete(baseQuery(provider) as CFDictionary)
        return status == errSecSuccess || status == errSecItemNotFound
    }

    private func baseQuery(_ provider: CloudProvider) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: provider.rawValue,
        ]
    }
}

struct KeychainError: LocalizedError {
    let status: OSStatus
    var errorDescription: String? { "The Keychain refused to keep the sign-in (\(status))." }
}
