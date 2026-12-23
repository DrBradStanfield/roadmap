import Foundation

extension RecordStore {
    func units(for metric: String) -> String {
        unitChoices.system(for: metric, record: heldData?.unitSystem ?? "si")
    }

    /// `unit` is an Lp(a) unit, "si" or "conventional".
    /// An older engine may return nil.
    func inputRange(for metric: String, in unit: String? = nil) -> MyData.InputRange? {
        heldData?.inputRange(metric, unit ?? units(for: metric))
    }

    /// Nothing is written to the record.
    @discardableResult
    func switchUnits(for row: MyData.Row, to system: String) -> Task<Void, Never> {
        unitSwitches += 1
        return chain {
            defer { self.unitSwitches -= 1 }
            guard row.switchable == true, let data = self.heldData else { return }
            let choices = self.unitChoices.setting(row.metric, to: system == data.unitSystem ? nil : system)
            // Draw first so labels and reading agree.
            guard let shown = try? await self.engine.screen(recordJSON: self.recordJSON, now: .now, deviceId: self.deviceId, units: choices.json) else { return }
            self.display(shown)
            self.publish(choices)
        }
    }

    static let lpaUnits = ["nmol/L", "mg/dL", "mg/L"]

    /// The Lp(a) unit is a record edit, so it syncs.
    /// Hold entry in the tap itself so a queued tap cannot open a sheet on the old unit.
    @discardableResult
    func setLpaUnit(_ unit: String) -> Task<ApplyResult, Never> {
        unitSwitches += 1
        return chain {
            defer { self.unitSwitches -= 1 }
            // Check against the record in turn, never a sheet's screen.
            let result = await self.applyInTurn(.lpaUnit(unit), as: self.screen)
            if result == .saved() { self.forgetCharts() }
            return result
        }
    }

    /// Returns the refusal message, or nil on success.
    func chooseLpaUnit(_ unit: String) -> Task<String?, Never> {
        let setting = setLpaUnit(unit)
        return Task {
            if case .refused(let message, _) = await setting.value { return message }
            return nil
        }
    }

    func lpaUnit(for row: MyData.Row) -> String? {
        Self.lpaUnit(for: row, recordUnit: heldData?.lpaUnit)
    }

    /// A lab test filed as "lpa" uses its own unit, never the record's Lp(a) unit.
    nonisolated static func lpaUnit(for row: MyData.Row, recordUnit: String?) -> String? {
        row.series == nil && row.metric == "lpa" ? recordUnit : nil
    }

    /// A lab test has no core input range, whatever its name.
    func inputRange(for row: MyData.Row, in unit: String? = nil) -> MyData.InputRange? {
        row.series == nil ? inputRange(for: row.metric, in: unit) : nil
    }

    func regionUnits() async -> String? {
        try? await engine.regionUnits()
    }

    /// Convert between "si" and "conventional".
    func convert(_ value: Double, metric: String, from: String, to: String) async -> UnitConversion? {
        try? await engine.convert(value, metric: metric, from: from, to: to)
    }
}
