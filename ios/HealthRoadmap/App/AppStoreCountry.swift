import Foundation
import StoreKit

enum AppStoreCountry {
    static let key = "appStoreCountry"
    static let earlierKey = "appStoreCountryIsUS"
    static let us = "USA"

    static func saved(in defaults: UserDefaults = .app) -> String? {
        #if DEBUG
        if let forced { return forced }
        #endif
        return testing ? nil : stored(in: defaults)
    }

    static func current(in defaults: UserDefaults = .app) async -> String? {
        #if DEBUG
        if let forced { return forced }
        #endif
        guard !testing else { return nil }
        return remember(await Storefront.current?.countryCode, in: defaults)
    }

    /// Keep the saved code when StoreKit cannot say, so a passing gap never drops a person's list.
    static func remember(_ countryCode: String?, in defaults: UserDefaults) -> String? {
        guard let countryCode else { return stored(in: defaults) }
        defaults.set(countryCode, forKey: key)
        return countryCode
    }

    private static func stored(in defaults: UserDefaults) -> String? {
        defaults.string(forKey: key) ?? (defaults.bool(forKey: earlierKey) ? us : nil)
    }

    // Tests must not depend on the simulator's account.
    private static var testing: Bool {
        Analytics.isTesting(environment: ProcessInfo.processInfo.environment, arguments: ProcessInfo.processInfo.arguments)
    }

    #if DEBUG
    static var forced: String? {
        UserDefaults.standard.string(forKey: "StorefrontCountry")
    }
    #endif
}

extension RecordStore {
    func follow(storefront code: String?) async {
        guard await engine.storefront != code else { return }
        await engine.useStorefront(code)
        await redraw().value
    }
}
