import SwiftUI

@MainActor
@Observable
final class ChatEdits {
    /// Undo cannot restore an unreadable entry, so `undo` is nil when one was replaced.
    struct Saved: Equatable {
        let lines: [ChatEditsPreview.Line]
        let undo: OpaqueJSON?
        let mark: RecordStore.Mark
    }

    struct Review: Equatable {
        let id = UUID()
        let lines: [ChatEditsPreview.Line]
        var refusal: String?
        let edits: OpaqueJSON
        let today: String
        /// The preview's `seen`, passed back on Save.
        let seen: OpaqueJSON?
        let mark: RecordStore.Mark
    }

    private(set) var saved: Saved?
    private(set) var review: Review?
    private(set) var problem: String?
    /// The record the problem line was shown on.
    @ObservationIgnored private var problemMark: RecordStore.Mark?
    private(set) var busy = false
    /// No review, Undo or problem line that a new screen would lose.
    var nothingShown: Bool { saved == nil && review == nil && problem == nil && !busy }
    /// Clarity events use fixed words only.
    @ObservationIgnored var send: @MainActor (Analytics.Event) -> Void = { _ in }

    private let store: RecordStore
    /// A drop invalidates pending reviews and problem lines.
    @ObservationIgnored private var generation = 0

    init(store: RecordStore) {
        self.store = store
    }

    /// `asked` marks the record when the question was asked.
    func take(_ edits: OpaqueJSON, asked: RecordStore.Mark, today: String = DayText.iso(.now)) async {
        let generation = generation
        let taken: RecordStore.ChatEditsTaken
        switch await store.takeChatEdits(edits, today: today, asked: asked) {
        case .taken(let answer): taken = answer
        // The reply may say it saved. The screen must say it did not.
        case .moved: return show(Self.moved, for: generation)
        case .unreadable:
            if generation == self.generation { review = nil }
            return show("These changes could not be shown, so nothing was saved.", for: generation)
        }
        // An erase also removed whatever this turn wrote.
        guard taken.mark.holds(at: store.mark) else { return show(Self.moved, for: generation) }
        var shown = false
        var medicationRefused = taken.preview.medications?.refusal != nil
        // A saved medication change keeps its banner even if the conversation moved on.
        // Keep its Undo with it when available.
        if let medications = taken.preview.medications, let result = taken.medications {
            switch result {
            case .saved:
                saved = Saved(lines: medications.lines, undo: medications.undo, mark: taken.mark)
                problem = nil
                if taken.changed { send(.chatEditSaved) }
            case .refused(let message, _):
                refuse(message, for: generation)
                medicationRefused = true
            }
            shown = true
        } else if let refusal = taken.preview.medications?.refusal {
            refuse(refusal, for: generation)
        }
        if let preview = taken.preview.review, generation == self.generation {
            review = Review(lines: preview.lines, refusal: preview.refusal, edits: edits, today: today, seen: preview.seen, mark: taken.mark)
            if !medicationRefused { problem = nil }
            shown = true
        }
        if shown { send(.chatEditProposed) }
    }

    /// The engine must recheck the current record and write all edits or none.
    func save() async {
        guard let asked = review, asked.refusal == nil, !busy else { return }
        busy = true
        defer { busy = false }
        let (result, changed) = await store.applyChatEdit(.chatEdits(part: .review, edits: asked.edits, today: asked.today, seen: asked.seen), on: asked.mark)
        // A newer reply's banner must stay.
        guard review?.id == asked.id else { return }
        switch result {
        case .saved:
            review = nil
            if changed { send(.chatEditSaved) }
        case .refused(let message, _):
            review?.refusal = message
        }
    }

    static let moved = "Not saved: your record changed since you asked."
    static let noUndo = "Undo isn't available: an earlier entry couldn't be read."

    private func show(_ words: String, for generation: Int) {
        guard generation == self.generation else { return }
        problem = words
        problemMark = store.mark
    }

    /// The refused medication change takes the place of the earlier one, its Undo included.
    private func refuse(_ words: String, for generation: Int) {
        if generation == self.generation { saved = nil }
        show(words, for: generation)
    }

    /// An erase here or by sync clears earlier banners and problem lines.
    /// Connecting or disconnecting a cloud is not an erase.
    func follow(_ now: RecordStore.Mark) {
        if let saved, !saved.mark.holds(at: now) { self.saved = nil }
        if let review, !review.mark.holds(at: now) { self.review = nil }
        if let problemMark, !problemMark.holds(at: now) { problem = nil }
    }

    func notNow() {
        review = nil
    }

    func undo() async {
        guard let change = saved, let undo = change.undo, !busy else { return }
        busy = true
        defer { busy = false }
        let (result, _) = await store.applyChatEdit(.engineEdit(undo), on: change.mark)
        guard saved == change else { return }
        saved = nil
        if case .refused(let message, _) = result { show(message, for: generation) }
    }

    func close() {
        saved = nil
        problem = nil
    }

    func drop() {
        generation += 1
        saved = nil
        review = nil
        problem = nil
    }
}

/// Mask these lines with the rest of the window. They can hold health values.
struct ChatEditBanners: View {
    @Environment(\.phoneWords) private var phoneWords
    let edits: ChatEdits

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if edits.saved != nil || edits.problem != nil { medications }
            if let review = edits.review { reviewBanner(review) }
        }
    }

    private var medications: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let saved = edits.saved {
                Label("Medication updated from chat", systemImage: "checkmark.circle.fill")
                    .font(.subheadline.weight(.semibold))
                lines(saved.lines)
                if saved.undo == nil {
                    Text(ChatEdits.noUndo).font(.footnote).foregroundStyle(.secondary)
                }
            }
            if let problem = edits.problem {
                Text(problem).font(.footnote).foregroundStyle(.red)
            }
            HStack {
                if edits.saved?.undo != nil {
                    Button("Undo", systemImage: "arrow.uturn.backward") { Task { await edits.undo() } }
                        .buttonStyle(.bordered)
                        .disabled(edits.busy)
                        .accessibilityHint("Puts your medications back as they were")
                }
                Spacer()
                Button(phoneWords.common.close, systemImage: "xmark") { edits.close() }
                    .labelStyle(.iconOnly)
                    .buttonStyle(.borderless)
                    .disabled(edits.busy)
            }
        }
        .bannerCard()
        .accessibilityElement(children: .contain)
    }

    private func reviewBanner(_ review: ChatEdits.Review) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("Save to your record?", systemImage: "square.and.arrow.down")
                .font(.subheadline.weight(.semibold))
            lines(review.lines)
            if let refusal = review.refusal {
                Text(refusal).font(.footnote).foregroundStyle(.red)
            }
            if review.refusal == nil {
                Button(phoneWords.common.save) { Task { await edits.save() } }
                    .buttonStyle(.accent)
                    .disabled(edits.busy)
                Button("Not now") { edits.notNow() }
                    .frame(maxWidth: .infinity)
                    .disabled(edits.busy)
            } else {
                Button(phoneWords.common.close) { edits.notNow() }
                    .frame(maxWidth: .infinity)
            }
        }
        .bannerCard()
        .accessibilityElement(children: .contain)
    }

    private func lines(_ lines: [ChatEditsPreview.Line]) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                VStack(alignment: .leading, spacing: 1) {
                    Text(line.text)
                    if let replaces = line.replaces {
                        Text("Replaces \(replaces)").font(.caption).foregroundStyle(.secondary)
                    }
                }
                .accessibilityElement(children: .combine)
            }
        }
        .font(.subheadline)
    }
}

private extension View {
    func bannerCard() -> some View {
        padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 12))
    }
}
