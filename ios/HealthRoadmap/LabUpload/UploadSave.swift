import Foundation
import JavaScriptCore

/// The order comes from the engine queue, never from the JSON.
typealias UploadSaveAnswer = (result: UploadSaveResult, order: Int?)

extension HealthEngine {
    /// In the `saving` phase, `originals` maps file IDs to MIME types. A missing door returns nil.
    /// `read` runs on the engine's queue by file ID and returns nil for unreadable originals.
    func uploadSave(state: String, recordJSON: String, erase: String, now: Date, deviceId: String,
                    originals: [String: String], read: @escaping @Sendable (String) -> Data?) async throws -> UploadSaveAnswer? {
        let reader: @convention(block) (String) -> JSValue = { id in
            let context = JSContext.current()!
            return read(id).map { EngineNatives.arrayBuffer($0, in: context) } ?? JSValue(nullIn: context)
        }
        let originalsJSON = String(decoding: try JSONEncoder().encode(originals), as: UTF8.self)
        let stampedAnswer: (String, Int)?
        do {
            stampedAnswer = try await doorUploadSaveJson(stateJson: state, recordJson: recordJSON, erase: erase, nowIso: now.formatted(Self.iso),
                                                         deviceId: deviceId, originalsJson: originalsJSON,
                                                         readOriginal: unsafeBitCast(reader, to: AnyObject.self), fits: true, letters: true, read: stamped)
        } catch EngineError.refused(let words, _, _) {
            return (UploadSaveResult(ok: false, record: nil, erase: nil, message: words, outcome: nil), nil)
        }
        guard let (json, order) = stampedAnswer else { return nil }
        return (try Self.readUploadSaveJson(json), order)
    }

    /// Probe with a state that saves nothing.
    func runsSharedUpload() async -> Bool {
        guard case .answered(let state)?? = try? uploadStart(platform: "phone"),
              case .answered(let view)?? = try? uploadView(state: state, record: "", now: .now, cloudConnected: false, deviceId: "probe"),
              UploadView.decoded(view)?.phase != nil else { return false }
        let probe = try? await uploadSave(state: state, recordJSON: "", erase: "", now: .now, deviceId: "probe", originals: [:], read: { _ in nil })
        return probe != nil
    }

    /// Files known, files failed, and seconds to the first read.
    func uploadUsage(state: String) throws -> UploadUsage? {
        guard case .answered(let json)? = try UploadDoors.answer({ try doorUploadUsageJson(stateJson: state) }) else { return nil }
        return try Self.readUploadUsageJson(json)
    }
}
