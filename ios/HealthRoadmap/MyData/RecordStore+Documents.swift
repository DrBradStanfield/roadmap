import Foundation

/// The documents My health lists (US-73 AC12): reading a listed document's original. Split out of
/// RecordStore.swift to keep it under the file-size ratchet (US-64 AC23).
extension RecordStore {
    /// A listed document's original (US-73 AC12), as the web's "View original file" reads it: from
    /// the cloud the record is in, by the document's id. On the phone alone there is no cloud to read.
    enum Original: Equatable {
        case file(Data)
        case noCloud
        case failed(Failure)
    }

    /// Why an original did not load (PR 972 review R6), from the engine's cloud failure (US-25 AC52).
    enum Failure: Equatable {
        /// The cloud refused the sign-in.
        case signIn
        /// No network, or the cloud did not answer.
        case unreachable
        /// The cloud record is still opening.
        case opening
        /// The record names no original for this document (deleted on another device, say).
        case missing
        /// This engine has no door for originals, or the cloud gave nothing.
        case unavailable
    }

    func original(of id: String) async -> Original {
        guard cloudErase != nil else { return .noCloud }
        do {
            guard let data = try await engine.documentOriginal(id: id), !data.isEmpty else { return .failed(.unavailable) }
            return .file(data)
        } catch {
            return .failed(Self.failure(error))
        }
    }

    /// The engine's failure by its cloud reason; anything else reads as unreachable.
    nonisolated static func failure(_ error: Error) -> Failure {
        switch error {
        case HealthEngine.EngineError.cloud(.notOpen): .opening
        case HealthEngine.EngineError.cloud(.noOriginal): .missing
        case HealthEngine.EngineError.cloud(.signIn): .signIn
        default: .unreachable
        }
    }
}
