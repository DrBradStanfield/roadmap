import SwiftUI

/// Attach the sheet to My health, outside the recycled rows and the card's styling.
struct MedicationPresentation: ViewModifier {
    let page: MedicationPage
    @Environment(AppleHealthSync.self) private var health: AppleHealthSync?
    @Environment(\.sheetClosed) private var sheetClosed

    private var showing: Binding<Bool> {
        let visible = page.review.draft != nil
        return Binding(get: { visible }, set: { if !$0 { page.send(.back) } })
    }

    func body(content: Content) -> some View {
        content
            .onChange(of: health?.clinicalTarget) { page.send(.erase) }
            .task(id: health.map { MedicationPage.Screen($0) }) {
                if let health { await page.refresh(health) }
            }
            // A partial read can change stop eligibility without adding a provider row.
            .onChange(of: health?.status) {
                guard let health, case .upToDate = health.status, case .listed = page.list else { return }
                Task { await page.refresh(health) }
            }
            .sheet(isPresented: showing, onDismiss: {
                sheetClosed(asksOffer: page.asksOffer(on: health?.clinicalTarget))
                // Back restores the opening snapshot. Pick up edits made while it was open.
                if let health { Task { await page.refresh(health) } }
            }) {
                if let health { MedicationReviewSheet(page: page, health: health) }
            }
    }
}

struct ProviderMedicineSection: View {
    let page: MedicationPage

    var body: some View {
        if case .listed(let current, let past) = page.list {
            Section {
                VStack(alignment: .leading, spacing: 0) {
                    CardHeading(category: "medication", title: "From Health Records") { EmptyView() }
                    if let title = page.review.rowTitle {
                        Button { page.send(.open) } label: {
                            HStack(spacing: 12) {
                                Text(title)
                                    .foregroundStyle(Color.accentColor)
                                    .fixedSize(horizontal: false, vertical: true)
                                Spacer(minLength: 8)
                                Image(systemName: "chevron.right")
                                    .font(.footnote.weight(.semibold))
                                    .foregroundStyle(.tertiary)
                                    .accessibilityHidden(true)
                            }
                            .padding(.horizontal, 16)
                            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                            .contentShape(.interaction, Rectangle())
                        }
                        .buttonStyle(.borderless)
                        // The button is already one element named by its text; wrapping it made two.
                        .accessibilityIdentifier("providerMedicines.reviewRow")
                    }
                    section("Current", current)
                    section("Past", past)
                }
                .padding(.bottom, 4)
                .cardGround()
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("providerMedicines.card")
                .analyticsMasked()
                .listRowInsets(EdgeInsets(top: 6, leading: 0, bottom: 6, trailing: 0))
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
            }
            .listSectionSpacing(.compact)
        }
    }

    @ViewBuilder private func section(_ title: String, _ groups: [ProviderMedicines.Group]) -> some View {
        if !groups.isEmpty {
            Text(title).font(.headline)
                .accessibilityAddTraits(.isHeader)
                .padding(.horizontal, 16)
                .padding(.top, 12)
            CardRows(groups) { group in
                VStack(alignment: .leading, spacing: 12) {
                    ForEach(group.lines) { line in ProviderMedicineLine(line: line) }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 14)
            }
        }
    }
}

struct ProviderMedicineLine: View {
    let line: ProviderMedicine

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(line.displayName).font(.body.weight(.medium))
            Text(line.directions)
            Text("\(line.kind) · \(line.providerStatus)").foregroundStyle(.secondary)
            Text(line.date).foregroundStyle(.secondary)
            if let note = line.note { Text(note).fontWeight(.medium) }
        }
        .font(.subheadline)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(spokenLine)
    }

    private var spokenLine: String {
        let words: [String?] = [line.displayName, line.directions, line.kind, line.providerStatus, line.date, line.note]
        return words.compactMap { $0 }.joined(separator: ", ")
    }
}

struct MedicationReviewSheet: View {
    let page: MedicationPage
    let health: AppleHealthSync

    private var action: String {
        switch page.review {
        case .saving: "Saving"
        case .failed(_, .stale), .reloading: "Reload"
        case .failed(_, .save): "Try again"
        default: "Save"
        }
    }

    // Keep errors in reach even when the person is several offers down the form.
    // Stale replaces the form itself because those choices can no longer be saved.
    private var correction: String? {
        switch page.review {
        case .failed(_, .stale), .reloading: nil
        default: page.review.message
        }
    }

    @discardableResult
    func submit() -> Task<Void, Never>? {
        switch page.review {
        case .failed(_, .stale), .reloading: page.reload(health)
        default: page.save(health)
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                if correction == nil, let message = page.review.message {
                    Text(message).fixedSize(horizontal: false, vertical: true)
                } else if let draft = page.review.draft {
                    ForEach(draft.snapshot.offers.indices, id: \.self) { index in
                        MedicineProposal(offer: draft.snapshot.offers[index], choice: draft.choices[index]) {
                            page.send(.edit(index, $0))
                        }
                        .disabled(page.review.busy)
                    }
                }
            }
            .firmTopEdge()
            .safeAreaInset(edge: .bottom) {
                if let message = correction {
                    Text(message)
                        .foregroundStyle(.red)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding()
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(.regularMaterial)
                }
            }
            .navigationTitle("Review medicines")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Back") { page.send(.back) }.disabled(page.review.busy)
                }
                ToolbarItem(placement: .confirmationAction) {
                    let button = Button(action) { submit() }.accessibilityIdentifier("medicineReview.save")
                    switch page.review {
                    case .saving: ProgressView().accessibilityLabel(action)
                    case .reloading: button.disabled(true)
                    default: button
                    }
                }
            }
        }
        .analyticsMasked()
        .interactiveDismissDisabled(page.review.busy)
        .pinsRecord()
        .onChange(of: page.messageClaim) {
            if let message = page.review.message { AccessibilityNotification.Announcement(message).post() }
        }
    }
}

struct MedicineProposal: View {
    typealias Choice = MedicationReview.Choice
    let offer: MedicationReview.Offer
    let choice: Choice
    let edit: (Choice) -> Void

    var body: some View {
        Section {
            ForEach(offer.records) { line in
                VStack(alignment: .leading, spacing: 4) {
                    Text(line.displayName).fontWeight(.medium)
                    Text(line.directions).font(.subheadline)
                }
                .fixedSize(horizontal: false, vertical: true)
            }
            if let summary = offer.row.summary {
                VStack(alignment: .leading, spacing: 4) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Your answer for \(offer.row.label)")
                        Text(summary).fontWeight(.medium)
                    }
                    .accessibilityElement(children: .combine)
                    if takingSelected { Text("Saving will replace this answer.").foregroundStyle(.secondary) }
                }
                .fixedSize(horizontal: false, vertical: true)
            }
            switch offer.kind {
            case .stop:
                Text("Do you still take this medicine?").fixedSize(horizontal: false, vertical: true)
                option("Yes, still taking", .keep)
                option("No, I stopped", .stop)
            case .taking:
                button("I take this", selected: takingSelected) {
                    if takingSelected { edit(.untouched) }
                    else if offer.drugs.count == 1, let drug = offer.drugs.first { edit(initial(drug)) }
                    else { edit(.chooseForm) }
                }
                if takingSelected {
                    if offer.drugs.count > 1 {
                        group("Which form do you take?") {
                            ForEach(offer.drugs) { drug in
                                let selected = selectedDrug?.value == drug.value
                                button(drug.value == "semaglutide_oral" ? "Tablet" : "Injection", selected: selected) {
                                    edit(selected ? .chooseForm : initial(drug))
                                }
                            }
                        }
                    }
                    if let drug = selectedDrug, MedicineSheet.needsDose(row: offer.row, choice: drug) {
                        doses(for: drug)
                    }
                }
                option("I don't take this", .dismiss)
            }
        } header: {
            Text(offer.row.label).textCase(nil)
        }
    }

    private var takingSelected: Bool {
        switch choice {
        case .taking, .chooseForm: true
        default: false
        }
    }

    private var selectedDrug: MyData.MedicineChoice? {
        guard case .taking(let value, _) = choice else { return nil }
        return offer.drugs.first { $0.value == value }
    }

    private func initial(_ drug: MyData.MedicineChoice) -> Choice {
        .taking(drug.value, MedicineSheet.needsDose(row: offer.row, choice: drug) ? .unconfirmed : .unknown)
    }

    private func group<Content: View>(_ title: String, caption: String? = nil, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.headline)
                if let caption { Text(caption).font(.caption).foregroundStyle(.secondary) }
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            content()
        }
        .padding(12)
        .background(Color(.tertiarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
        .padding(.leading, 20)
        .accessibilityElement(children: .contain)
    }

    private func doses(for drug: MyData.MedicineChoice) -> some View {
        group("Your dose", caption: offer.label) {
            ForEach(offer.information.indices, id: \.self) { index in
                Text(offer.information[index]).font(.caption).foregroundStyle(.secondary)
            }
            ForEach(drug.doses, id: \.self) { mg in
                option("\(SupplementSheet.doseText(mg)) mg", .taking(drug.value, .listed(mg)), clear: initial(drug))
            }
            option("Not sure", .taking(drug.value, .unknown), clear: initial(drug))
        }
    }

    private func option(_ title: String, _ value: Choice, clear: Choice = .untouched) -> some View {
        button(title, selected: choice == value) { edit(choice == value ? clear : value) }
    }

    // A person moving straight between buttons may have skipped the provider line.
    private func spokenChoice(_ title: String) -> String {
        let words: [String?] = [offer.row.label, offer.records.first?.displayName, title]
        return words.compactMap { $0 }.joined(separator: ", ")
    }

    private func button(_ title: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(selected ? Color.accentColor : .secondary)
                    .accessibilityHidden(true)
                Text(title).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(spokenChoice(title))
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
