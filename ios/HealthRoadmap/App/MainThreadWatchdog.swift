#if DEBUG
import Darwin
import Foundation
import os

enum MainThreadWatchdog {
    static let fileArgument = "-mainWatchdogLog"
    static let threshold: Duration = .milliseconds(100)

    static func start(arguments: [String] = ProcessInfo.processInfo.arguments) {
        guard let index = arguments.firstIndex(of: fileArgument), arguments.indices.contains(index + 1) else { return }
        let file = URL(fileURLWithPath: arguments[index + 1])
        FileManager.default.createFile(atPath: file.path, contents: nil)
        let thread = Thread { watch(file) }
        thread.name = "main-watchdog"
        thread.qualityOfService = .userInteractive
        thread.start()
    }

    private static func watch(_ file: URL) {
        let clock = ContinuousClock()
        let answered = OSAllocatedUnfairLock(initialState: UInt64(0))
        while true {
            var sent = clock.now
            var tick = sent
            let ping = DispatchTime.now().uptimeNanoseconds
            DispatchQueue.main.async { answered.withLock { $0 = ping } }
            while answered.withLock({ $0 }) != ping {
                Thread.sleep(forTimeInterval: 0.005)
                // App suspension or a debugger pause can stop both threads.
                if clock.now - tick > .milliseconds(50) { sent = clock.now }
                tick = clock.now
            }
            let stalled = clock.now - sent
            if stalled >= threshold { report(stalled, to: file) }
            Thread.sleep(forTimeInterval: 0.05)
        }
    }

    private static func report(_ stalled: Duration, to file: URL) {
        let line = "\(Date.now.formatted(.iso8601)) main stalled \(Int(stalled / .milliseconds(1))) ms\n"
        guard let handle = try? FileHandle(forWritingTo: file) else { return }
        defer { try? handle.close() }
        _ = try? handle.seekToEnd()
        try? handle.write(contentsOf: Data(line.utf8))
    }
}

enum LaunchClock {
    private static let log = Logger(subsystem: "com.drstanfield.healthroadmap", category: "launch")

    static func mark(_ milestone: String) {
        var info = kinfo_proc()
        var size = MemoryLayout<kinfo_proc>.stride
        var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
        guard sysctl(&mib, 4, &info, &size, nil, 0) == 0 else { return }
        let start = info.kp_proc.p_un.__p_starttime
        let ms = (Date().timeIntervalSince1970 - (Double(start.tv_sec) + Double(start.tv_usec) / 1e6)) * 1000
        log.notice("launch: \(milestone, privacy: .public) at \(Int(ms), privacy: .public) ms")
    }
}
#endif
