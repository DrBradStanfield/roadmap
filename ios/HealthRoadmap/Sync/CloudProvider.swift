import Foundation

/// The raw values are health-core's backend ids.
enum CloudProvider: String, CaseIterable, Codable, Identifiable, Sendable {
    case dropbox
    case googleDrive = "google-drive"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .dropbox: "Dropbox"
        case .googleDrive: "Google Drive"
        }
    }

    var folder: String {
        switch self {
        case .dropbox: "Dropbox › Apps › Health Plan by Dr Brad"
        case .googleDrive: "Google Drive › Health Plan by Dr Brad"
        }
    }

    /// Use the web's Dropbox app so the phone and website see one file.
    /// The PKCE client id is public by design.
    static let dropboxAppKey = "xf96vqvjotm5xhx"

    /// Use the web's Google Cloud project so `drive.file` can see files it made.
    static let googleIOSClientId = "687809032623-chsdl61oed3k2p95p24bl26oo4aj2lo6.apps.googleusercontent.com"

    var clientId: String {
        switch self {
        case .dropbox: Self.dropboxAppKey
        case .googleDrive: Self.googleIOSClientId
        }
    }

    var isConfigured: Bool { !clientId.isEmpty }

    /// Dropbox's iOS SDK uses `db-<app key>`. Google uses the iOS client's reversed id.
    var callbackScheme: String {
        switch self {
        case .dropbox: "db-\(Self.dropboxAppKey)"
        case .googleDrive: Self.googleIOSClientId.split(separator: ".").reversed().joined(separator: ".")
        }
    }

    /// Must match a redirect URI the provider's console lists, character for character.
    var redirectURI: String {
        switch self {
        case .dropbox: "\(callbackScheme)://2/token"
        case .googleDrive: "\(callbackScheme):/oauth2redirect"
        }
    }

    var authorizeURL: URL {
        switch self {
        case .dropbox: URL(string: "https://www.dropbox.com/oauth2/authorize")!
        case .googleDrive: URL(string: "https://accounts.google.com/o/oauth2/v2/auth")!
        }
    }

    var tokenURL: URL {
        switch self {
        case .dropbox: URL(string: "https://api.dropboxapi.com/oauth2/token")!
        case .googleDrive: URL(string: "https://oauth2.googleapis.com/token")!
        }
    }

    /// Request only `drive.file` to limit access to the app's files.
    static let driveFileScope = "https://www.googleapis.com/auth/drive.file"

    /// Dropbox requires offline access for a refresh token.
    /// Google gives one to an iOS client by default.
    var extraAuthorizeParameters: [String: String] {
        switch self {
        case .dropbox: ["token_access_type": "offline"]
        case .googleDrive: ["scope": Self.driveFileScope]
        }
    }
}
