// Generated from ios/engine/contract.ts by `npx tsx ios/scripts/gen-contract.ts`. Never edit it:
// ios/engine/contract-drift.test.ts fails when it differs from what the contract generates.

import Foundation
import JavaScriptCore

struct UploadViewFit: Codable, Equatable, Hashable, Sendable {
    let fileId: String
    let title: String
    let printed: String?
    let line: String?
    let ready: Bool
    let day: String?
    let dayLabel: String?
    let pickerLine: String?
    let screening: UploadViewFitTick?
}

struct UploadViewFitOption: Codable, Equatable, Hashable, Sendable {
    let value: String
    let label: String
}

struct UploadViewFitResult: Codable, Equatable, Hashable, Sendable {
    let label: String
    let value: String
    let hint: String?
    let options: [UploadViewFitOption]
}

struct UploadViewFitTick: Codable, Equatable, Hashable, Sendable {
    let checked: Bool
    let disabled: Bool
    let result: UploadViewFitResult?
}

extension HealthEngine {

    /// `uploadStepJson`: answers at once; nil from an engine without it.
    func doorUploadStepJson(stateJson: String, eventJson: String, recordJson: String, deviceId: String, fits: Bool? = nil, letters: Bool? = nil) throws -> String? {
        var arguments: [Any] = [stateJson, eventJson, recordJson, deviceId]
        if let fits { arguments.append(fits) }
        if let letters {
            while arguments.count < 5 { arguments.append(undefinedArgument) }
            arguments.append(letters)
        }
        return try optionalCall("uploadStepJson", arguments)
    }

    /// `uploadStepJson`'s answer read as UploadEffects: a field this build does not know is ignored, an optional one left out is nil.
    static func readUploadStepJson(_ text: String) throws -> UploadEffects {
        try JSONDecoder().decode(UploadEffects.self, from: Data(text.utf8))
    }

    /// `uploadViewJson`: answers at once; nil from an engine without it.
    func doorUploadViewJson(stateJson: String, recordJson: String, nowIso: String, cloudConnected: Bool, deviceId: String, fits: Bool? = nil, letters: Bool? = nil) throws -> String? {
        var arguments: [Any] = [stateJson, recordJson, nowIso, cloudConnected, deviceId]
        if let fits { arguments.append(fits) }
        if let letters {
            while arguments.count < 6 { arguments.append(undefinedArgument) }
            arguments.append(letters)
        }
        return try optionalCall("uploadViewJson", arguments)
    }

    /// `uploadViewJson`'s answer read as UploadView: a field this build does not know is ignored, an optional one left out is nil.
    static func readUploadViewJson(_ text: String) throws -> UploadView {
        try JSONDecoder().decode(UploadView.self, from: Data(text.utf8))
    }

    /// `uploadSavePlanJson`: answers at once; nil from an engine without it.
    func doorUploadSavePlanJson(stateJson: String, recordJson: String, nowIso: String, cloudConnected: Bool, deviceId: String, fits: Bool? = nil, letters: Bool? = nil) throws -> String? {
        var arguments: [Any] = [stateJson, recordJson, nowIso, cloudConnected, deviceId]
        if let fits { arguments.append(fits) }
        if let letters {
            while arguments.count < 6 { arguments.append(undefinedArgument) }
            arguments.append(letters)
        }
        return try optionalCall("uploadSavePlanJson", arguments)
    }

    /// `uploadSavePlanJson`'s answer read as UploadSavePlan: a field this build does not know is ignored, an optional one left out is nil.
    static func readUploadSavePlanJson(_ text: String) throws -> UploadSavePlan {
        try JSONDecoder().decode(UploadSavePlan.self, from: Data(text.utf8))
    }

    /// `uploadSaveJson`: answers a Promise; nil from an engine without it.
    func doorUploadSaveJson(stateJson: String, recordJson: String, erase: String, nowIso: String, deviceId: String, originalsJson: String, readOriginal: AnyObject, fits: Bool? = nil, letters: Bool? = nil) async throws -> String? {
        var arguments: [Any] = [stateJson, recordJson, erase, nowIso, deviceId, originalsJson, readOriginal]
        if let fits { arguments.append(fits) }
        if let letters {
            while arguments.count < 8 { arguments.append(undefinedArgument) }
            arguments.append(letters)
        }
        return try await optionalCall("uploadSaveJson", arguments, read: HealthEngine.text)
    }

    /// `uploadSaveJson`, its settled value read by `read` on the engine's queue.
    func doorUploadSaveJson<T: Sendable>(stateJson: String, recordJson: String, erase: String, nowIso: String, deviceId: String, originalsJson: String, readOriginal: AnyObject, fits: Bool? = nil, letters: Bool? = nil, read: @escaping (JSValue) throws -> T) async throws -> T? {
        var arguments: [Any] = [stateJson, recordJson, erase, nowIso, deviceId, originalsJson, readOriginal]
        if let fits { arguments.append(fits) }
        if let letters {
            while arguments.count < 8 { arguments.append(undefinedArgument) }
            arguments.append(letters)
        }
        return try await optionalCall("uploadSaveJson", arguments, read: read)
    }

    /// `uploadSaveJson`'s answer read as UploadSaveResult: a field this build does not know is ignored, an optional one left out is nil.
    static func readUploadSaveJson(_ text: String) throws -> UploadSaveResult {
        try JSONDecoder().decode(UploadSaveResult.self, from: Data(text.utf8))
    }
}
