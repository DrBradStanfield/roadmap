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
                sheetClosed(asksOffer: true)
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
                                Text(title).fixedSize(horizontal: false, vertical: true)
                                Spacer(minLength: 8)
                                Image(systemName: "chevron.right")
                                    .font(.footnote.weight(.semibold))
                                    .foregroundStyle(.tertiary)
                                    .accessibilityHidden(true)
                            }
                            .frame(minHeight: 44)
                            .padding(.horizontal, 16)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(title)
                    }
                    section("Current", current)
                    section("Past", past)
                }
                .padding(.bottom, 4)
                .cardGround()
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

    private var source: String {
        switch line.row.resourceType {
        case "MedicationOrder", "MedicationRequest": "Order"
        case "MedicationStatement": "Statement"
        case "MedicationDispense": "Supply"
        default: line.row.resourceType
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(line.displayName).font(.body.weight(.medium))
            Text(line.directions)
            Text("\(source) · \(line.providerStatus)").foregroundStyle(.secondary)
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
        let words: [String?] = [line.displayName, line.directions, source, line.providerStatus, line.date, line.note]
        return words.compactMap { $0 }.joined(separator: ", ")
    }
}

private struct MedicationReviewSheet: View {
    let page: MedicationPage
    let health: AppleHealthSync

    private var action: String {
        switch page.review {
        case .saving: "Saving"
        case .failed(_, .stale): "Reload"
        case .failed(_, .save): "Try again"
        default: "Save"
        }
    }

    // Keep errors in reach even when the person is several offers down the form.
    // Stale replaces the form itself because those choices can no longer be saved.
    private var correction: String? {
        if case .failed(_, .stale) = page.review { return nil }
        return page.review.message
    }

    private func submit() {
        if case .failed(_, .stale) = page.review {
            Task { await page.refresh(health) }
        } else {
            Task { await page.save(health) }
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                if case .failed(_, .stale) = page.review, let message = page.review.message {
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
            .analyticsMasked()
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
                    if page.review.busy {
                        ProgressView().accessibilityLabel(action)
                    } else {
                        Button(action, action: submit)
                    }
                }
            }
        }
        .interactiveDismissDisabled(page.review.busy)
        .pinsRecord()
        .onChange(of: page.review.message) {
            if let message = page.review.message { AccessibilityNotification.Announcement(message).post() }
        }
    }
}

private struct MedicineProposal: View {
    typealias Choice = MedicationReview.Choice
    let offer: MedicationReview.Offer
    let choice: Choice
    let edit: (Choice) -> Void

    var body: some View {
        Section {
            ForEach(offer.records) { line in ProviderMedicineLine(line: line) }
            if let summary = offer.row.summary {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Your answer for \(offer.row.label)")
                    Text(summary).fontWeight(.medium)
                    if replacing { Text("Saving will replace this answer.").foregroundStyle(.secondary) }
                }
                .fixedSize(horizontal: false, vertical: true)
            }
            switch offer.kind {
            case .stop:
                Text("Did you stop taking this medicine?").fixedSize(horizontal: false, vertical: true)
                option("Yes, I stopped", .stop)
                option("No, still taking", .keep)
            case .taking:
                taking
            }
            option("Not mine", .remove)
            option("Dismiss", .dismiss)
        } header: {
            Text(offer.row.label).textCase(nil)
        }
    }

    private var replacing: Bool {
        switch choice {
        case .taking, .stop: true
        default: false
        }
    }

    @ViewBuilder private var taking: some View {
        ForEach(offer.information.indices, id: \.self) { index in
            Text(offer.information[index]).fixedSize(horizontal: false, vertical: true)
        }
        if let label = offer.label, let dose = offer.dose {
            VStack(alignment: .leading, spacing: 4) {
                Text(label)
                Text("\(SupplementSheet.doseText(dose)) mg").fontWeight(.medium)
            }
        }
        if offer.drugs.count > 1 {
            Text("Which form do you take?")
        }
        ForEach(offer.drugs) { drug in
            let needsDose = MedicineSheet.needsDose(row: offer.row, choice: drug)
            let initial = Choice.taking(drug.value, needsDose ? .unconfirmed : .unknown)
            let title = "I take \(drug.label)"
            if case .taking(let value, _) = choice, value == drug.value {
                button(title, selected: true) { edit(.untouched) }
                if needsDose { doses(for: drug, clear: initial) }
            } else {
                button(title, selected: false) { edit(initial) }
            }
        }
    }

    // Each dose has a full row so the longest answer can wrap at accessibility sizes.
    @ViewBuilder private func doses(for drug: MyData.MedicineChoice, clear: Choice) -> some View {
        ForEach(drug.doses, id: \.self) { mg in
            option("\(SupplementSheet.doseText(mg)) mg", .taking(drug.value, .listed(mg)), clear: clear)
        }
        option("I do not know my dose", .taking(drug.value, .unknown), clear: clear)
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
