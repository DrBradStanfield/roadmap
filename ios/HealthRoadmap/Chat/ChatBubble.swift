import SwiftUI

struct ChatBubble: View {
    let line: ChatLine

    var body: some View {
        VStack(alignment: line.role == .user ? .trailing : .leading, spacing: 6) {
            Text(markdown)
                .padding(10)
                .background(line.role == .user ? Color.accentColor.opacity(0.15) : Color(.secondarySystemBackground), in: .rect(cornerRadius: 12))
                .textSelection(.enabled)
            if !line.sources.isEmpty {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Sources").font(.caption.bold())
                    ForEach(line.sources, id: \.self) { Text($0).font(.caption) }
                }
                .foregroundStyle(.secondary)
            }
            if let notice = line.save.notice { Text(notice).foregroundStyle(.secondary).font(.footnote) }
        }
        .frame(maxWidth: .infinity, alignment: line.role == .user ? .trailing : .leading)
    }

    private var markdown: AttributedString {
        (try? AttributedString(markdown: line.text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(line.text)
    }
}

struct ChatPendingLine: View {
    let words: String
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: 8) {
            if reduceMotion {
                Image(systemName: "hourglass")
            } else {
                ProgressView().controlSize(.small)
            }
            Text(words)
        }
        // Not .secondary (3.4:1 on white): neutral status grey is 6.0:1 light, 9.5:1 dark.
        .foregroundStyle(Color.status(nil))
        .font(.footnote)
        .accessibilityElement(children: .combine)
    }
}
