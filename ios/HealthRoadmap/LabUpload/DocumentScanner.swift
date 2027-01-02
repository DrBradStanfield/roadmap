import AVFoundation
import SwiftUI
import VisionKit

/// The simulator has no camera.
/// An empty array means cancellation or failure.
struct DocumentScanner: UIViewControllerRepresentable {
    let done: ([UIImage]) -> Void

    static var isAvailable: Bool { VNDocumentCameraViewController.isSupported }

    func makeUIViewController(context: Context) -> VNDocumentCameraViewController {
        // The first time, iOS asks for the camera.
        if AVCaptureDevice.authorizationStatus(for: .video) == .notDetermined { SwitcherCover.shared.send(.promptAsked) }
        let camera = VNDocumentCameraViewController()
        camera.delegate = context.coordinator
        return camera
    }

    func updateUIViewController(_ camera: VNDocumentCameraViewController, context: Context) {}

    static func dismantleUIViewController(_ camera: VNDocumentCameraViewController, coordinator: Coordinator) {
        SwitcherCover.shared.send(.promptEnded)
    }

    func makeCoordinator() -> Coordinator { Coordinator(done: done) }

    final class Coordinator: NSObject, VNDocumentCameraViewControllerDelegate {
        let done: ([UIImage]) -> Void
        init(done: @escaping ([UIImage]) -> Void) { self.done = done }

        func documentCameraViewController(_ camera: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
            done((0..<scan.pageCount).map(scan.imageOfPage(at:)))
        }

        func documentCameraViewControllerDidCancel(_ camera: VNDocumentCameraViewController) {
            done([])
        }

        func documentCameraViewController(_ camera: VNDocumentCameraViewController, didFailWithError error: Error) {
            done([])
        }
    }
}
