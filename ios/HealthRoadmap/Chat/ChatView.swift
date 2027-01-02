import SwiftUI

/// Use the eraser's ChatHistoryStore for saved conversations.
struct ChatView: View {
    @Environment(\.phoneWords) private var phoneWords
    let engine: HealthEngine
    let store: RecordStore
    let history: ChatHistoryStore

    @State private var consented = AIConsent.chat.given
    @State private var conversationId = UUID().uuidString.lowercased()
    @State private var transcript = ChatTranscript()
    @State private var draft = ""
    /// The question was cut at ChatLimits.maxChars.
    @State private var draftCut = false
    @State private var chat = ChatTurn.idle(turn: 0)
    @State private var follow = ChatFollow.following
    /// Kept only so Stop can cancel it. Never read as the mode.
    @State private var request: Task<Void, Never>?
    @State private var showingHistory = false
    @FocusState private var asking: Bool
    @State private var edits: ChatEdits
    @Environment(\.analytics) private var analytics
    @Environment(OpenWork.self) private var openWork: OpenWork?

    init(engine: HealthEngine, store: RecordStore, history: ChatHistoryStore) {
        self.engine = engine
        self.store = store
        self.history = history
        _edits = State(initialValue: ChatEdits(store: store))
    }

    var body: some View {
        NavigationStack {
            Group {
                if consented {
                    conversation
                } else {
                    AIConsentView(consent: .chat) { consented = true }
                }
            }
            .navigationTitle(phoneWords.chat.chat)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { if consented { toolbar } }
            .sheet(isPresented: $showingHistory, closeAsksOffer: false) {
                ChatHistoryList(history: history, open: open, activeId: conversationId, startNew: startNew)
            }
        }
        .onChange(of: store.erasures) {
            history.leave()
            draft = ""
            draftCut = false
            show(ChatTranscript())
            conversationId = UUID().uuidString.lowercased()
            chat = ChatTurn.transition(chat, .erase)
        }
        // An erase here or by sync drops an unanswered banner and Undo.
        .onChange(of: store.mark) { edits.follow(store.mark) }
        .onAppear {
            edits.send = { [analytics] in analytics?.event($0) }
            openWork?.chatDone = { draft.isEmpty && !chat.busy && transcript.allInHistory && edits.nothingShown }
        }
    }


    private static let starterQuestions = [
        "What does ApoB measure?",
        "When was my last cholesterol test?",
        "What do guidelines say about blood pressure checks at home?",
        "What is a FIT test?",
    ]

    private var starters: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Self.starterQuestions, id: \.self) { question in
                Button {
                    ask(question)
                } label: {
                    Label(question, systemImage: "sparkle")
                        .font(.subheadline)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 10)
                        .frame(minHeight: 44)
                        .background(.tint.opacity(0.1), in: .capsule)
                }
                .buttonStyle(.plain)
                .foregroundStyle(.tint)
                .disabled(!canAsk)
            }
        }
        .padding(.top, 8)
    }

    private struct Latest: Equatable {
        let lines: [ChatLine]
        let review: ChatEdits.Review?
        let saved: ChatEdits.Saved?
    }

    private var conversation: some View {
        VStack(spacing: 0) {
            ChatScroll(follow: $follow, latest: Latest(lines: transcript.lines, review: edits.review, saved: edits.saved), empty: transcript.lines.isEmpty) {
                if case .failed(let id, _) = history.thread {
                    // A conversation that could not be read must never look empty.
                    Text("Couldn't open this conversation.").foregroundStyle(.red).font(.footnote)
                    HStack {
                        Button(phoneWords.common.retry, systemImage: "arrow.clockwise") { open(id) }
                        Button(phoneWords.chat.newChat, systemImage: "square.and.pencil") { startNew() }
                    }
                    .font(.footnote)
                    .buttonStyle(.bordered)
                } else if transcript.lines.isEmpty {
                    Text("Ask about your record, a test result, or a guideline. The answer uses your saved values.")
                        .foregroundStyle(.secondary)
                        .padding(.top, 24)
                    starters
                    // App Review 1.4.1 applies to the welcome screen's education line.
                    Text(EducationNote.text).font(.footnote).foregroundStyle(.secondary).padding(.top, 8)
                }
                ForEach(transcript.shown) { ChatBubble(line: $0) }
                ChatEditBanners(edits: edits)
                if let pending = transcript.pending { ChatPendingLine(words: pending.line(phoneWords)) }
                if let error = transcript.error {
                    Text(error).foregroundStyle(.red).font(.footnote)
                    #if DEBUG
                        .accessibilityIdentifier("chat.error")
                    #endif
                    if let question = transcript.retryQuestion {
                        Button(phoneWords.common.retry, systemImage: "arrow.clockwise") { ask(question) }
                            .font(.footnote)
                            .buttonStyle(.bordered)
                    }
                }
            }
            .scrollDismissesKeyboard(.interactively)
            // Alongside, never instead of, the starters' and bubbles' own taps.
            .simultaneousGesture(TapGesture().onEnded { asking = false })
            Divider()
            VStack(spacing: 6) {
            HStack(alignment: .bottom) {
                QuestionField(draft: Binding(get: { draft }, set: { (draft, draftCut) = ChatLimits.edit($0) }), asking: $asking)
                if chat.canStop {
                    Button(action: stop) {
                        Image(systemName: "stop.circle.fill").font(.title).frame(minWidth: 44, minHeight: 44)
                    }
                    .accessibilityLabel(phoneWords.chat.stop)
                } else {
                    Button {
                        let question = draft
                        draft = ""
                        draftCut = false
                        ask(question)
                    } label: {
                        Image(systemName: "arrow.up.circle.fill").font(.title).frame(minWidth: 44, minHeight: 44)
                    }
                    .disabled(!canAsk || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    .accessibilityLabel(phoneWords.chat.send)
                }
            }
            if draftCut {
                Text(ChatLimits.cutNotice).font(.caption).foregroundStyle(.red)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            // Answers carry no footer, so keep the doctor's note under the box.
            Text(EducationNote.chatDoctor)
                .font(.caption)
                .dynamicTypeSize(...DynamicTypeSize.accessibility1)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding()
        }
    }

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            Button(phoneWords.chat.history) { Task { await history.refresh() }; showingHistory = true }
                .disabled(chat.busy) // a turn in flight keeps its own conversation
        }
        ToolbarItem(placement: .topBarTrailing) {
            Menu {
                Button(phoneWords.chat.newChat, systemImage: "square.and.pencil") { startNew() }
                Button("Stop sharing", systemImage: "hand.raised", role: .destructive) {
                    AIConsent.chat.withdraw()
                    consented = false
                }
            } label: {
                Image(systemName: "ellipsis.circle")
            }
            .disabled(chat.busy)
        }
    }


    private func show(_ conversation: ChatTranscript) {
        transcript = conversation
        follow = ChatFollow.transition(follow, .toLatest)
    }

    private func startNew() {
        history.leave()
        conversationId = UUID().uuidString.lowercased()
        show(ChatTranscript())
        // A banner belongs to the conversation that made it.
        edits.drop()
    }

    private func open(_ id: String) {
        showingHistory = false
        let erasures = store.erasures
        let loading = history.open(id)
        let attempt = history.thread.attempt
        Task {
            let messages = await loading.value
            // The erase's `leave` runs at the next view update. Drop a read that lands before it.
            guard store.erasures == erasures else { return }
            let failed = history.thread == .failed(id: id, attempt: attempt)
            guard messages != nil || failed else { return }
            conversationId = id
            edits.drop()
            // Never show another conversation's turns under a failed read.
            show(ChatTranscript(lines: (messages ?? []).map { ChatLine(role: $0.role == "user" ? .user : .assistant, text: $0.content) }))
        }
    }

    private var canAsk: Bool { !chat.busy && history.thread.canAsk }

    private func ask(_ question: String) {
        let question = ChatLimits.cut(question, to: ChatLimits.maxChars).trimmingCharacters(in: .whitespacesAndNewlines)
        guard canAsk, !question.isEmpty, AIConsent.chat.given else { return }
        // A failed turn is never history, so a retried first question is still new.
        let earlier = transcript.history
        let answerIndex = transcript.ask(question)
        follow = ChatFollow.transition(follow, .toLatest)
        // After an erase, never index into the new lines or save this turn.
        let erasures = store.erasures
        // A reply's edits apply only to the record it was asked on.
        let asked = store.mark
        chat = ChatTurn.transition(chat, .send)
        let number = chat.turn
        request = Task { await send(question, turn: number, earlier: earlier, answerIndex: answerIndex, erasures: erasures, asked: asked) }
    }

    /// A cancelled turn changes nothing more. Once answered, it is too late to stop.
    private func stop() {
        guard chat.canStop else { return }
        request?.cancel()
        if let question = transcript.stop(chat), draft.isEmpty { draft = question }
        chat = ChatTurn.transition(chat, .stop)
    }

    private func send(_ question: String, turn: Int, earlier: [ChatClient.Turn], answerIndex: Int, erasures: Int, asked: RecordStore.Mark) async {
        let isNew = earlier.isEmpty
        let conversation = conversationId
        let askedAt = ChatHistoryStore.erasures
        func live() -> Bool { store.erasures == erasures && chat.shows(turn) }
        asking = false
        defer { chat = ChatTurn.transition(chat, chat == .answered(turn: turn) ? .done(turn: turn) : .failed(turn: turn)) }

        do {
            guard let json = store.readable?.json else { throw ChatClient.ContextRefused() }
            let context = try await engine.chatContext(recordJSON: json, now: .now, deviceId: store.deviceId)
            // If stopped or erased while building context, send nothing.
            guard live() else { return }
            let body = try ChatClient.body(message: question, conversationId: conversation, history: earlier, contextJSON: context)
            for try await event in ChatClient().ask(body: body) {
                guard live() else { return }
                transcript.stream(event, into: answerIndex)
                chat = ChatTurn.transition(chat, .delta(turn: turn))
                if case .done(let content, let isFallback, let failure, let proposed) = event {
                    if let failure { throw AppAttestClient.Failure.server(status: 500, message: failure) }
                    let answer = transcript.finish(answerIndex, content: content)
                    chat = ChatTurn.transition(chat, .answered(turn: turn))
                    let result = await history.record(ChatExchange(conversationId: conversation, isNew: isNew, userText: question, assistantText: answer, isFallback: isFallback), askedAt: askedAt)
                    guard live() else { return }
                    transcript.lines[answerIndex].settle(result)
                    if let proposed { await edits.take(proposed, asked: asked) }
                    return
                }
            }
            // A stream without a `done` line was cut off. Never save it.
            guard live() else { return }
            throw AppAttestClient.Failure.server(status: 0, message: "The answer was cut off. Please try again.")
        } catch {
            guard live() else { return }
            transcript.fail(error, in: chat)
        }
    }
}

struct QuestionField: View {
    @Environment(\.phoneWords) private var phoneWords
    @Binding var draft: String
    var asking: FocusState<Bool>.Binding
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        TextField(phoneWords.chat.ask, text: $draft, axis: .vertical)
            .analyticsMasked()
            .lineLimit(textSize.isAccessibilitySize ? 2...2 : 1...5)
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
            .background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 19, style: .continuous))
            .contentShape(.rect(cornerRadius: 19, style: .continuous))
            .simultaneousGesture(TapGesture().onEnded { asking.wrappedValue = true })
            .focused(asking)
    }
}
