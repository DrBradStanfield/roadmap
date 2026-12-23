import Foundation

/// Send chat and lab uploads to the education server, never directly to Anthropic.
/// The phone holds no Anthropic key.
enum ServerConfig {
    static var baseURL: URL {
        #if DEBUG
        if let override = ProcessInfo.processInfo.environment["HEALTH_ROADMAP_SERVER"], let url = URL(string: override) {
            return url
        }
        #endif
        #if DEBUG && targetEnvironment(simulator)
        // The simulator reaches the server on this Mac via loopback.
        return URL(string: "http://127.0.0.1:3000")!
        #else
        return URL(string: "https://health-tool-edu.fly.dev")!
        #endif
    }
}
