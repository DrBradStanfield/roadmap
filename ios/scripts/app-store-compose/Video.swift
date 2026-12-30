import AVFoundation
import CoreImage

func clamp(_ x: Double, _ a: Double = 0, _ b: Double = 1) -> Double { min(max(x, a), b) }
func lerp(_ a: Double, _ b: Double, _ t: Double) -> Double { a + (b - a) * t }
func phase(_ t: Double, _ start: Double, _ length: Double) -> Double { clamp((t - start) / length) }
func easeInOut(_ x: Double) -> Double { x < 0.5 ? 4 * x * x * x : 1 - pow(-2 * x + 2, 3) / 2 }

/// "VIDEO-MARK <beat> <unix seconds>" lines, as seconds into the recording. "recording" marks its start.
struct Marks {
    private var times: [String: Double] = [:]

    init(_ path: String) {
        for line in try! String(contentsOfFile: path, encoding: .utf8).split(separator: "\n") {
            let parts = line.split(separator: " ")
            if parts.count == 3, let value = Double(parts[2]) { times[String(parts[1])] = value }
        }
    }

    subscript(_ name: String) -> Double {
        guard let time = times[name], let start = times["recording"] else { fatalError("no VIDEO-MARK \(name)") }
        return time - start
    }
}

/// Random access into a screen recording's long GOPs is too slow.
final class Footage {
    let asset: AVURLAsset
    let duration: Double
    private let maxHeight: CGFloat?
    private var reader: AVAssetReader?
    private var output: AVAssetReaderTrackOutput?
    private var current: (time: Double, image: CGImage)?
    private var next: (time: Double, image: CGImage)?

    init(_ path: String, maxHeight: CGFloat? = nil) {
        asset = AVURLAsset(url: URL(fileURLWithPath: path))
        self.maxHeight = maxHeight
        duration = asset.duration.seconds
    }

    private func start(at t: Double) {
        reader?.cancelReading()
        let r = try! AVAssetReader(asset: asset)
        r.timeRange = CMTimeRange(start: CMTime(seconds: max(0, t - 0.5), preferredTimescale: 600), end: .positiveInfinity)
        let o = AVAssetReaderTrackOutput(track: asset.tracks(withMediaType: .video).first!,
                                         outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
        o.alwaysCopiesSampleData = false
        r.add(o)
        r.startReading()
        reader = r; output = o; current = nil; next = nil
    }

    private func decode() -> (time: Double, image: CGImage)? {
        guard let sample = output?.copyNextSampleBuffer(), let pixels = CMSampleBufferGetImageBuffer(sample) else { return nil }
        var image = CIImage(cvPixelBuffer: pixels)
        if let maxHeight, image.extent.height > maxHeight {
            let k = maxHeight / image.extent.height
            image = image.transformed(by: CGAffineTransform(scaleX: k, y: k))
        }
        let cg = Footage.ci.createCGImage(image, from: image.extent)!
        return (CMSampleBufferGetPresentationTimeStamp(sample).seconds, cg)
    }
    private static let ci = CIContext(options: [.workingColorSpace: sRGB])

    /// The frame at `t` is the last one at or before it.
    func frame(_ t: Double) -> CGImage {
        let t = clamp(t, 0, duration - 0.001)
        if current == nil || t < current!.time - 0.0001 { start(at: t); current = decode() }
        while true {
            if next == nil { next = decode() }
            guard let n = next, n.time <= t else { break }
            current = n
            next = nil
        }
        return current!.image
    }
}

func writeVideo(_ path: String, size: CGSize, frames: Int, bitrate: Int, profile: String, audio: Bool,
                draw: (CGContext, Int) -> Void) {
    let url = URL(fileURLWithPath: path)
    try? FileManager.default.removeItem(at: url)
    let writer = try! AVAssetWriter(outputURL: url, fileType: .mp4)
    let video = AVAssetWriterInput(mediaType: .video, outputSettings: [
        AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: Int(size.width), AVVideoHeightKey: Int(size.height),
        AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: bitrate, AVVideoProfileLevelKey: profile,
                                          AVVideoExpectedSourceFrameRateKey: 30, AVVideoMaxKeyFrameIntervalKey: 30,
                                          AVVideoH264EntropyModeKey: AVVideoH264EntropyModeCABAC],
        AVVideoColorPropertiesKey: [AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
                                    AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
                                    AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2],
    ])
    video.expectsMediaDataInRealTime = false
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: video, sourcePixelBufferAttributes: [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
        kCVPixelBufferWidthKey as String: Int(size.width), kCVPixelBufferHeightKey as String: Int(size.height),
    ])
    writer.add(video)
    writer.startWriting()
    writer.startSession(atSourceTime: .zero)
    for i in 0..<frames {
        while !video.isReadyForMoreMediaData { Thread.sleep(forTimeInterval: 0.002) }
        var pixels: CVPixelBuffer?
        CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &pixels)
        let buffer = pixels!
        CVPixelBufferLockBaseAddress(buffer, [])
        let ctx = makeContext(Int(size.width), Int(size.height), data: CVPixelBufferGetBaseAddress(buffer),
                              bytesPerRow: CVPixelBufferGetBytesPerRow(buffer))
        autoreleasepool { draw(ctx, i) }
        CVPixelBufferUnlockBaseAddress(buffer, [])
        adaptor.append(buffer, withPresentationTime: CMTime(value: CMTimeValue(i), timescale: 30))
        if i % 60 == 0 { print("  frame \(i)/\(frames)") }
    }
    video.markAsFinished()
    let done = DispatchSemaphore(value: 0)
    writer.finishWriting { done.signal() }
    done.wait()
    if writer.status != .completed { fatalError("writing \(url.lastPathComponent) failed: \(String(describing: writer.error))") }
    if audio { addSilentStereo(url, seconds: Double(frames) / 30) }
    print("wrote", url.path)
}

/// Apple wants an audio track on a preview.
/// Written separately and muxed because one writer with both inputs stalled.
func addSilentStereo(_ url: URL, seconds: Double) {
    let m4a = url.deletingPathExtension().appendingPathExtension("silence.m4a")
    try? FileManager.default.removeItem(at: m4a)
    let writer = try! AVAssetWriter(outputURL: m4a, fileType: .m4a)
    let input = AVAssetWriterInput(mediaType: .audio, outputSettings: [
        AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44_100, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 256_000,
    ])
    input.expectsMediaDataInRealTime = false
    writer.add(input)
    var asbd = AudioStreamBasicDescription(mSampleRate: 44_100, mFormatID: kAudioFormatLinearPCM,
                                           mFormatFlags: kLinearPCMFormatFlagIsSignedInteger | kLinearPCMFormatFlagIsPacked,
                                           mBytesPerPacket: 4, mFramesPerPacket: 1, mBytesPerFrame: 4, mChannelsPerFrame: 2,
                                           mBitsPerChannel: 16, mReserved: 0)
    var format: CMAudioFormatDescription?
    CMAudioFormatDescriptionCreate(allocator: nil, asbd: &asbd, layoutSize: 0, layout: nil, magicCookieSize: 0,
                                   magicCookie: nil, extensions: nil, formatDescriptionOut: &format)
    writer.startWriting()
    writer.startSession(atSourceTime: .zero)
    let total = Int(seconds * 44_100) + 4_410
    var written = 0
    while written < total {
        while !input.isReadyForMoreMediaData { Thread.sleep(forTimeInterval: 0.002) }
        let count = min(4_096, total - written)
        var block: CMBlockBuffer?
        CMBlockBufferCreateWithMemoryBlock(allocator: nil, memoryBlock: nil, blockLength: count * 4, blockAllocator: nil,
                                           customBlockSource: nil, offsetToData: 0, dataLength: count * 4,
                                           flags: kCMBlockBufferAssureMemoryNowFlag, blockBufferOut: &block)
        CMBlockBufferFillDataBytes(with: 0, blockBuffer: block!, offsetIntoDestination: 0, dataLength: count * 4)
        var buffer: CMSampleBuffer?
        CMAudioSampleBufferCreateReadyWithPacketDescriptions(allocator: nil, dataBuffer: block!, formatDescription: format!,
                                                             sampleCount: count, presentationTimeStamp: CMTime(value: CMTimeValue(written), timescale: 44_100),
                                                             packetDescriptions: nil, sampleBufferOut: &buffer)
        input.append(buffer!)
        written += count
    }
    input.markAsFinished()
    let done = DispatchSemaphore(value: 0)
    writer.finishWriting { done.signal() }
    done.wait()

    let video = AVURLAsset(url: url), sound = AVURLAsset(url: m4a)
    let mix = AVMutableComposition()
    let range = CMTimeRange(start: .zero, duration: video.duration)
    let v = mix.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)!
    try! v.insertTimeRange(range, of: video.tracks(withMediaType: .video)[0], at: .zero)
    let s = mix.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)!
    try! s.insertTimeRange(range, of: sound.tracks(withMediaType: .audio)[0], at: .zero)
    let muxed = url.deletingPathExtension().appendingPathExtension("muxed.mp4")
    try? FileManager.default.removeItem(at: muxed)
    let export = AVAssetExportSession(asset: mix, presetName: AVAssetExportPresetPassthrough)!
    export.outputURL = muxed
    export.outputFileType = .mp4
    let exported = DispatchSemaphore(value: 0)
    export.exportAsynchronously { exported.signal() }
    exported.wait()
    guard export.status == .completed else { fatalError("muxing the silent track failed: \(String(describing: export.error))") }
    try! FileManager.default.removeItem(at: url)
    try! FileManager.default.moveItem(at: muxed, to: url)
    try? FileManager.default.removeItem(at: m4a)
}
