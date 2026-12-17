import SwiftUI

/// Chat with Dr Brad's assistant (US-52 AC5/AC6), native SwiftUI. The consent screen
/// comes first; then each question streams its answer, with the status lines and the
/// articles it drew on. Conversations are saved on the phone by health-core's rule,
/// through the app's one `ChatHistoryStore` (the eraser's too, AppParts).
/// The web twin is widget-src/src/components/ChatSection.tsx.
struct ChatView: View {
    let engine: HealthEngine
    let store: RecordStore
    let history: ChatHistoryStore

    @State private var consented = AIConsent.chat.given
    @State private var conversationId = UUID().uuidString.lowercased()
    @State private var transcript = ChatTranscript()
    @State private var draft = ""
    /// The box holds a question cut at ChatLimits.maxChars: the web's notice shows until the next edit or send (US-52 AC28).
    @State private var draftCut = false
    /// The turn: idle, sending, streaming, answered or orphaned (US-52 AC6d, AC23).
    @State private var chat = ChatTurn.idle(turn: 0)
    /// The request the turn runs, kept only so Stop can cancel it; never read as the mode.
    @State private var request: Task<Void, Never>?
    @State private var showingHistory = false
    /// The question box. Sending, dragging or tapping the conversation lowers the keyboard,
    /// so the tab bar under it is back (US-52 AC6c).
    @FocusState private var asking: Bool
    /// The banners a reply's edits make (US-67).
    @State private var edits: ChatEdits
    @Environment(\.analytics) private var analytics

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
            .navigationTitle("Chat")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { if consented { toolbar } }
            .sheet(isPresented: $showingHistory, closeAsksOffer: false) {
                ChatHistoryList(history: history, open: open, activeId: conversationId, startNew: startNew)
            }
        }
        // "Delete all my data" erased the history: the conversation on screen goes too,
        // and the next question starts a new one (US-25 AC13). The shared list was read
        // again by the eraser (DataEraser), and History reads it again as it opens.
        .onChange(of: store.erasures) {
            history.leave()
            draft = ""
            draftCut = false
            transcript = ChatTranscript()
            conversationId = UUID().uuidString.lowercased()
            chat = ChatTurn.transition(chat, .erase)
        }
        // An erase here or by sync drops an unanswered banner and the Undo (US-67 AC5).
        .onChange(of: store.mark) { edits.follow(store.mark) }
        .onAppear { edits.send = { [analytics] in analytics?.event($0) } }
    }

    // MARK: The conversation

    /// Questions to start from, for someone who does not know what to ask. A tap
    /// sends one as typed; nothing is sent until then.
    private static let starterQuestions = [
        // Brad's words (2026-12-10): what a test measures, a guideline, or a lookup in the record.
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
                        .background(.tint.opacity(0.1), in: .capsule)
                }
                .buttonStyle(.plain)
                .foregroundStyle(.tint)
                .disabled(!canAsk)
            }
        }
        .padding(.top, 8)
    }

    private var conversation: some View {
        VStack(spacing: 0) {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 12) {
                        if case .failed(let id, _) = history.thread {
                            // A conversation that could not be read is never shown empty (US-52 AC17), in the web's words (US-15 AC7a).
                            Text("Couldn't open this conversation.").foregroundStyle(.red).font(.footnote)
                            HStack {
                                Button("Try again", systemImage: "arrow.clockwise") { open(id) }
                                Button("New chat", systemImage: "square.and.pencil") { startNew() }
                            }
                            .font(.footnote)
                            .buttonStyle(.bordered)
                        } else if transcript.lines.isEmpty {
                            Text("Ask about your record, a test result, or a guideline. The answer uses your saved values.")
                                .foregroundStyle(.secondary)
                                .padding(.top, 24)
                            starters
                            // App Review 1.4.1: the welcome screen's education line, here until the first question.
                            Text(EducationNote.text).font(.footnote).foregroundStyle(.secondary).padding(.top, 8)
                        }
                        ForEach(transcript.shown) { ChatBubble(line: $0) }
                        ChatEditBanners(edits: edits)
                        if let pending = transcript.pending { ChatPendingLine(words: pending.words) }
                        if let error = transcript.error {
                            Text(error).foregroundStyle(.red).font(.footnote)
                            #if DEBUG
                                // ChatDemoFilmUITests: a failed or cut-off answer is never filmed as finished.
                                .accessibilityIdentifier("chat.error")
                            #endif
                            // The failed question, sent again with one tap (US-52 AC6d).
                            if let question = transcript.retryQuestion {
                                Button("Try again", systemImage: "arrow.clockwise") { ask(question) }
                                    .font(.footnote)
                                    .buttonStyle(.bordered)
                            }
                        }
                        Color.clear.frame(height: 1).id("end")
                    }
                    .padding()
                }
                .scrollDismissesKeyboard(.interactively)
                // Alongside, never instead of, the starters' and bubbles' own taps.
                .simultaneousGesture(TapGesture().onEnded { asking = false })
                .onChange(of: transcript.lines) { proxy.scrollTo("end", anchor: .bottom) }
                .onChange(of: edits.review) { proxy.scrollTo("end", anchor: .bottom) }
                .onChange(of: edits.saved) { proxy.scrollTo("end", anchor: .bottom) }
            }
            Divider()
            VStack(spacing: 6) {
            HStack(alignment: .bottom) {
                QuestionField(draft: Binding(get: { draft }, set: { (draft, draftCut) = ChatLimits.edit($0) }), asking: $asking)
                if chat.canStop {
                    // Stop cancels the turn at once; the question comes back to the box (US-52 AC6d).
                    Button(action: stop) {
                        Image(systemName: "stop.circle.fill").font(.title)
                    }
                    .accessibilityLabel("Stop")
                } else {
                    Button {
                        let question = draft
                        draft = ""
                        draftCut = false
                        ask(question)
                    } label: {
                        Image(systemName: "arrow.up.circle.fill").font(.title)
                    }
                    .disabled(!canAsk || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    .accessibilityLabel("Send")
                }
            }
            if draftCut {
                Text(ChatLimits.cutNotice).font(.caption).foregroundStyle(.red)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            // Always under the box, as on the web (ChatPanel.tsx, chat-doctor-note): the answers
            // carry no footer since 2026-12-11 (US-15 AC103), so the screen says it (US-52 AC22).
            // One line at every text size: capped so the bar keeps AC6e's room for the conversation.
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
            Button("History") { Task { await history.refresh() }; showingHistory = true }
                .disabled(chat.busy) // a turn in flight keeps its own conversation
        }
        ToolbarItem(placement: .topBarTrailing) {
            Menu {
                Button("New chat", systemImage: "square.and.pencil") { startNew() }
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

    // MARK: Actions

    private func startNew() {
        history.leave()
        conversationId = UUID().uuidString.lowercased()
        transcript = ChatTranscript()
        // A banner belongs to the conversation that made it (US-67 AC3).
        edits.drop()
    }

    /// Shows a saved conversation once the engine has read it, or its read failed. An erase,
    /// New chat or another conversation opened meanwhile wins: the screen keeps what it shows.
    private func open(_ id: String) {
        showingHistory = false
        let erasures = store.erasures
        let loading = history.open(id)
        let attempt = history.thread.attempt
        Task {
            let messages = await loading.value
            // The erase's `leave` runs at the next view update; a read that lands before it is dropped here.
            guard store.erasures == erasures else { return }
            let failed = history.thread == .failed(id: id, attempt: attempt)
            guard messages != nil || failed else { return }
            conversationId = id
            edits.drop()
            // A failed read shows no turns of another conversation under its line (US-52 AC17).
            transcript = ChatTranscript(lines: (messages ?? []).map { ChatLine(role: $0.role == "user" ? .user : .assistant, text: $0.content) })
        }
    }

    /// No turn in flight, and no conversation being read or failed to read (US-52 AC17).
    private var canAsk: Bool { !chat.busy && history.thread.canAsk }

    private func ask(_ question: String) {
        // Never longer than the server takes (US-52 AC28): the box cuts as it is typed in, so this is a backstop.
        let question = ChatLimits.cut(question, to: ChatLimits.maxChars).trimmingCharacters(in: .whitespacesAndNewlines)
        // One turn at a time: a double tap sends once, and Stop always cancels the turn on screen.
        guard canAsk, !question.isEmpty, AIConsent.chat.given else { return }
        // A failed turn is never history (US-52 AC6d), so a retried first question is still new.
        let earlier = transcript.history
        // The question goes on screen now, so a Stop always acts on this turn, never the one before.
        let answerIndex = transcript.ask(question)
        // An erase while the answer streams empties `lines` and the history: from then on
        // this turn is dropped, never indexed into the new lines or saved (review R1).
        let erasures = store.erasures
        // The record it is asked on: a reply's edits apply only to it (US-67 AC5).
        let asked = store.mark
        chat = ChatTurn.transition(chat, .send)
        let number = chat.turn
        request = Task { await send(question, turn: number, earlier: earlier, answerIndex: answerIndex, erasures: erasures, asked: asked) }
    }

    /// Cancels the turn in flight. The screen moves on now, not when the request unwinds:
    /// the cancelled turn changes nothing more (its guards check that the turn still shows).
    /// Once the answer is in, it is too late: the turn ends as answered (review R3).
    private func stop() {
        guard chat.canStop else { return }
        request?.cancel()
        chat = ChatTurn.transition(chat, .stop)
        if let question = transcript.stop(), draft.isEmpty { draft = question }
    }

    private func send(_ question: String, turn: Int, earlier: [ChatClient.Turn], answerIndex: Int, erasures: Int, asked: RecordStore.Mark) async {
        let isNew = earlier.isEmpty
        let conversation = conversationId
        let askedAt = ChatHistoryStore.erasures
        // A stopped or erased turn changes nothing more on screen.
        func live() -> Bool { store.erasures == erasures && chat.shows(turn) }
        asking = false
        // The turn ends here unless Stop ended it first; a stopped turn's end lands on a newer number and changes nothing.
        var finished = false
        defer { chat = ChatTurn.transition(chat, finished ? .done(turn: turn) : .failed(turn: turn)) }

        do {
            guard let json = store.readable?.json else { throw ChatClient.ContextRefused() }
            let context = try await engine.chatContext(recordJSON: json, now: .now, deviceId: store.deviceId)
            // Stopped or erased while the context was built: nothing is sent (review R5).
            guard live() else { return }
            let body = try ChatClient.body(message: question, conversationId: conversation, history: earlier, contextJSON: context)
            for try await event in ChatClient().ask(body: body) {
                guard live() else { return }
                transcript.stream(event, into: answerIndex)
                chat = ChatTurn.transition(chat, .delta(turn: turn))
                if case .done(let content, let isFallback, let failure, let proposed) = event {
                    if let failure { throw AppAttestClient.Failure.server(status: 500, message: failure) }
                    // The answer is in: Stop goes, and it is saved (review R3).
                    let answer = transcript.finish(answerIndex, content: content)
                    finished = true
                    chat = ChatTurn.transition(chat, .answered(turn: turn))
                    let result = await history.record(ChatExchange(conversationId: conversation, isNew: isNew, userText: question, assistantText: answer, isFallback: isFallback), askedAt: askedAt)
                    guard live() else { return }
                    transcript.lines[answerIndex].settle(result)
                    if let proposed { await edits.take(proposed, asked: asked) }
                }
            }
            // A stream that ended with no `done` line was cut off: never history.
            guard live() else { return }
            if !finished { throw AppAttestClient.Failure.server(status: 0, message: "The answer was cut off. Please try again.") }
        } catch {
            guard live() else { return }
            transcript.fail(error)
        }
    }
}

/// The question box (US-52 AC6e). It grows to five lines as a question gets long. At
/// accessibility text sizes it holds two (break-it pass 2026-10-30): five filled about 60% of
/// the screen above the keyboard, and on one line the placeholder read "Ask a que...".
struct QuestionField: View {
    @Binding var draft: String
    var asking: FocusState<Bool>.Binding
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        TextField("Ask a question", text: $draft, axis: .vertical)
            .analyticsMasked()
            .lineLimit(textSize.isAccessibilitySize ? 2...2 : 1...5)
            // Round, like the starter pills: a capsule on one line, rounded as it grows.
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
            .background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 19, style: .continuous))
            // A tap anywhere on the pill, its rim too, opens the keyboard, as the bordered field's did.
            .contentShape(.rect(cornerRadius: 19, style: .continuous))
            .simultaneousGesture(TapGesture().onEnded { asking.wrappedValue = true })
            .focused(asking)
    }
}
