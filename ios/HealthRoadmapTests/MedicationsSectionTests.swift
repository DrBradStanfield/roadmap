import XCTest
@testable import HealthRoadmap

/// US-77 AC19 (with US-25 AC21e): a refused medicine save shows the engine's words for every status and class,
/// under the last section the sheet draws. Before, they showed only under the Dose section, which exists only
/// for "Taking" a class with doses, so a refused "Not taking" re-enabled Save and said nothing.
final class MedicationsSectionTests: XCTestCase {
    private typealias Place = MedicineSheet.WordsPlace

    private static func choice(_ value: String, doses: [Double]) -> MyData.MedicineChoice {
        MyData.MedicineChoice(value: value, label: value, doses: doses)
    }

    private static func row(_ choices: [MyData.MedicineChoice], typedDose: Bool = false) -> MyData.MedicineRow {
        MyData.MedicineRow(key: "k", topic: "cholesterol", label: "Class", status: nil, summary: nil, drug: nil, dose: nil,
                           choices: choices, typedDose: typedDose)
    }

    private let oneWithDoses = row([choice("a", doses: [5, 10])])
    private let oneNoDoses = row([choice("a", doses: [])])
    private let oneTyped = row([choice("a", doses: [])], typedDose: true)
    private let twoNoDoses = row([choice("a", doses: []), choice("b", doses: [])])
    private let twoWithDoses = row([choice("a", doses: [5]), choice("b", doses: [10])])

    /// US-77 AC19: the table of status, class shape and picked medicine against the sections drawn and where the words go.
    func testARefusedSaveShowsItsWordsForEveryStatusAndClass_US77_AC19() {
        let cases: [(String, MyData.MedicineStatus, MyData.MedicineRow, MyData.MedicineChoice?, MedicineSheet.Layout)] = [
            ("not taking", .notTaking, oneWithDoses, oneWithDoses.choices.first, .init(medicine: false, dose: false, words: .status)),
            ("not tolerated", .notTolerated, twoWithDoses, twoWithDoses.choices.first, .init(medicine: false, dose: false, words: .status)),
            ("taking, doses", .taking, oneWithDoses, oneWithDoses.choices.first, .init(medicine: false, dose: true, words: .dose)),
            ("taking, typed dose only", .taking, oneTyped, oneTyped.choices.first, .init(medicine: false, dose: true, words: .dose)),
            ("taking, one medicine, no doses", .taking, oneNoDoses, oneNoDoses.choices.first, .init(medicine: false, dose: false, words: .status)),
            ("taking, two medicines, none picked", .taking, twoWithDoses, nil, .init(medicine: true, dose: false, words: .medicine)),
            ("taking, two medicines, no doses", .taking, twoNoDoses, twoNoDoses.choices.first, .init(medicine: true, dose: false, words: .medicine)),
            ("taking, two medicines, doses", .taking, twoWithDoses, twoWithDoses.choices.last, .init(medicine: true, dose: true, words: .dose)),
        ]
        for (name, status, row, choice, expected) in cases {
            XCTAssertEqual(MedicineSheet.layout(status: status, row: row, choice: choice, dose: nil), expected, name)
        }
    }

    /// US-77 AC19: the words always go under a section the sheet draws, never under one it left out.
    func testTheWordsGoUnderADrawnSection_US77_AC19() {
        for status in MyData.MedicineStatus.allCases {
            for row in [oneWithDoses, oneNoDoses, oneTyped, twoNoDoses, twoWithDoses] {
                for choice in [nil] + row.choices {
                    let layout = MedicineSheet.layout(status: status, row: row, choice: choice, dose: nil)
                    switch layout.words {
                    case .status: XCTAssertFalse(layout.medicine || layout.dose, "\(status) \(row.choices.count)")
                    case .medicine: XCTAssertTrue(layout.medicine && !layout.dose, "\(status) \(row.choices.count)")
                    case .dose: XCTAssertTrue(layout.dose, "\(status) \(row.choices.count)")
                    case nil: XCTFail("no place for the words: \(status), \(row.choices.count) medicines, picked \(choice?.value ?? "none")")
                    }
                }
            }
        }
    }
}
