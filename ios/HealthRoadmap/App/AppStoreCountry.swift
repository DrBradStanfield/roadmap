import Foundation
import StoreKit

/// This iPhone's App Store storefront country (US-61 AC5, US-80 AC2): the phone's twin of the web's Liquid market
/// country. The engine decides from it which suggested supplements a known adult sees (Dr Brad's products in the US,
/// the drink elsewhere but New Zealand); Swift only passes it on. StoreKit's answer is kept on the phone, so a launch
/// draws at once with the last one and never waits on StoreKit. No storefront (no Apple ID, or StoreKit cannot say)
/// keeps the last answer; with none saved there is none. Never under the tests, so no test depends on the
/// simulator's account.
enum AppStoreCountry {
    static let key = "appStoreCountry"
    /// Where builds before US-80 kept whether it was the US; read once, when no code is saved yet.
    static let earlierKey = "appStoreCountryIsUS"
    /// StoreKit's code for the US, which an engine before US-80 reads as `isUS`.
    static let us = "USA"

    /// The last code StoreKit gave; nil before it has given one.
    static func saved(in defaults: UserDefaults = .app) -> String? {
        #if DEBUG
        if let forced { return forced }
        #endif
        return testing ? nil : stored(in: defaults)
    }

    /// StoreKit's code now, kept for the next launch.
    static func current(in defaults: UserDefaults = .app) async -> String? {
        #if DEBUG
        if let forced { return forced }
        #endif
        guard !testing else { return nil }
        return remember(await Storefront.current?.countryCode, in: defaults)
    }

    /// StoreKit's country code, kept for the next launch. Nil (StoreKit cannot say now) keeps
    /// the saved code and writes nothing, so a passing gap never drops a person's list.
    static func remember(_ countryCode: String?, in defaults: UserDefaults) -> String? {
        guard let countryCode else { return stored(in: defaults) }
        defaults.set(countryCode, forKey: key)
        return countryCode
    }

    private static func stored(in defaults: UserDefaults) -> String? {
        defaults.string(forKey: key) ?? (defaults.bool(forKey: earlierKey) ? us : nil)
    }

    private static var testing: Bool {
        Analytics.isTesting(environment: ProcessInfo.processInfo.environment, arguments: ProcessInfo.processInfo.arguments)
    }

    #if DEBUG
    /// DEBUG builds only (compiled out of Release): the launch argument `-StorefrontCountry USA`
    /// (or any other code, `NZL` say) stands in for StoreKit, for simulator checks and screenshots.
    static var forced: String? {
        UserDefaults.standard.string(forKey: "StorefrontCountry")
    }
    #endif
}

extension RecordStore {
    /// The App Store storefront's country (US-61, US-80, `AppStoreCountry`): a change draws the
    /// record again, so the suggested supplements follow it.
    func follow(storefront code: String?) async {
        guard await engine.storefront != code else { return }
        await engine.useStorefront(code)
        await redraw().value
    }
}
