import Foundation
import Security

/// `highWater` is the highest version ever accepted. `floor` is the highest `minVersion` seen.
/// Never lower either mark, even if state.json is lost or corrupted.
struct EngineWatermark: Sendable {
    let service: String
    static let live = EngineWatermark(service: "com.drstanfield.healthroadmap.engine-watermark")

    /// Zero means the mark was never set or is unreadable now.
    func read() -> (highWater: Int, floor: Int) {
        (value("highWater"), value("floor"))
    }

    func raise(highWater: Int, floor: Int) {
        set("highWater", highWater)
        set("floor", floor)
    }

    private func query(_ account: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
    }

    private func value(_ account: String) -> Int {
        var query = query(account)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return 0 }
        return Int(String(decoding: data, as: UTF8.self)) ?? 0
    }

    private func set(_ account: String, _ number: Int) {
        guard number > value(account) else { return }
        let data = Data(String(number).utf8)
        let update = [kSecValueData as String: data] as CFDictionary
        if SecItemUpdate(query(account) as CFDictionary, update) == errSecItemNotFound {
            var add = query(account)
            add[kSecValueData as String] = data
            // Keep the marks on this device so a backup or another phone never carries them.
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            SecItemAdd(add as CFDictionary, nil)
        }
    }
}
