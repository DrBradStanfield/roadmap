package com.drstanfield.healthroadmap.chat

import android.content.Context
import com.drstanfield.healthroadmap.engine.EngineClient
import java.io.BufferedReader
import java.time.Instant
import java.util.Base64
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.*

private val sending = Mutex()

internal class ChatLine(
    private val files: ChatFiles,
    private val key: PhoneKey,
    private val post: ChatPost,
    private val table: ChatTable,
    private val context: suspend (String, Instant) -> String?,
    private val now: () -> Instant = { Instant.now() },
    private val io: CoroutineDispatcher = Dispatchers.IO,
) {
    constructor(phone: Context, engine: EngineClient) : this(
        ChatFiles(phone.noBackupFilesDir), HardwareKey(), EducationPost(),
        ChatTable(phone.assets.open("shared-chat.json").bufferedReader().use { it.readText() }),
        engine::chatContext,
    )

    suspend fun ask(question: Question, record: String, show: (ChatReply) -> Unit = {}): ChatReply =
        withContext(io) {
            try {
                check(files.agreed())
                val body = table.body(question, context(record, now()))
                signed(Route.Chat.path, body.digest(), files::agreed) { headers ->
                    post.post(Route.Chat, body, headers) { status, type, reader ->
                        if (status != 200) refuse(reader)
                        answer(reader, type, show)
                    }
                }
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (failure: Refusal) {
                ChatReply.Failed(table.words(failure.word), false)
            } catch (_: Exception) {
                ChatReply.Failed(GateReason.TryAgainLater.words(table), false)
            }
        }

    val tryAgainLater get() = GateReason.TryAgainLater.words(table)
    val uploadConsent get() = table.uploadConsent
    fun labsAgreed() = files.labsAgreed()
    fun agreeLabs() = files.agreeLabs()
    fun withdrawLabs() = files.withdrawLabs()

    suspend fun <T> openLab(digest: String, allowed: () -> Boolean = files::labsAgreed, open: suspend (Map<String, String>) -> T) =
        signed(LAB_PATH, digest, allowed, open)

    private suspend fun <T> signed(path: String, digest: String, allowed: () -> Boolean,
                                   send: suspend (Map<String, String>) -> T): T = sending.withLock {
        check(allowed())
        val (proof, count) = reserve(allowed)
        val headers = try {
            proof.headers(count, path, digest)
        } catch (_: java.security.InvalidKeyException) {
            files.retire(key)
            throw Refusal(GateReason.NewKeyNextTap.name)
        }
        check(allowed())
        currentCoroutineContext().ensureActive()
        send(headers)
    }

    private suspend fun reserve(allowed: () -> Boolean): Pair<Proof, Long> {
        val existing = key.readForSend()
        val last = existing?.let { files.counter(it.id) }
        val proof = if (existing != null && last != null) existing else register(allowed)
        val next = (last ?: 0L) + 1
        files.commit(proof.id, next)
        return proof to next
    }

    private suspend fun register(allowed: () -> Boolean): Proof {
        files.retire(key)
        val token = exchange(allowed, Route.Challenge, buildJsonObject {}).getValue("challenge").jsonPrimitive.content
        val challenge = Base64.getUrlDecoder().decode(token)
        check(challenge.size == 56 && Base64.getUrlEncoder().withoutPadding().encodeToString(challenge) == token)
        try {
            val proof = try {
                key.create(challenge).also { check(it.chain.size in 2..8) }
            } catch (_: Exception) {
                throw Refusal(GateReason.CannotProvePhone.name)
            }
            val reply = exchange(allowed, Route.Register, buildJsonObject {
                put("challenge", token)
                putJsonArray("x5c") { proof.chain.forEach { add(it.base64()) } }
            })
            check(reply["success"] == JsonPrimitive(true) && reply["keyId"] == JsonPrimitive(proof.id))
            return proof
        } catch (failure: Exception) {
            files.retire(key)
            throw failure
        }
    }

    private suspend fun exchange(allowed: () -> Boolean, route: Route, body: JsonObject): JsonObject {
        check(allowed())
        currentCoroutineContext().ensureActive()
        return post.post(route, body.toString().toByteArray(), emptyMap()) { status, _, reader ->
            if (status != 200) refuse(reader)
            Json.parseToJsonElement(reader.readText()).jsonObject
        }
    }

    private fun refuse(reader: BufferedReader): Nothing {
        throw Refusal(gate(runCatching { reader.readText() }.getOrDefault("")).name)
    }

    internal fun gate(body: String): GateReason {
        val reason = runCatching { Json.parseToJsonElement(body).jsonObject["reason"]?.jsonPrimitive?.content }
        val gate = GateReason.from(reason.getOrNull())
        if (gate == GateReason.NewKeyNextTap) files.retire(key)
        return gate
    }

    private fun answer(reader: BufferedReader, type: String?, show: (ChatReply) -> Unit): ChatReply {
        val lines = when (type) {
            "json" -> sequenceOf(reader.readText())
            "x-ndjson", "ndjson" -> reader.lineSequence()
            else -> throw Refusal("failed")
        }
        for (line in lines) {
            when (val event = ChatReply.parseLine(line, type == "json") ?: continue) {
                is ChatReply.Done -> return event
                is ChatReply.Failed -> return ChatReply.Failed(table.words("failed"), event.isFallback)
                else -> show(event)
            }
        }
        throw Refusal("cut")
    }
}
