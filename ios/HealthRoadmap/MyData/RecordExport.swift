import CoreTransferable
import UniformTypeIdentifiers

/// The share sheet writes the file. The app saves no export copy.
struct RecordExport: Transferable {
    static let fileName = "health-roadmap.json"

    /// The record as shown, in the web's schema.
    /// Use the open cloud record, otherwise the phone's file.
    let json: String

    static var transferRepresentation: some TransferRepresentation {
        DataRepresentation(exportedContentType: .json) { Data($0.json.utf8) }
            .suggestedFileName(fileName)
    }
}
