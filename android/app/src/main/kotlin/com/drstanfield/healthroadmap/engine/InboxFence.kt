package com.drstanfield.healthroadmap.engine

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

internal data class InboxScope(val session: Long, val account: String, val generation: Long, val erase: String) {
    override fun toString() = "InboxScope"
}

internal sealed interface InboxPermit {
    data object Closed : InboxPermit
    class Off(val scope: InboxScope) : InboxPermit
    class Listing(val scope: InboxScope) : InboxPermit
    class Reading(val scope: InboxScope) : InboxPermit
}

internal sealed interface InboxEvent {
    class Open(val scope: InboxScope) : InboxEvent
    class Agree(val scope: InboxScope) : InboxEvent
    data object Unanswered : InboxEvent
    data object Off : InboxEvent
    data object End : InboxEvent
}

internal fun transition(state: InboxPermit, event: InboxEvent): InboxPermit = when (event) {
    is InboxEvent.Open -> InboxPermit.Listing(event.scope)
    is InboxEvent.Agree -> when (state) {
        is InboxPermit.Off -> if (state.scope == event.scope) InboxPermit.Reading(event.scope) else state
        is InboxPermit.Listing -> if (state.scope == event.scope) InboxPermit.Reading(event.scope) else state
        else -> state
    }
    InboxEvent.Unanswered -> if (state is InboxPermit.Reading) InboxPermit.Listing(state.scope) else state
    InboxEvent.Off -> when (state) {
        is InboxPermit.Listing -> InboxPermit.Off(state.scope)
        is InboxPermit.Reading -> InboxPermit.Off(state.scope)
        else -> state
    }
    InboxEvent.End -> InboxPermit.Closed
}

internal enum class InboxCall(val path: List<String>) {
    CREATE(listOf("2", "files", "create_folder_v2")),
    LIST(listOf("2", "files", "list_folder")),
    NEXT(listOf("2", "files", "list_folder", "continue"));

    fun body(bytes: ByteArray?, cursors: Set<String>): ByteArray? {
        val asked = bytes?.objectOrNull() ?: return null
        val built = when (this) {
            CREATE -> buildJsonObject { put("path", "/Inbox") }
            LIST -> {
                val recursive = asked["recursive"]
                if (recursive != JsonPrimitive(true) && recursive != JsonPrimitive(false)) return null
                buildJsonObject { put("path", "/Inbox"); put("recursive", recursive == JsonPrimitive(true)) }
            }
            NEXT -> {
                val cursor = asked.string("cursor")?.takeIf { it in cursors } ?: return null
                buildJsonObject { put("cursor", cursor) }
            }
        }
        return built.toString().encodeToByteArray().takeIf { built == asked }
    }
}

private fun ByteArray.objectOrNull() = runCatching {
    Json.parseToJsonElement(decodeToString(throwOnInvalidSequence = true)) as? JsonObject
}.getOrNull()

private fun JsonObject.string(key: String) = (get(key) as? JsonPrimitive)?.takeIf { it.isString }?.content

internal interface InboxCloud {
    val inbox: InboxFence?
    val inboxSetup: InboxSetup? get() = null
}

internal class InboxFence(private val current: () -> InboxScope?) {
    private var permit: InboxPermit = InboxPermit.Closed
    private val cursors = mutableSetOf<String>()

    @Synchronized fun send(event: InboxEvent) {
        val next = transition(permit, event)
        if (next !== permit && event !is InboxEvent.Agree) cursors.clear()
        permit = next
    }

    inner class Ticket(private val admitted: InboxPermit, private val scope: InboxScope) {
        fun live() = synchronized(this@InboxFence) { permit === admitted && scope == current() }

        fun keep(reply: ByteArray) {
            val cursor = reply.objectOrNull()?.string("cursor") ?: return
            synchronized(this@InboxFence) { if (live()) cursors.add(cursor) }
        }
    }

    @Synchronized fun ticket(download: Boolean): Ticket? {
        val scope = when (val held = permit) {
            InboxPermit.Closed, is InboxPermit.Off -> return null
            is InboxPermit.Listing -> if (download) return null else held.scope
            is InboxPermit.Reading -> held.scope
        }
        return Ticket(permit, scope).takeIf { it.live() }
    }

    @Synchronized fun allow(call: InboxCall, bytes: ByteArray?): EngineHttp.Allowed? {
        val ticket = ticket(download = false) ?: return null
        val body = call.body(bytes, cursors) ?: return null
        return EngineHttp.Allowed("dropbox", mapOf("content-type" to "application/json"), body, ticket, call)
    }
}

internal fun Map<String, String>.downloadPath(): String? {
    val arg = get("dropbox-api-arg")?.encodeToByteArray()?.objectOrNull() ?: return null
    return arg.string("path")?.takeIf { arg.size == 1 }
}

internal fun String.inboxRef() = matches(Regex("(id|rev):[A-Za-z0-9_-]+"))

internal fun HttpRequest.allowedDownload(ordinary: (String) -> Boolean): Boolean {
    val path = headers.downloadPath() ?: return false
    return if (path.inboxRef()) ticket?.live() == true else ordinary(path)
}
