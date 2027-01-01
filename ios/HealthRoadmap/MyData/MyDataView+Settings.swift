import SwiftUI

extension MyDataView {

    /// Nil means the record cannot be drawn.
    /// Keep one List so the erase page stays up when the erased record draws.
    func settingsList(_ data: MyData?) -> some View {
        List {
            if let data {
                aboutYou(data)
                RemindersSection()
                AppleHealthSection()
                if let inbox { InboxSection(inbox: inbox) }
                // Entries the engine could not read are kept unchanged.
                if let note = data.unreadableNote {
                    Section {
                    } footer: {
                        Text(note)
                    }
                }
            } else {
                undrawnSection
            }
            RecordSection(store: store, sync: sync)
            Section {
            } footer: {
                Label(SyncStatusText.myDataFooter(provider: sync.provider, earlier: sync.syncedBefore), systemImage: "lock.shield")
                    .frame(maxWidth: .infinity)
            }
        }
        .listStyle(.insetGrouped)
    }

    private func aboutYou(_ data: MyData) -> some View {
        Section {
            Picker("Sex", selection: binding(data.profile.sex ?? "") { .profile(sex: $0) }) {
                Text(MyData.sexLabel("female")).tag("female")
                Text(MyData.sexLabel("male")).tag("male")
            }
            .pickerStyle(.segmented)
            .disabled(picking)

            Picker("Birth year", selection: binding(data.profile.birthYear ?? 0) { .birthYear($0, storedMonth: data.profile.birthMonth, now: .now) }) {
                if data.profile.birthYear == nil { Text("Not set").tag(0) }
                ForEach(DayText.birthYears(now: .now), id: \.self) { Text(String($0)).tag($0) }
            }
            .disabled(picking)

            Picker("Birth month", selection: binding(data.profile.birthMonth ?? 0) { .profile(birthMonth: $0) }) {
                if data.profile.birthMonth == nil { Text("Not set").tag(0) }
                ForEach(DayText.birthMonths(year: data.profile.birthYear ?? 0, now: .now, keeping: data.profile.birthMonth), id: \.self) { Text(DayText.monthName($0)).tag($0) }
            }
            .disabled(picking)

            Button { send(.show(.entry(.height(store.screen)))) } label: {
                ValueRow(label: "Height", value: data.profile.height, unit: data.profile.heightUnit, day: nil, feetInches: data.profile.feetInches, heightText: data.profile.heightText)
            }
            .tint(.primary)
            .disabled(store.unitSwitches > 0)

            // “Not answered” clears the answer the reduce-alcohol card asks for on dismissal.
            if let answers = data.alcoholAnswers?.value {
                Picker("Alcohol", selection: binding(data.profile.alcohol?.value) { .alcohol($0) }) {
                    Text(answers.unanswered).tag(MyData.Alcohol?.none)
                    ForEach(answers.options, id: \.value) { option in
                        if let answer = MyData.Alcohol(rawValue: option.value) { Text(option.label).tag(Optional(answer)) }
                    }
                }
                .disabled(picking)
            }

            LabeledContent(phoneWords.common.units) { units(data) }
        } header: {
            SectionTitle.aboutYou()
        }
    }

    private func units(_ data: MyData) -> some View {
        Picker(phoneWords.common.units, selection: binding(data.unitSystem) { .units($0) }) {
            Text("Metric").tag("si")
            Text("US").tag("conventional")
        }
        .pickerStyle(.segmented)
        .disabled(picking)
        .fixedSize()
    }
}
