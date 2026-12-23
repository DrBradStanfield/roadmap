import Foundation

extension RecordStore {
    enum Original: Equatable {
        case file(Data)
        case noCloud
        case failed(Failure)
    }

    enum Failure: Equatable {
        /// The cloud refused the sign-in.
        case signIn
        /// No network, no cloud response, or an unrecognized error.
        case unreachable
        /// The cloud record is still opening.
        case opening
        /// The record names no original for this document.
        case missing
        /// The engine does not support originals or the cloud gave nothing.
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

    nonisolated static func failure(_ error: Error) -> Failure {
        switch error {
        case HealthEngine.EngineError.cloud(.notOpen): .opening
        case HealthEngine.EngineError.cloud(.noOriginal): .missing
        case HealthEngine.EngineError.cloud(.signIn): .signIn
        default: .unreachable
        }
    }
}
