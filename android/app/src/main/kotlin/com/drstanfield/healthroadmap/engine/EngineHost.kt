package com.drstanfield.healthroadmap.engine

import android.content.res.AssetManager
import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.binding.define
import com.drstanfield.healthroadmap.bridge.DoorKind
import com.drstanfield.healthroadmap.bridge.EngineBridge
import com.drstanfield.healthroadmap.bridge.EngineDoor
import com.drstanfield.healthroadmap.engineupdates.checkInterval
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.job
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

private typealias DoorResult = EngineResult<DoorAnswer>

/** One JavaScript context on one thread. Every entry drains the promise jobs it made before the next begins. */
class EngineHost private constructor(private val executor: ScheduledExecutorService, ports: EnginePorts) : AutoCloseable {
    private val dispatcher = executor.asCoroutineDispatcher()
    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private val quickJs = QuickJs.create(dispatcher).apply {
        memoryLimit = HEAP_BYTES
        maxStackSize = JS_STACK_BYTES
    }
    private val natives = EngineNatives(ports, scope) { id, args -> entry.withLock { enter("callBack", listOf(id) + args) } }
    private val entry = Mutex()
    internal var inbox: InboxPort? = null
        private set

    internal var updateInterval = checkInterval(null)
        private set

    lateinit var version: String
        private set

    // Touched on the engine's thread only.
    private val arguments = mutableMapOf<Long, List<Any?>>()
    private val readers = mutableMapOf<Long, (String) -> ByteArray?>()
    private val waiting = mutableMapOf<Long, (DoorResult) -> Unit>()
    private var unanswered: Long? = null
    private var lastId = 0L
    internal val entryOrder get() = lastId

    /** Cancelling the caller stops the wait, never the door: an edit under way always finishes. */
    suspend fun call(door: EngineDoor, args: List<Any?>, original: ((String) -> ByteArray?)? = null): DoorResult =
        submit<DoorResult>(EngineResult.Broken("the engine is closed")) { result ->
            if (door.kind == DoorKind.SETTLE) settle(door, args, result)
            else start(door, args, original) { result.complete(it) }
        }

    internal suspend fun inboxRun(request: String, stop: Boolean = false, current: () -> Boolean = { true }): InboxDelivery? {
        val port = inbox ?: return null
        return submit<InboxDelivery?>(null) { result ->
            if (!current()) {
                result.complete(null)
                return@submit
            }
            start(EngineDoor.INBOX_RUN_JSON, listOf(request)) { result.complete(port.deliver(it)) }
            if (stop) port.hidden()
        }
    }

    private suspend fun <T> submit(failure: T, work: suspend (CompletableDeferred<T>) -> Unit): T {
        val result = CompletableDeferred<T>()
        val closed = scope.coroutineContext.job.invokeOnCompletion { result.complete(failure) }
        scope.launch { entry.withLock { work(result) } }
        return try {
            result.await()
        } finally {
            closed.dispose()
        }
    }

    private suspend fun start(
        door: EngineDoor, args: List<Any?>, original: ((String) -> ByteArray?)? = null, complete: (DoorResult) -> Unit,
    ) {
        val id = lastId + 1
        if (door == EngineDoor.UPLOAD_SAVE_JSON && original != null) readers[id] = original
        waiting[id] = complete
        unanswered = id
        val thrown = enter("call", listOf(door.wireName) + args)
        if (door == EngineDoor.CLOUD_HIDDEN) inbox?.hidden()
        if (thrown != null && unanswered == id) finish(id, EngineResult.Broken(thrown))
    }

    /** A settle door's work ends within its own entry, and settledJson hands the answer over once. */
    private suspend fun settle(door: EngineDoor, args: List<Any?>, result: CompletableDeferred<DoorResult>) {
        val started = CompletableDeferred<DoorResult>()
        start(door, args) { started.complete(it) }
        val outcome = started.await()
        if (outcome !is EngineResult.Answer) {
            result.complete(outcome)
            return
        }
        val held = CompletableDeferred<DoorResult>()
        start(EngineDoor.SETTLED_JSON, emptyList()) { held.complete(it) }
        result.complete(settled(held.await()))
    }

    private fun answer(id: Long, kind: String, payload: Any?) {
        unanswered = null
        when (kind) {
            "promised" -> Unit
            // A promise can finish in a later callback, after a refresh that its answer already includes.
            "text" -> finish(id, EngineResult.Answer(DoorAnswer.Text(payload as String, entryOrder)))
            "bytes" -> finish(id, EngineResult.Answer(DoorAnswer.Bytes(payload as ByteArray)))
            "failure" -> finish(id, failure(payload as String))
            "missing" -> finish(id, EngineResult.Missing(payload as String))
            else -> finish(id, EngineResult.Broken(payload.toString()))
        }
    }

    private fun finish(id: Long, result: DoorResult) {
        readers.remove(id)
        waiting.remove(id)?.invoke(result)
    }

    /** What was thrown past engine-host.js. The library rethrows a native's exception as its own class. */
    private suspend fun enter(entrance: String, args: List<Any?>): String? {
        val id = ++lastId
        arguments[id] = args
        return try {
            quickJs.evaluate<Any?>("__host.$entrance($id)")
            null
        } catch (stopped: CancellationException) {
            throw stopped
        } catch (thrown: Exception) {
            thrown.message.orEmpty()
        } finally {
            arguments.remove(id)
        }
    }

    private suspend fun load(prelude: String, engine: String) = withContext(dispatcher) {
        quickJs.define("__kotlin") {
            function("natives") { EngineBridge.NATIVES }
            function("native") { args -> natives.call(args[0] as String, args.drop(1)) }
            function("original") { args -> readers[(args[0] as Number).toLong()]?.invoke(args[1] as String) }
            function("take") { args -> arguments[(args[0] as Number).toLong()] }
            function("answer") { args -> answer((args[0] as Number).toLong(), args[1] as String, args[2]) }
        }
        quickJs.evaluate<Any?>(prelude, "engine-host.js")
        quickJs.evaluate<Any?>(engine, "health-engine.js")
        version = quickJs.evaluate("String(HealthEngine.engineVersion)")
        val minutes = quickJs.evaluate<String>("typeof HealthEngine.updateCheckMinutes === 'number' ? String(HealthEngine.updateCheckMinutes) : ''")
        updateInterval = checkInterval(minutes.toDoubleOrNull())
    }

    internal suspend fun verifyContract(expected: Long, schema: Int) = withContext(dispatcher) {
        check(version == expected.toString())
        check(quickJs.evaluate<Boolean>("HealthEngine.schemaVersion === $schema"))
        for (door in EngineBridge.DOORS) check(quickJs.evaluate<Boolean>("typeof HealthEngine.$door === 'function'"))
    }

    internal val active get() = scope.coroutineContext.job.isActive

    internal fun freeze(): Boolean {
        if (!entry.tryLock()) return false
        if (waiting.isEmpty()) return true
        entry.unlock()
        return false
    }

    internal suspend fun retire() {
        withContext(NonCancellable + dispatcher) {
            inbox?.retire()
            close()
            entry.unlock()
        }
        scope.coroutineContext.job.join()
    }

    // A synchronous door can hand back its answer before QuickJS has left the call.
    internal suspend fun discard() = withContext(NonCancellable + dispatcher) {
        entry.withLock { close() }
    }

    override fun close() {
        scope.coroutineContext.job.cancel()
        quickJs.close()
        executor.shutdown()
    }

    companion object {
        private const val HEAP_BYTES = 256L * 1024 * 1024
        private const val JS_STACK_BYTES = 2L * 1024 * 1024
        private const val THREAD_STACK_BYTES = 4L * 1024 * 1024

        /** Throws when the engine cannot load. */
        suspend fun open(assets: AssetManager, ports: EnginePorts = EnginePorts()): EngineHost =
            open(assets.text("engine-host.js"), assets.text("health-engine.js"), ports)

        private fun AssetManager.text(name: String): String = open(name).use { it.readBytes().decodeToString() }

        internal suspend fun open(prelude: String, engine: String, ports: EnginePorts): EngineHost {
            val executor = Executors.newSingleThreadScheduledExecutor { Thread(null, it, "engine", THREAD_STACK_BYTES) }
            val host = EngineHost(executor, ports)
            try {
                host.load(prelude, engine)
                host.call(EngineDoor.PLACE_NAME, listOf("phone"))
                val port = host.natives.inbox
                if (port != null && host.call(EngineDoor.INBOX_START, emptyList()).valueOrNull() != null) host.inbox = port
            } catch (failed: Throwable) {
                host.discard()
                throw failed
            }
            return host
        }
    }
}
