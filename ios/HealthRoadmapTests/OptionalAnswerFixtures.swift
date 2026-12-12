import CryptoKit
import XCTest

/// US-25 AC60. Read each synthetic answer with the same reader the app uses.
extension XCTestCase {
    func optionalAnswers<T>(_ file: String, sha256: String, read: (String) throws -> T) throws -> [String: T] {
        let url = try XCTUnwrap(Bundle(for: type(of: self)).url(forResource: file, withExtension: "json"))
        let data = try Data(contentsOf: url)
        XCTAssertEqual(SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined(), sha256)
        let table = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let answers = try XCTUnwrap(table["answers"] as? [String: Any])
        return try answers.mapValues { value in
            let bytes = try JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
            return try read(String(decoding: bytes, as: UTF8.self))
        }
    }
}
