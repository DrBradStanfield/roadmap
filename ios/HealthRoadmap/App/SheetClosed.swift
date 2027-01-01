import SwiftUI

/// Sheets below RootView must call this on dismissal so a deferred erase raises the questions at once.
/// `asksOffer` also requests a due backup offer.
struct SheetClosed {
    var run: (_ asksOffer: Bool) -> Void = { _ in }
    func callAsFunction(asksOffer: Bool) { run(asksOffer) }
}

extension EnvironmentValues {
    @Entry var sheetClosed = SheetClosed()
}

extension View {
    func doneToolbar(_ dismiss: DismissAction, word: String? = nil) -> some View {
        modifier(DoneToolbar(word: word, dismiss: dismiss))
    }

    /// At partial height, iOS's default glass shows the page behind the sheet.
    func partSheetDetents(_ detents: Set<PresentationDetent>) -> some View {
        presentationDetents(detents).presentationBackground(Color(.systemGroupedBackground))
    }

    func sheet<Content: View>(isPresented: Binding<Bool>, closeAsksOffer asksOffer: Bool,
                              @ViewBuilder content: @escaping () -> Content) -> some View {
        SheetCloseReader(asksOffer: asksOffer) { closed in sheet(isPresented: isPresented, onDismiss: closed, content: content) }
    }

    func sheet<Item: Identifiable, Content: View>(item: Binding<Item?>, closeAsksOffer asksOffer: Bool,
                                                  @ViewBuilder content: @escaping (Item) -> Content) -> some View {
        SheetCloseReader(asksOffer: asksOffer) { closed in sheet(item: item, onDismiss: closed, content: content) }
    }
}

private struct DoneToolbar: ViewModifier {
    @Environment(\.phoneWords) private var phoneWords
    let word: String?
    let dismiss: DismissAction

    func body(content: Content) -> some View {
        content.navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(word ?? phoneWords.common.done) { dismiss() } } }
    }
}

private struct SheetCloseReader<Presenting: View>: View {
    @Environment(\.sheetClosed) private var sheetClosed
    let asksOffer: Bool
    let presenting: (_ closed: @escaping () -> Void) -> Presenting

    var body: some View { presenting { sheetClosed(asksOffer: asksOffer) } }
}
