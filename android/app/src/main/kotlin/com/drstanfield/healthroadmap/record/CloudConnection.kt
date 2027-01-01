package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.bridge.CloudEraseAnswer
import com.drstanfield.healthroadmap.bridge.CloudFlushAnswer
import com.drstanfield.healthroadmap.bridge.CloudReason
import com.drstanfield.healthroadmap.bridge.CloudRecordView
import com.drstanfield.healthroadmap.bridge.CloudStep
import com.drstanfield.healthroadmap.bridge.CloudStepEffect as Effect
import com.drstanfield.healthroadmap.bridge.EngineFailure
import com.drstanfield.healthroadmap.cloud.Dropbox
import com.drstanfield.healthroadmap.cloud.DropboxWeb
import com.drstanfield.healthroadmap.cloud.SignInState
import com.drstanfield.healthroadmap.cloud.SignedIn
import com.drstanfield.healthroadmap.engine.CloudPort
import com.drstanfield.healthroadmap.engine.DoorAnswer
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.engine.EnginePorts
import com.drstanfield.healthroadmap.engine.EngineResult
import com.drstanfield.healthroadmap.engine.HttpReply
import com.drstanfield.healthroadmap.engine.HttpSender
import com.drstanfield.healthroadmap.engine.TokenAnswer
import com.drstanfield.healthroadmap.engine.TokenCause
import com.drstanfield.healthroadmap.engine.valueOrNull
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

/** Only the store's turns step the connection. The engine thread never waits for one. */
internal class CloudConnection(
    private val box: Dropbox,
    private val scope: CoroutineScope,
    private val enqueue: (suspend () -> Unit) -> Unit,
    private val show: suspend (CloudRecordView, ChatStep) -> Cleanup,
    private val retryCleanup: suspend (OpenRecord) -> Cleanup,
    private val phone: suspend () -> Unit,
) : CloudPort {
    private val files = box.files
    private val sender = HttpSender { request ->
        if (request.url.endsWith("/download")) {
            val path = runCatching {
                val arg = request.headers.getValue("dropbox-api-arg")
                Json.parseToJsonElement(arg).jsonObject.getValue("path").jsonPrimitive.content
            }.getOrNull()
            if (path == null || !files.allowsDownload(path)) return@HttpSender HttpReply.Unreached(-1008)
        }
        box.http.send(request)
    }
    val ports = EnginePorts(sender, this, files)
    private lateinit var engine: EngineClient
    private lateinit var connection: CloudStep.Connection
    private var launchDraft: LaunchDraft = LaunchDraft.Waiting
    fun accepts(seen: Seen, record: OpenRecord) = session == record.session && launchDraft.accepts(seen, record)

    val session get() = if (::connection.isInitialized) connection.session else null
    val signIn get() = box.signIn.state
    val status = MutableSharedFlow<CloudStep.Status>(replay = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    private val refusals = Channel<String>(Channel.UNLIMITED)
    val refused = refusals.receiveAsFlow()

    override suspend fun accessToken(provider: String, force: Boolean): TokenAnswer {
        val link = files.link() as? Link.Connected
        if (provider != DropboxWeb.ID || link == null || link.provider != provider || link.account == null || !files.ownsErase(link)) return TokenAnswer.Failed(TokenCause.SIGN_IN)
        return box.tokens.accessToken(force)
    }

    override fun notify(event: String, payload: String, session: Int) {
        val order = engine.entryOrder
        enqueue {
            if (event != "changed" || order >= engine.lastEditOrder) news(event, payload, session)
        }
    }

    private suspend fun news(event: String, payload: String, session: Int) {
        val news = buildJsonObject {
            when (event) {
                "changed" -> put("view", Json.parseToJsonElement(payload))
                "failed" -> put("problem", Json.parseToJsonElement(payload))
            }
            put("kind", if (event == "synced" && payload == "read") "syncedRead" else event)
        }
        send("news") {
            put("session", session)
            put("news", news)
            put("at", System.currentTimeMillis())
        }
    }

    suspend fun start(client: EngineClient): Boolean {
        if (::connection.isInitialized) return true
        engine = client
        val link = files.link()
        if (link == Link.DidNotLoad) return false
        if (link == Link.None) files.clearLeftovers()
        val saved = link as? Link.Connected
        if (saved != null && (saved.provider != DropboxWeb.ID || saved.account == null || !files.ownsErase(saved))) return false
        send("launched") {
            put("provider", saved?.provider)
            put("firstConnect", saved?.firstConnect == true)
        }
        scope.launch {
            box.signIn.state.collect { if (it is SignInState.Done) enqueue { returned(it) } }
        }
        return true
    }

    suspend fun begin(): String? {
        send("signInStarted") { put("provider", DropboxWeb.ID) }
        return if (connection.effects.isEmpty()) box.signIn.begin(connection.signInKey) else null
    }

    private suspend fun returned(done: SignInState.Done) {
        if (box.signIn.state.value !== done) return
        val other = box.signIn.isAnotherAccount(done.signedIn)
        send("signInReturned", signed = done.signedIn) {
            put("key", done.key)
            put("provider", DropboxWeb.ID)
            put("otherAccount", other)
        }
        if (box.signIn.state.value === done) box.signIn.leave()
    }

    suspend fun erase(before: OpenRecord): EraseOutcome {
        val current = session ?: return CloudErase.Unreachable
        val file = box.file
        if (!box.signIn.leave() || before.session != current || files.link() !is Link.Connected ||
            !prepareErase(before) || !file.look(EraseLook.Begin)) return EraseOutcome.NotSaved
        val history = (file.chatOnDisk() as? RecordResult.Record)?.text
        val result = engine.cloudErase(history)
        val outcome = result?.let { finishErase(it) } ?: CloudErase.Unknown
        send("eraseEnded") {
            put("session", current)
            put("at", System.currentTimeMillis())
            put("outcome", buildJsonObject {
                if (result?.success == true) put("kind", "done") else {
                    put("kind", "failed")
                    put("problem", problem(null))
                }
            })
        }
        return outcome
    }

    private suspend fun prepareErase(before: OpenRecord): Boolean = when (box.file.watch()) {
        EraseWatch.Unseen -> false
        is EraseWatch.Counted -> true
        is EraseWatch.Checking -> retryCleanup(before) == Cleanup.Done
    }

    private suspend fun finishErase(result: CloudEraseAnswer): CloudErase {
        if (!result.erased) {
            box.file.look(EraseLook.Refused)
            return result.outcome(false)
        }
        val view = result.view ?: return CloudErase.Unknown
        val cleanup = show(view, if (result.chatErased == true) ChatStep.Written else ChatStep.Check)
        if (!box.file.holdsErase(view.record) || cleanup == Cleanup.Unconfirmed) {
            return CloudErase.Landed("incomplete/erase", result.warning)
        }
        return result.outcome(cleanup == Cleanup.Done)
    }

    suspend fun prepareLocalChange(): Boolean = box.signIn.leave() && ::connection.isInitialized && connection.provider == null && files.link() == Link.None

    suspend fun visible() {
        if (!::connection.isInitialized) return
        if (session != null) engine.cloudVisible() else if (connection.provider != null) send("openStarted")
    }

    suspend fun retryDrawing() {
        if (session == null) return
        keepFailed(problem(null))
        visible()
    }

    suspend fun disconnect(question: Disconnect.Question?, readable: suspend (String) -> Boolean): Disconnect {
        if (connection.provider == null || box.file.checking()) return Disconnect.Failed
        val failed = CloudStep.Outcome("failed", false)
        return engine.disconnect(connection.signInKey, question) leave@{
            if (!box.signIn.leave()) return@leave failed
            send("disconnectStarted")
            val closing = connection.attempt
            val answer = try {
                copyDown(readable)
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                failed
            }
            if (answer.outcome == "done") {
                send("disconnectEnded") {
                    put("attempt", closing)
                    put("close", if (answer.copied) "copied" else "closed")
                }
                phone()
            } else {
                send("closeFailed") { put("attempt", closing) }
                visible()
            }
            answer
        }
    }

    private suspend fun copyDown(readable: suspend (String) -> Boolean): CloudStep.Outcome {
        lateinit var answer: CloudStep.Outcome
        val checked = files.copyDown {
            val close = (engine.cloudClose(copyDown = true).valueOrNull() as? DoorAnswer.Text)?.text
            val check = buildJsonObject {
                put("ask", "afterClose")
                put("close", close)
                put("forSwitch", false)
            }
            answer = engine.cloudStep(check.toString()) as CloudStep.Outcome
            answer.outcome == "done"
        }
        if (checked != null && readable(checked.text) && synchronized(box.tokens) { files.disconnect(checked) }) return answer
        return CloudStep.Outcome("failed", false)
    }

    suspend fun flushUpload() {
        engine.cloudFlush()
        publishStatus()
    }

    suspend fun syncNow() {
        val current = session ?: return visible()
        send("syncStarted")
        scope.launch {
            val flush = engine.cloudFlush()
            val refresh = engine.cloudRefresh()
            val saved = (flush.valueOrNull() as? DoorAnswer.Text)?.text
            val failure = refresh as? EngineResult.Failure ?: flush as? EngineResult.Failure
            val outcome = buildJsonObject {
                if (refresh.valueOrNull() == null || saved == null) {
                    put("kind", "failed")
                    put("problem", problem(failure?.failure as? EngineFailure.Cloud))
                } else put("kind", if (saved == CloudFlushAnswer.SAVED.value) "done" else "waiting")
            }
            enqueue {
                send("syncEnded") {
                    put("session", current)
                    put("outcome", outcome)
                    put("at", System.currentTimeMillis())
                }
            }
        }
    }

    suspend fun hidden() {
        if (session != null) {
            engine.cloudHidden()
            scope.launch { engine.cloudFlush() }
        }
    }

    fun create(text: String) = if (connection.provider == null) box.file.create(text) else files.replace(text, null)

    /** `commit` holds the phone's own write alone. A connected record is refused by its session instead. */
    fun replace(text: String, over: String, commit: (() -> Unit) -> Unit) =
        if (connection.provider == null) box.file.replace(text, over, commit) else files.replace(text, over)

    suspend fun edited() {
        if (connection.provider != null) send("edited")
    }

    private suspend fun send(type: String, signed: SignedIn? = null, view: CloudRecordView? = null, fields: JsonObjectBuilder.() -> Unit = {}) {
        val before = if (::connection.isInitialized) connection else null
        val ask = buildJsonObject {
            put("ask", "connection")
            before?.let { put("state", it.state) }
            put("event", buildJsonObject { put("type", type); fields() })
        }
        val next = engine.cloudStep(ask.toString()) as CloudStep.Connection
        connection = next
        launchDraft = when {
            next.provider == null || next.firstConnect || type == "disconnectStarted" -> transition(launchDraft, LaunchEvent.End)
            else -> next.session?.let { transition(launchDraft, LaunchEvent.Opened(it)) } ?: launchDraft
        }
        if (before?.firstConnect == true && !next.firstConnect) files.endFirstConnect()
        runEffects(next, signed, view)
        publishStatus()
    }

    private suspend fun runEffects(next: CloudStep.Connection, signed: SignedIn?, view: CloudRecordView?) {
        for (effect in next.effects) when (effect) {
            Effect.Keep -> if (!keep(checkNotNull(signed), next.firstConnect)) {
                keepFailed(problem(null))
                box.signIn.notKept()
                return
            }
            Effect.Unkeep -> files.clearLeftovers()
            Effect.ShowPhone -> phone()
            is Effect.ShowCloud -> show(Json.decodeFromJsonElement<CloudRecordView>(effect.view), ChatStep.Check)
            is Effect.Open -> open(effect)
            is Effect.CloseSession -> engine.cloudClose()
            is Effect.Refuse -> refusals.trySend(effect.message)
            is Effect.Remember -> box.file.keep(SyncFile.HISTORY, effect.provider)
            Effect.Cancel -> if (signed != null) box.signIn.notKept()
        }
        if (view != null && next.session == view.session && next.effects.none { it is Effect.ShowCloud }) show(view, ChatStep.Check)
    }

    private suspend fun keep(signed: SignedIn, firstConnect: Boolean): Boolean {
        if (firstConnect && box.file.read() == RecordResult.Absent && !box.file.beginFirstRun()) return false
        return box.signIn.keep(signed, firstConnect) == Kept.YES
    }

    private suspend fun publishStatus() {
        val query = buildJsonObject {
            put("ask", "status")
            put("state", connection.state)
            put("pending", files.pending("get") > 0)
        }
        status.emit(engine.cloudStep(query.toString()) as CloudStep.Status)
    }

    private fun open(effect: Effect.Open) {
        val provider = checkNotNull(connection.provider)
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            val rule = if (box.file.read(SyncFile.HISTORY) == RecordResult.Absent) "never-erased" else "same-record"
            val result = engine.cloudOpen(provider, effect, rule)
            enqueue {
                if (connection.attempt != effect.attempt) return@enqueue
                val view = result.valueOrNull()
                if (view != null) send("opened", view = view) {
                    put("attempt", effect.attempt)
                    put("session", view.session)
                    put("at", System.currentTimeMillis())
                } else failed((result as? EngineResult.Failure)?.failure as? EngineFailure.Cloud)
            }
        }
    }

    private suspend fun failed(error: EngineFailure.Cloud?) {
        if (error?.reason == CloudReason.DIFFERENT_RECORD) {
            box.file.drop(SyncFile.PROVIDER)
            keepFailed(problem(error))
            refusals.trySend(error.message)
        } else send("openFailed") {
            put("attempt", connection.attempt)
            put("problem", problem(error))
        }
    }

    private fun problem(error: EngineFailure.Cloud?) = buildJsonObject {
        put("kind", (error?.reason ?: CloudReason.UNREACHABLE).value)
        error?.let { put("detail", it.message) }
    }

    private suspend fun keepFailed(problem: JsonObject) {
        send("keepFailed") {
            put("attempt", connection.attempt)
            put("problem", problem)
            put("onFile", files.link() != Link.None)
        }
    }
}
