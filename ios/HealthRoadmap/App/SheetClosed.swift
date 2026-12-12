import SwiftUI

/// What a sheet opened below RootView runs once it has closed (S65, US-25 AC16d):
/// RootView looks at the record again, so an erase from elsewhere that waited for the sheet
/// raises the questions at once, and, when `asksOffer`, asks for a due backup offer.
struct SheetClosed {
    var run: (_ asksOffer: Bool) -> Void = { _ in }
    func callAsFunction(asksOffer: Bool) { run(asksOffer) }
}

extension EnvironmentValues {
    /// RootView sets it; elsewhere (previews, tests) a close does nothing.
    @Entry var sheetClosed = SheetClosed()
}

extension View {
    /// A sheet's inline title and its Done button, which runs `dismiss`.
    func doneToolbar(_ dismiss: DismissAction) -> some View {
        navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
    }

    /// Detents for a sheet that can stop part way up, on a solid grouped ground: at a part
    /// height the default glass showed the page behind through the sheet.
    func partSheetDetents(_ detents: Set<PresentationDetent>) -> some View {
        presentationDetents(detents).presentationBackground(Color(.systemGroupedBackground))
    }

    /// `.sheet(isPresented:)` whose close runs the environment's `sheetClosed`.
    func sheet<Content: View>(isPresented: Binding<Bool>, closeAsksOffer asksOffer: Bool,
                              @ViewBuilder content: @escaping () -> Content) -> some View {
        SheetCloseReader(asksOffer: asksOffer) { closed in sheet(isPresented: isPresented, onDismiss: closed, content: content) }
    }

    /// `.sheet(item:)` whose close runs the environment's `sheetClosed`.
    func sheet<Item: Identifiable, Content: View>(item: Binding<Item?>, closeAsksOffer asksOffer: Bool,
                                                  @ViewBuilder content: @escaping (Item) -> Content) -> some View {
        SheetCloseReader(asksOffer: asksOffer) { closed in sheet(item: item, onDismiss: closed, content: content) }
    }
}

/// Reads `sheetClosed` where the sheet is attached and hands its call to `presenting`.
private struct SheetCloseReader<Presenting: View>: View {
    @Environment(\.sheetClosed) private var sheetClosed
    let asksOffer: Bool
    let presenting: (_ closed: @escaping () -> Void) -> Presenting

    var body: some View { presenting { sheetClosed(asksOffer: asksOffer) } }
}
