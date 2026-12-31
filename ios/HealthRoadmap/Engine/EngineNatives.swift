import Foundation
import JavaScriptCore

@MainActor
protocol CloudPort: AnyObject, Sendable {
    /// `force` after the provider refused the last token.
    func accessToken(provider: String, force: Bool) async -> TokenAnswer
    func notify(_ news: HealthEngine.CloudNews, session: Int)
}

enum TokenAnswer: Sendable {
    case token(String)
    /// The words shown and the cause the engine reads.
    case failed(String, cause: TokenCause)
}

enum TokenCause: String, Sendable {
    case signIn = "sign-in", noAnswer = "no-answer", other
}

/// JavaScript runs on the engine's queue only. Never wait on the main thread.
/// Tokens never reach JavaScript. The engine can be updated over the air.
final class EngineNatives {
    weak var cloud: CloudPort?
    var phone: PhoneFiles?
    /// Nil until the engine takes the Inbox's port.
    var inbox: InboxPort?
    var inboxCursors = InboxCursors()
    private let session: URLSession
    private let queue: DispatchSerialQueue
    private let gate: PartsGate
    /// A self-test context for a downloaded engine. Refuse every request.
    private let quarantined: Bool
    private var tasks: [Int: URLSessionTask] = [:]
    /// Requests cancelled before their token arrived.
    private var cancelled: Set<Int> = []
    private var timers: [Int: DispatchWorkItem] = [:]
    private var nextId = 1
    private var stamps = 0

    init(session: URLSession, queue: DispatchSerialQueue, gate: PartsGate, quarantined: Bool = false) {
        self.session = session
        self.queue = queue
        self.gate = gate
        self.quarantined = quarantined
    }

    func install(in context: JSContext) {
        let http: @convention(block) (String, String, String, JSValue, JSValue) -> Int = { [unowned self] method, url, headers, body, done in
            request(method: method, url: url, headers: headers, body: Self.data(body), done: done)
        }
        let cancelHttp: @convention(block) (Int) -> Void = { [unowned self] id in
            if let task = tasks.removeValue(forKey: id) { task.cancel() } else { cancelled.insert(id) }
        }
        let setTimer: @convention(block) (Double, JSValue) -> Int = { [unowned self] ms, run in
            timer(after: ms, run: run)
        }
        let clearTimer: @convention(block) (Int) -> Void = { [unowned self] id in
            timers.removeValue(forKey: id)?.cancel()
        }
        let utf8Encode: @convention(block) (String) -> JSValue = { text in
            Self.arrayBuffer(Data(text.utf8), in: JSContext.current())
        }
        let utf8Decode: @convention(block) (JSValue) -> String = { bytes in
            String(decoding: Self.data(bytes) ?? Data(), as: UTF8.self)
        }
        var natives: [String: Any] = [
            "http": http, "cancelHttp": cancelHttp, "setTimer": setTimer, "clearTimer": clearTimer,
            "utf8Encode": utf8Encode, "utf8Decode": utf8Decode,
        ]
        natives.merge(cloudNatives()) { first, _ in first }
        context.setObject(natives, forKeyedSubscript: "__native" as NSString)
    }

    /// Only `HealthEngine.retire` calls it.
    func retire() {
        for task in tasks.values { task.cancel() }
        for timer in timers.values { timer.cancel() }
        (tasks, timers, cancelled) = ([:], [:], [])
        inbox?.retire()
        (cloud, phone, inbox) = (nil, nil, nil)
    }

    /// The one way back into JavaScript from a timer, a request or the main thread. A retired engine takes none.
    private func answering(_ work: @escaping @Sendable () -> Void) -> DispatchWorkItem {
        DispatchWorkItem { [gate] in if !gate.retired { work() } }
    }

    private func request(method: String, url: String, headers: String, body: Data?, done: JSValue) -> Int {
        let id = nextId
        nextId += 1
        let answer = EngineQueueOnly(done)
        let refuse = { (why: String) in
            self.queue.async(execute: self.answering { answer.value.call(withArguments: [0, "", "{}", NSNull(), why, Self.json(["kind": "refused"])]) })
        }
        let scope = inboxCursors.scope(for: phone?.account)
        let fields = (try? JSONDecoder().decode([String: String].self, from: Data(headers.utf8))) ?? [:]
        guard !quarantined, let address = URL(string: url),
              case .success(let allowed) = EngineHTTP.check(method: method, url: address, headers: fields, body: body,
                                                             cursors: scope.map(inboxCursors.known) ?? []),
              allowed.inbox == nil || scope != nil
        else {
            refuse("This app does not send that request.")
            return id
        }
        var request = URLRequest(url: address)
        request.httpMethod = method
        request.httpBody = allowed.body
        for (name, value) in allowed.headers { request.setValue(value, forHTTPHeaderField: name) }
        // The real token goes only on an allowed call for its own provider.
        let owner = EngineQueueOnly(self)
        let port = cloud
        let wanted = EngineQueueOnly(request)
        let (provider, inbox) = (allowed.provider, allowed.inbox)
        token(from: port, provider: provider, force: false) { token in
            let natives = owner.value
            if natives.cancelled.remove(id) != nil { return }
            let value: String
            switch token {
            case .token(let token): value = token
            case .failed(_, let cause):
                answer.value.call(withArguments: [0, "", "{}", NSNull(), "Not signed in.", Self.json(["kind": "no-token", "cause": cause.rawValue])])
                return
            }
            // The account or the cloud session can change while the token is fetched.
            guard inbox == nil || natives.inboxCursors.scope(for: natives.phone?.account) == scope else {
                answer.value.call(withArguments: [0, "", "{}", NSNull(), "This app does not send that request.", Self.json(["kind": "refused"])])
                return
            }
            var request = wanted.value
            request.setValue("Bearer \(value)", forHTTPHeaderField: "Authorization")
            natives.send(request, id: id, answer: answer, listing: inbox == .list || inbox == .next ? scope : nil)
        }
        return id
    }

    private func token(from port: CloudPort?, provider: String, force: Bool, then answer: @escaping @Sendable (TokenAnswer) -> Void) {
        let (queue, owner) = (queue, EngineQueueOnly(self))
        Task { @MainActor in
            let token = await port?.accessToken(provider: provider, force: force) ?? .failed("Not connected.", cause: .signIn)
            queue.async(execute: owner.value.answering { answer(token) })
        }
    }

    private func send(_ request: URLRequest, id: Int, answer: EngineQueueOnly<JSValue>, listing: InboxCursors.Scope?) {
        let owner = EngineQueueOnly(self)
        let queue = queue
        let task = session.dataTask(with: request) { data, response, error in
            queue.async(execute: owner.value.answering {
                owner.value.tasks.removeValue(forKey: id)
                let done = answer.value
                guard let context = done.context else { return }
                if let error {
                    // JavaScript has already settled a cancelled request.
                    if (error as? URLError)?.code == .cancelled { return }
                    // 0 means the error is not a URLError.
                    let code = (error as? URLError)?.code.rawValue ?? 0
                    done.call(withArguments: [0, "", "{}", NSNull(), error.localizedDescription, Self.json(["kind": "network", "code": code])])
                    return
                }
                let http = response as? HTTPURLResponse
                let status = http?.statusCode ?? 0
                if let listing, status == 200, let data { owner.value.inboxCursors.keep(from: data, in: listing) }
                var fields: [String: String] = [:]
                for (name, value) in http?.allHeaderFields ?? [:] {
                    fields[String(describing: name).lowercased()] = String(describing: value)
                }
                let headersJSON = String(decoding: (try? JSONEncoder().encode(fields)) ?? Data("{}".utf8), as: UTF8.self)
                done.call(withArguments: [
                    status, HTTPURLResponse.localizedString(forStatusCode: status), headersJSON,
                    Self.arrayBuffer(data ?? Data(), in: context), NSNull(),
                ])
            })
        }
        task.delegate = NoRedirects.shared
        tasks[id] = task
        task.resume()
    }


    private func timer(after ms: Double, run: JSValue) -> Int {
        let id = nextId
        nextId += 1
        let job = EngineQueueOnly(run)
        let owner = EngineQueueOnly(self)
        let item = answering {
            owner.value.timers.removeValue(forKey: id)
            job.value.call(withArguments: [])
        }
        timers[id] = item
        queue.asyncAfter(deadline: .now() + max(0, ms) / 1000, execute: item)
        return id
    }


    func stamp() -> Int {
        stamps += 1
        return stamps
    }

    private func cloudNatives() -> [String: Any] {
        let owner = EngineQueueOnly(self)
        let accessToken: @convention(block) (String, Bool, JSValue) -> Void = { provider, force, done in
            let answer = EngineQueueOnly(done)
            let natives = owner.value
            natives.token(from: natives.quarantined ? nil : natives.cloud, provider: provider, force: force) { result in
                switch result {
                // The sentinel, never the token.
                case .token: answer.value.call(withArguments: [EngineHTTP.sentinelPrefix + provider, NSNull(), false])
                case .failed(let why, let cause): answer.value.call(withArguments: [NSNull(), why, cause == .signIn, cause.rawValue])
                }
            }
        }
        let phoneRead: @convention(block) () -> String = {
            do {
                let text = try owner.value.phone?.read()
                return Self.json(["text": text.map { $0 as Any } ?? NSNull()])
            } catch {
                return Self.json(["error": error.localizedDescription])
            }
        }
        // "" means the write landed.
        let phoneWrite: @convention(block) (String) -> String = { text in
            do {
                guard let phone = owner.value.phone else { return "Not connected." }
                try phone.write(text)
                return ""
            } catch {
                return error.localizedDescription
            }
        }
        let phoneRemove: @convention(block) () -> Void = {
            owner.value.phone?.remove()
        }
        let pending: @convention(block) (String) -> Int = { op in
            guard let phone = owner.value.phone else { return 0 }
            // An optional second argument carries the erase with the marker.
            if op == "get", let exchange = JSContext.currentArguments()?.dropFirst().first as? JSValue, exchange.isObject {
                let write = exchange.objectForKeyedSubscript("write")
                let expected = exchange.objectForKeyedSubscript("expected")
                let saved = phone.pendingErase(write?.isString == true ? write?.toString() : nil,
                                               replacing: expected?.isString == true ? expected?.toString() : nil)
                exchange.setValue(saved, forProperty: "read")
            }
            return phone.pending(op)
        }
        // Deliver in order without blocking the engine's queue on the main thread.
        let notify: @convention(block) (String, String, Int) -> Void = { event, payload, session in
            guard let port = owner.value.cloud else { return }
            let news = HealthEngine.CloudNews(event, payload, order: owner.value.stamp())
            let gate = owner.value.gate
            DispatchQueue.main.async { if !gate.retired { port.notify(news, session: session) } }
        }
        return [
            "accessToken": accessToken, "phoneRead": phoneRead, "phoneWrite": phoneWrite,
            "phoneRemove": phoneRemove, "pending": pending, "notify": notify,
        ]
    }

    static func json(_ object: [String: Any]) -> String {
        let data = (try? JSONSerialization.data(withJSONObject: object)) ?? Data("{}".utf8)
        return String(decoding: data, as: UTF8.self)
    }


    static func arrayBuffer(_ data: Data, in context: JSContext) -> JSValue {
        let count = data.count
        let bytes = UnsafeMutableRawPointer.allocate(byteCount: max(count, 1), alignment: 16)
        data.copyBytes(to: bytes.assumingMemoryBound(to: UInt8.self), count: count)
        let buffer = JSObjectMakeArrayBufferWithBytesNoCopy(context.jsGlobalContextRef, bytes, count, { bytes, _ in bytes?.deallocate() }, nil, nil)
        return JSValue(jsValueRef: buffer, in: context)
    }

    static func data(_ value: JSValue) -> Data? {
        guard let context = value.context?.jsGlobalContextRef, value.isObject,
              JSValueGetTypedArrayType(context, value.jsValueRef, nil) == kJSTypedArrayTypeArrayBuffer,
              let object = JSValueToObject(context, value.jsValueRef, nil)
        else { return nil }
        let count = JSObjectGetArrayBufferByteLength(context, object, nil)
        guard count > 0, let bytes = JSObjectGetArrayBufferBytesPtr(context, object, nil) else { return Data() }
        return Data(bytes: bytes, count: count)
    }
}

/// Touch the value only on the engine's queue. The compiler cannot enforce this.
struct EngineQueueOnly<Value>: @unchecked Sendable {
    let value: Value
    init(_ value: Value) { self.value = value }
}
