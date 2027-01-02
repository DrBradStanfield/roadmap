package com.drstanfield.healthroadmap.record

import java.net.URLEncoder
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.withTimeoutOrNull
import com.drstanfield.healthroadmap.chat.EDUCATION
import com.drstanfield.healthroadmap.engine.HttpRequest
import com.drstanfield.healthroadmap.bridge.CloudEraseAnswer
import com.drstanfield.healthroadmap.bridge.CloudFlushAnswer
import com.drstanfield.healthroadmap.bridge.CloudReason
import com.drstanfield.healthroadmap.bridge.CloudRecordView
import com.drstanfield.healthroadmap.bridge.CloudStep
import com.drstanfield.healthroadmap.bridge.CloudStepEffect as Effect
import com.drstanfield.healthroadmap.bridge.EngineFailure
import com.drstanfield.healthroadmap.cloud.DriveSignIn
import com.drstanfield.healthroadmap.cloud.CloudGrant
import com.drstanfield.healthroadmap.cloud.CloudProviders
import com.drstanfield.healthroadmap.cloud.SignInState
import com.drstanfield.healthroadmap.engine.CloudPort
import com.drstanfield.healthroadmap.engine.DoorAnswer
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.engine.EnginePorts
import com.drstanfield.healthroadmap.reminders.ReminderEvent
import com.drstanfield.healthroadmap.engine.EngineResult
import com.drstanfield.healthroadmap.engine.HttpReply
import com.drstanfield.healthroadmap.engine.HttpSender
import com.drstanfield.healthroadmap.engine.InboxCloud
import com.drstanfield.healthroadmap.engine.InboxEvent
import com.drstanfield.healthroadmap.engine.InboxFence
import com.drstanfield.healthroadmap.engine.InboxScope
import com.drstanfield.healthroadmap.engine.InboxReader
import com.drstanfield.healthroadmap.engine.InboxSetup
import com.drstanfield.healthroadmap.engine.allowedDownload
import com.drstanfield.healthroadmap.engine.TokenAnswer
import com.drstanfield.healthroadmap.engine.TokenCause
import com.drstanfield.healthroadmap.engine.valueOrNull
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put

private const val HEALTH_DAYS = "apple-health.json"
private const val EMAIL_MILLIS = 10_000L

/** The server's own limits (app-reminder-cancel.server.ts). The tokens come from a cloud file. */
private const val MAX_EMAILS = 8
private const val MAX_TOKEN = 256

/** Only the store's turns step the connection. The engine thread never waits for one. */
internal class CloudConnection(
    private val providers: CloudProviders,
    private val eraser: Eraser,
    private val scope: CoroutineScope,
    private val enqueue: (suspend () -> Unit) -> Unit,
    private val show: suspend (CloudRecordView, ChatStep) -> Cleanup,
    private val retryCleanup: suspend (OpenRecord) -> Cleanup,
    private val phone: suspend () -> Unit,
    reader: InboxReader?,
    private val remind: suspend (ReminderEvent) -> Unit,
) : CloudPort, InboxCloud {
    class Status(val provider: String?, val answer: CloudStep.Status, val hint: String?, val earlier: String?)
    private class Returned(val grant: CloudGrant, val done: SignInState.Done)

    private val files = providers.files
    private val file = providers.file
    private val grants = providers.grants
    override val inbox = reader?.let { InboxFence(::countedScope, ::inboxScope) }
    var checkInbox: (() -> Unit)? = null
    var publishInbox: (com.drstanfield.healthroadmap.bridge.InboxAnswer?) -> Unit = {}
    override val inboxSetup by lazy {
        if (reader == null || !launchClean) null
        else InboxSetup(file.inbox, checkNotNull(inbox), ::inboxAccount, file::labsAgreed, reader) { publishInbox(it) }
    }

    internal val launchClean by lazy {
        val clean = file.inbox.cleanUp(erase = false)
        val finished = files.clearLeftovers()
        clean && finished
    }

    private fun inboxAccount(): String? {
        val link = files.link() as? Link.Connected ?: return null
        if (link.provider != "dropbox" || !files.canUse(link)) return null
        return link.account?.takeIf { it.isNotBlank() }
    }

    internal fun inboxScope() = countedScope()?.takeIf { eraser.accepts(it.generation) && !file.inbox.owesOff() }

    internal fun countedScope(): InboxScope? {
        if (!launchClean) return null
        val at = eraser.generation.value
        val session = this.session ?: return null
        val account = inboxAccount() ?: return null
        val count = runCatching { file.watch() }.getOrNull() as? EraseWatch.Counted ?: return null
        return InboxScope(session, account, at, count.identity)
    }

    private var notified: CloudRecordView? = null

    @Synchronized
    fun inboxView(queued: CloudRecordView) {
        val view = notified?.takeIf { it.session == queued.session } ?: queued
        val fence = inbox ?: return
        if (view.session != session) return
        val current = countedScope()
        if (current == null || current.session != view.session || current.erase != view.erase) return fence.send(InboxEvent.End)
        val setting = runCatching { Json.parseToJsonElement(view.record).jsonObject.getValue("profile").jsonObject["inbox"] }
            .getOrElse { return fence.send(InboxEvent.End) }
        fence.send(InboxEvent.View(current, setting))
    }

    private val sender = HttpSender { request ->
        val allowed = if (request.url.endsWith("/download")) request.allowedDownload(files::allowsDownload)
            else request.ticket?.live() != false
        if (!allowed) return@HttpSender HttpReply.Unreached(-1008)
        providers.http.send(request)
    }
    val ports = EnginePorts(sender, this, files)
    private lateinit var engine: EngineClient
    @Volatile private lateinit var connection: CloudStep.Connection
    val snapshot get() = if (::connection.isInitialized) connection else null
    private var launchDraft: LaunchDraft = LaunchDraft.Waiting
    fun accepts(seen: Seen, record: OpenRecord) = session == record.session && launchDraft.accepts(seen, record)

    val session get() = snapshot?.session
    val drive = grants.values.filterIsInstance<DriveSignIn>().singleOrNull()
    val signIns = grants.mapValues { it.value.state }
    val status = MutableSharedFlow<Status>(replay = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    private val refusals = Channel<String>(Channel.UNLIMITED)
    val refused = refusals.receiveAsFlow()

    override suspend fun accessToken(provider: String, force: Boolean): TokenAnswer {
        val link = files.link() as? Link.Connected
        if (link == null || link.provider != provider || !files.canUse(link)) return TokenAnswer.Failed(TokenCause.SIGN_IN)
        return grants[provider]?.accessToken(force) ?: TokenAnswer.Failed(TokenCause.SIGN_IN)
    }

    @Synchronized
    private fun changed(payload: String, session: Long) {
        val fence = inbox ?: return
        if (session != this.session) return
        val view = runCatching { Json.decodeFromString<CloudRecordView>(payload) }.getOrNull()
        notified = view?.takeIf { it.session == session }
        if (view == null || view.session != session) return fence.send(InboxEvent.End)
        inboxView(view)
    }

    override fun notify(event: String, payload: String, session: Int) {
        if (event == "changed") changed(payload, session.toLong())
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
        val current = this.session == session.toLong()
        val problem = news["problem"] as? JsonObject
        val last = status.replayCache.lastOrNull()?.answer
        val opening = problem?.get("phase") == JsonPrimitive("open") && this.session == null &&
            (last?.status == "connecting" || (last?.problem as? JsonObject)?.incompatible() != null)
        when {
            (current || opening) && problem != null -> problem.incompatible()?.let { remind(it) }
            current && event == "synced" && payload == "read" -> remind(ReminderEvent.Compatible)
        }
        send("news") {
            put("session", session)
            put("news", news)
            put("at", System.currentTimeMillis())
        }
    }

    private fun JsonObject.incompatible(): ReminderEvent.Incompatible? {
        if (get("kind") != JsonPrimitive(CloudReason.TOO_NEW.value)) return null
        val count = (get("eraseEpoch") as? JsonPrimitive)?.takeUnless { it.isString }?.longOrNull
        return ReminderEvent.Incompatible(count)
    }

    suspend fun start(client: EngineClient): Boolean {
        if (::connection.isInitialized) return true
        engine = client
        val link = files.link()
        if (link == Link.DidNotLoad) return false
        val saved = link as? Link.Connected
        if (saved != null && (saved.provider !in grants || !files.canUse(saved))) return false
        launched(saved)
        for (grant in grants.values) scope.launch {
            grant.state.collect { if (it is SignInState.Done) enqueue { returned(grant, it) } }
        }
        return true
    }

    private suspend fun launched(saved: Link.Connected?) = send("launched") {
        put("provider", saved?.provider)
        put("firstConnect", saved?.firstConnect == true)
    }

    suspend fun begin(provider: String): (suspend () -> String?)? {
        val grant = grants[provider] ?: return null
        send("signInStarted") { put("provider", provider) }
        if (connection.effects.isNotEmpty() || !providers.leave(except = provider)) return null
        return grant.prepare(connection.signInKey)
    }

    private suspend fun returned(grant: CloudGrant, done: SignInState.Done) {
        val provider = grant.provider
        if (grant.state.value !== done) return
        val other = grant.isAnotherAccount(done.signedIn)
        send("signInReturned", returned = Returned(grant, done)) {
            put("key", done.key)
            put("provider", provider)
            put("otherAccount", other)
        }
        if (grant.state.value === done) grant.leave()
    }

    suspend fun erase(before: OpenRecord): EraseOutcome {
        val current = session ?: return CloudErase.Unreachable
        val link = files.link() as? Link.Connected ?: return EraseOutcome.NotSaved
        if (!providers.leave() || before.session != current || link.provider != connection.provider || !files.canUse(link) ||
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

    private suspend fun prepareErase(before: OpenRecord): Boolean = when (file.watch()) {
        EraseWatch.Unseen -> false
        is EraseWatch.Counted -> true
        is EraseWatch.Checking, is EraseWatch.ChatPending -> retryCleanup(before) == Cleanup.Done
    }

    private suspend fun finishErase(result: CloudEraseAnswer): CloudErase = coroutineScope {
        if (!result.erased) {
            file.look(EraseLook.Refused)
            return@coroutineScope result.outcome(false)
        }
        // The phone clears itself meanwhile, so a stop during the wait leaves nothing half deleted.
        val emails = async { stopEmails(result.cancel.orEmpty()) }
        val cleared = providers.clearExcept(connection.provider)
        val view = result.view
        val cleanup = view?.let {
            synchronized(this@CloudConnection) { notified = null }
            show(it, if (result.chatErased == true) ChatStep.Written else ChatStep.Check)
        }
        val stopped = emails.await()
        // Last, so a stop here costs nothing else (US-81 AC6).
        val days = if (result.success) files.downloading(HEALTH_DAYS) { engine.emptyHealthDays() } else ""
        val notes = result.notes(stopped, days)
        when {
            view == null -> CloudErase.Unknown
            !cleared || !file.holdsErase(view.record) || cleanup == Cleanup.Unconfirmed ->
                CloudErase.Landed("incomplete/erase", result.warning(days), notes)
            else -> result.outcome(cleanup == Cleanup.Done, days, notes)
        }
    }

    /** The address each reminder email carries. The token is the only proof it asks for. Never logged. */
    private suspend fun stopEmails(tokens: List<String>): Boolean = withTimeoutOrNull(EMAIL_MILLIS) {
        val sent = tokens.filter { it.length <= MAX_TOKEN }.take(MAX_EMAILS)
        sent.map { token ->
            async {
                val url = "$EDUCATION/reminders-v2/unsubscribe?token=" + URLEncoder.encode(token, "UTF-8")
                val reply = providers.http.send(HttpRequest("POST", url, emptyMap(), ByteArray(0)))
                reply is HttpReply.Answered && reply.status == 200
            }
        }.awaitAll().all { it } && sent.size == tokens.size
    } ?: false

    suspend fun prepareLocalChange(): Boolean = providers.leave() && ::connection.isInitialized &&
        connection.provider == null && files.link() == Link.None && providers.clearExcept()

    suspend fun online() {
        if (session != null) engine.cloudOnline() else visible()
    }

    suspend fun visible() {
        if (!::connection.isInitialized) return
        if (session != null) engine.cloudVisible() else if (connection.provider != null) send("openStarted")
    }

    suspend fun retryDrawing() {
        if (session == null) return
        keepFailed(problem(null))
        visible()
    }

    suspend fun leaveRecovery(question: Disconnect.Question?): Disconnect {
        val saved = files.link() as? Link.Connected ?: return Disconnect.Failed
        if (!connection.firstConnect || !saved.firstConnect || saved.provider != connection.provider ||
            session != null || status.replayCache.lastOrNull()?.answer?.status != "problem"
        ) return Disconnect.Failed
        if (file.read(SyncFile.PENDING) != RecordResult.Absent || file.checking() || file.chatErasePending()) return Disconnect.Failed
        return engine.disconnect(saved.provider, connection.signInKey, question) leave@{ held ->
            val failed = CloudStep.Outcome("failed", false)
            if (held != "none" || !providers.leave()) return@leave failed
            val close = (engine.cloudClose().valueOrNull() as? DoorAnswer.Text)?.text
            val answer = afterClose(close)
            if (close != "none" || answer.outcome != "done" || !files.leaveRecovery(saved)) return@leave failed
            attempt { send("disconnectStarted") }
            disconnected(answer)
            answer
        }
    }

    suspend fun disconnect(question: Disconnect.Question?, readable: suspend (String) -> Boolean): Disconnect {
        val provider = connection.provider ?: return Disconnect.Failed
        if (file.checking()) return Disconnect.Failed
        val failed = CloudStep.Outcome("failed", false)
        return engine.disconnect(provider, connection.signInKey, question) leave@{
            if (!connection.firstConnect && file.read(SyncFile.FIRST_CONNECT) != RecordResult.Absent &&
                !file.remember(provider)
            ) return@leave failed
            if (!providers.leave()) return@leave failed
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
                disconnected(answer)
            } else {
                send("closeFailed") { put("attempt", closing) }
                visible()
                if (files.link() == Link.None) remind(ReminderEvent.Compatible)
            }
            answer
        }
    }

    private suspend fun disconnected(answer: CloudStep.Outcome) {
        attempt { providers.clearExcept() }
        val ended = attempt {
            send("disconnectEnded") {
                put("attempt", connection.attempt)
                put("close", if (answer.copied) "copied" else "closed")
            }
        }
        if (connection.provider != null) attempt { launched(null) }
        else if (ended == null) attempt { publishStatus() }
        attempt { phone() }
        attempt { remind(ReminderEvent.Compatible) }
    }

    private suspend fun copyDown(readable: suspend (String) -> Boolean): CloudStep.Outcome {
        lateinit var answer: CloudStep.Outcome
        val checked = files.copyDown {
            val close = (engine.cloudClose(copyDown = true).valueOrNull() as? DoorAnswer.Text)?.text
            answer = afterClose(close)
            answer.outcome == "done"
        }
        if (checked != null && readable(checked.text) && files.disconnect(checked)) {
            return answer
        }
        return CloudStep.Outcome("failed", false)
    }

    private suspend fun afterClose(close: String?): CloudStep.Outcome {
        val check = buildJsonObject {
            put("ask", "afterClose")
            put("close", close)
            put("forSwitch", false)
        }
        return engine.cloudStep(check.toString()) as CloudStep.Outcome
    }

    suspend fun flushUpload() {
        engine.cloudFlush()
        publishStatus()
    }

    suspend fun syncNow(): Job? {
        val current = session ?: run {
            visible()
            return null
        }
        send("syncStarted")
        return scope.launch {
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

    fun create(text: String) = if (connection.provider == null) file.create(text) else files.replace(text, null)

    /** `commit` holds the phone's own write alone. A connected record is refused by its session instead. */
    fun replace(text: String, over: String, commit: (() -> Unit) -> Unit) =
        if (connection.provider == null) file.replace(text, over, commit) else files.replace(text, over)

    suspend fun edited() {
        if (snapshot?.provider == null || attempt { send("edited") } != null) return
        // An open session has already queued the edit. An opening one may still return an older record.
        attempt { if (session == null) keepFailed(problem(null)) else publishStatus() }
    }

    private suspend fun send(type: String, returned: Returned? = null, view: CloudRecordView? = null, fields: JsonObjectBuilder.() -> Unit = {}) {
        val before = if (::connection.isInitialized) connection else null
        val ask = buildJsonObject {
            put("ask", "connection")
            if (type != "launched") before?.let { put("state", it.state) }
            put("event", buildJsonObject { put("type", type); fields() })
        }
        val next = engine.cloudStep(ask.toString()) as CloudStep.Connection
        synchronized(this) {
            if (before?.session != next.session) notified = null
            if (before?.session != next.session || type == "disconnectStarted") inbox?.send(InboxEvent.End)
            connection = next
        }
        launchDraft = when {
            next.provider == null || next.firstConnect || type == "disconnectStarted" -> transition(launchDraft, LaunchEvent.End)
            else -> next.session?.let { transition(launchDraft, LaunchEvent.Opened(it)) } ?: launchDraft
        }
        // A first open that landed while the person was editing has joined the two copies too.
        if (before?.firstConnect == true && !next.firstConnect) next.provider?.let(file::remember)
        runEffects(next, returned, view)
        if (type == "opened" && view != null) {
            inboxView(view)
            if (next.session == view.session) checkInbox?.invoke()
        }
        val answer = publishStatus()
        if (type == "opened" && view != null && next.session == view.session) {
            val problem = answer.problem as? JsonObject
            remind(problem?.incompatible() ?: ReminderEvent.Compatible)
        }
    }

    private suspend fun runEffects(next: CloudStep.Connection, returned: Returned?, view: CloudRecordView?) {
        for (effect in next.effects) when (effect) {
            Effect.Keep -> if (!keep(checkNotNull(returned), next.firstConnect)) {
                keepFailed(problem(null))
                returned.grant.notKept()
                return
            }
            Effect.Unkeep -> {
                providers.clearExcept()
                files.clearLeftovers()
            }
            Effect.ShowPhone -> phone()
            is Effect.ShowCloud -> show(Json.decodeFromJsonElement<CloudRecordView>(effect.view), ChatStep.Check)
            is Effect.Open -> open(effect)
            is Effect.CloseSession -> engine.cloudClose()
            is Effect.Refuse -> refusals.trySend(effect.message)
            is Effect.Remember -> file.remember(effect.provider)
            Effect.Cancel -> returned?.grant?.notKept()
        }
        if (view != null && next.session == view.session && next.effects.none { it is Effect.ShowCloud }) show(view, ChatStep.Check)
    }

    private suspend fun keep(returned: Returned, firstConnect: Boolean): Boolean {
        val grant = returned.grant
        if (!providers.clearExcept(grant.provider)) return false
        if (firstConnect && file.read() == RecordResult.Absent && !file.beginFirstRun()) return false
        return grant.keep(returned.done.signedIn, firstConnect) == Kept.YES
    }

    internal suspend fun publishStatus(): CloudStep.Status {
        val query = buildJsonObject {
            put("ask", "status")
            put("state", connection.state)
            put("pending", files.pending("get") > 0)
        }
        val hint = drive?.takeIf { it.provider == connection.provider }?.hint
        val earlier = if (connection.provider == null) (file.read(SyncFile.HISTORY) as? RecordResult.Record)?.text else null
        val answer = engine.cloudStep(query.toString()) as CloudStep.Status
        status.emit(Status(connection.provider, answer, hint, earlier?.takeIf { it in grants }))
        return answer
    }

    private fun open(effect: Effect.Open) {
        val provider = checkNotNull(connection.provider)
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            val rule = if (file.read(SyncFile.HISTORY) == RecordResult.Absent) "never-erased" else "same-record"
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
            file.drop(SyncFile.PROVIDER)
            if (files.link() == Link.None) remind(ReminderEvent.Compatible)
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
