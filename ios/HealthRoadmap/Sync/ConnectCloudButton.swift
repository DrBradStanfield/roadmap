import AuthenticationServices
import SwiftUI

struct ConnectCloudButton<Label: View>: View {
    let sync: CloudSync
    let provider: CloudProvider
    /// The screen shows the connect error because a row can disappear mid-sign-in.
    @Binding var message: String?
    let connected: () -> Void
    @ViewBuilder let label: () -> Label

    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @State private var signingIn = false

    var body: some View {
        Button {
            Task { await signIn() }
        } label: {
            HStack {
                label()
                Spacer()
                if signingIn { ProgressView().accessibilityLabel("Signing in") }
            }
        }
        .disabled(signingIn || !provider.isConfigured || sync.eraseRunning())
    }

    private func signIn() async {
        signingIn = true
        defer { signingIn = false }
        do {
            try await sync.connect(provider) { url, scheme in
                try await webAuthenticationSession.authenticate(using: url, callbackURLScheme: scheme)
            }
            connected()
        } catch OAuthClient.Failure.cancelled {
        } catch {
            message = error.localizedDescription
        }
    }
}
