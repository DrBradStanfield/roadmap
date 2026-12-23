import Foundation
@testable import HealthRoadmap

extension LabFileReader {
    /// For a ZIP member, use the byte count once inflated.
    static func swiftVerdict(_ name: String, _ bytes: Int) -> Verdict {
        guard fits(name: name, bytes: bytes) else { return .tooLarge }
        return ["pdf", "jpg", "jpeg", "png", "heic", "zip"].contains(pathExtension(name)) ? .keep : .unsupported
    }

    static func swiftMemberVerdict(_ path: String) -> Verdict {
        if path.utf8.firstRange(of: Array("__MACOSX".utf8)) != nil || lastComponent(path).first == "." { return .hidden }
        return ["pdf", "jpg", "jpeg", "png"].contains(pathExtension(path)) ? .keep : .unsupported
    }

    static func fits(name: String, bytes: Int) -> Bool {
        bytes <= (pathExtension(name) == "zip" ? 20 * 1024 * 1024 : maxFileBytes)
    }

    static let swiftRules: AskRules = { _, _ in .swift }

    static func documents(from data: Data, name: String, rules: Rules = .swift) async throws -> [Document] {
        guard pathExtension(name) == "zip" else { return [try document(from: data, name: name, rules: rules)] }
        let held = Held()
        held.hold(data, as: name, name: name)
        let members = try held.list(name, rules: rules).filter { rules.member($0.entry.name) == .keep }
        guard !members.isEmpty else { throw Failure.empty }
        return try members.map { try held.convert($0.id, rules: rules) }
    }
}

extension LabFileReader.Rules {
    static let swift = LabFileReader.Rules(file: LabFileReader.swiftVerdict, member: LabFileReader.swiftMemberVerdict,
                                           maxMemberBytes: LabFileReader.maxFileBytes, maxMembers: LabFileReader.maxFolderFiles,
                                           maxTotalBytes: LabFileReader.maxFolderBytes)
}
