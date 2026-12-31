package com.drstanfield.healthroadmap.record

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
import com.drstanfield.healthroadmap.engine.TokenAnswer
import com.drstanfield.healthroadmap.engine.TokenCause
import com.drstanfield.healthroadmap.engine.valueOrNull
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
import kotlinx.serialization.json.put

/** Only the store's turns step the connection. The engine thread never waits for one. */
internal class CloudConnection(
    private val box: Dropbox,
    private val scope: CoroutineScope,
    private val enqueue: (suspend () -> Unit) -> Unit,
    private val show: suspend (String) -> Unit,
    private val phone: suspend () -> Unit,
) : CloudPort {
    private val files = box.files
    val ports = EnginePorts(box.http, this, files)
    private lateinit var engine: EngineClient
    private lateinit var connection: CloudStep.Connection
    val session get() = if (::connection.isInitialized) connection.session else null
    val signIn get() = box.signIn.state
    val status = MutableSharedFlow<CloudStep.Status>(replay = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    private val refusals = Channel<String>(Channel.UNLIMITED)
    val refused = refusals.receiveAsFlow()

    override suspend fun accessToken(provider: String, force: Boolean): TokenAnswer {
        val link = files.link() as? Link.Connected
        if (provider != DropboxWeb.ID || link == null || link.provider != provider || link.account == null) return TokenAnswer.Failed(TokenCause.SIGN_IN)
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
        if (saved != null && (saved.provider != DropboxWeb.ID || saved.account == null)) return false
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
        return if (connection.effects.isEmpty()) box.signIn.begin() else null
    }

    private suspend fun returned(done: SignInState.Done) {
        if (box.signIn.state.value !== done) return
        val other = box.signIn.isAnotherAccount(done.signedIn)
        send("signInReturned", signed = done.signedIn) {
            put("key", connection.signInKey)
            put("provider", DropboxWeb.ID)
            put("otherAccount", other)
        }
        if (box.signIn.state.value === done) box.signIn.leave()
    }

    suspend fun prepareLocalChange(): Boolean = box.signIn.leave() && ::connection.isInitialized && connection.provider == null && files.link() == Link.None

    suspend fun visible() {
        if (!::connection.isInitialized) return
        if (session != null) engine.cloudVisible() else if (connection.provider != null) send("openStarted")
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

    fun replace(text: String, over: String) =
        if (connection.provider == null) box.file.replace(text, over) else files.replace(text, over)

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
        if (before?.firstConnect == true && !next.firstConnect) files.endFirstConnect()
        runEffects(next, signed, view)
        publishStatus()
    }

    private suspend fun runEffects(next: CloudStep.Connection, signed: SignedIn?, view: CloudRecordView?) {
        for (effect in next.effects) when (effect) {
            Effect.Keep -> if (box.signIn.keep(checkNotNull(signed), next.firstConnect) != Kept.YES) {
                keepFailed(problem(null))
                return
            }
            Effect.Unkeep -> files.clearLeftovers()
            Effect.ShowPhone -> phone()
            is Effect.ShowCloud -> show(Json.decodeFromJsonElement<CloudRecordView>(effect.view).record)
            is Effect.Open -> open(effect)
            is Effect.CloseSession -> scope.launch(start = CoroutineStart.UNDISPATCHED) { engine.cloudClose() }
            is Effect.Refuse -> refusals.trySend(effect.message)
            is Effect.Remember -> box.file.keep(SyncFile.HISTORY, effect.provider)
            Effect.Cancel -> Unit
        }
        if (view != null && next.session == view.session && next.effects.none { it is Effect.ShowCloud }) show(view.record)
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
            val result = engine.cloudOpen(provider, effect)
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
