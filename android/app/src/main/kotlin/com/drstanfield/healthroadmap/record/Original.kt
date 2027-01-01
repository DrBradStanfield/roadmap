package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.bridge.CloudReason
import com.drstanfield.healthroadmap.bridge.CloudStep
import com.drstanfield.healthroadmap.bridge.EngineFailure
import com.drstanfield.healthroadmap.bridge.ShelfDocument
import com.drstanfield.healthroadmap.engine.DoorAnswer
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.engine.EngineResult
import com.drstanfield.healthroadmap.engine.valueOrNull
import com.drstanfield.healthroadmap.ui.field
import java.io.File
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*

@Serializable
internal class OriginalTable(val words: Map<String, String>, val folders: Set<String>)

internal sealed interface Original {
    data object Idle : Original
    data object Loading : Original
    class Showing(val file: File) : Original
    data object Done : Original
    enum class Problem(val key: String) : Original {
        Offline("offline"), SignIn("signIn"), Opening("opening"), Missing("missing"),
        Absent("absent"), Changed("changed"), NoViewer("noViewer"), Failed("failed");

        val canChoose get() = this == Missing || this == Absent || this == Changed
    }
}

internal fun transition(from: Original, next: Original): Original = when (next) {
    Original.Loading -> if (from is Original.Showing) from else next
    is Original.Showing -> if (from == Original.Loading) next else from
    Original.Done -> if (from is Original.Showing) next else from
    is Original.Problem -> if (from == Original.Loading || from is Original.Showing && (next == Original.Problem.NoViewer || next == Original.Problem.Failed)) next else from
    Original.Idle -> from
}

/** Why a linked cloud has no record open, in the words Sync uses. */
internal fun notOpen(status: CloudStep.Status?): Original.Problem = when {
    status?.status == "connecting" -> Original.Problem.Opening
    status?.field("kind") == "sign-in" -> Original.Problem.SignIn
    else -> Original.Problem.Offline
}

internal fun allowedOriginal(ref: String, folders: Set<String>): Boolean {
    val parts = ref.split('/')
    if (parts.size != 2 || parts.first() !in folders) return false
    val leaf = parts.last()
    return leaf.isNotBlank() && leaf != "." && leaf != ".." &&
        leaf.none { it == '\\' || it.isISOControl() } && !Regex("(?i)%2e|%2f|%5c|%25").containsMatchIn(leaf)
}

private fun OpenRecord.reference(document: ShelfDocument, folders: Set<String>): Pair<String, String>? {
    val shelf = health.screen.myData.documents ?: return null
    if (document !in shelf.scans && document !in shelf.others) return null
    val rows = Json.parseToJsonElement(text).jsonObject.getValue("documents").jsonArray
    val row = rows.singleOrNull { it.jsonObject["id"] == JsonPrimitive(document.id) } ?: return null
    val ref = row.jsonObject["fileRef"]?.jsonPrimitive?.contentOrNull ?: return null
    return ref.takeIf { allowedOriginal(it, folders) && it.substringAfter('/') == document.original?.name }
        ?.let { it to row.jsonObject["contentHash"]?.jsonPrimitive?.contentOrNull.orEmpty() }
}

internal suspend fun CloudFiles.preview(
    record: OpenRecord, document: ShelfDocument, folders: Set<String>, engine: EngineClient, copy: File, status: CloudStep.Status?,
): Original {
    if (document.original?.previewName == null) return Original.Problem.NoViewer
    val (ref, hash) = record.reference(document, folders) ?: return Original.Problem.Failed
    val bytes = when (link()) {
        Link.None -> {
            if (record.session != null) return Original.Problem.Offline
            localOriginal(ref, folders) ?: return Original.Problem.Absent
        }
        Link.DidNotLoad -> return Original.Problem.Offline
        is Link.Connected -> {
            if (record.session == null) return notOpen(status)
            val answer = downloading(ref) { engine.documentOriginal(document.id) }
            val failure = (answer as? EngineResult.Failure)?.failure as? EngineFailure.Cloud
            if (failure != null) return when (failure.reason) {
                CloudReason.NO_ORIGINAL -> Original.Problem.Missing
                CloudReason.SIGN_IN -> Original.Problem.SignIn
                CloudReason.NOT_OPEN -> Original.Problem.Opening
                else -> Original.Problem.Offline
            }
            (answer.valueOrNull() as? DoorAnswer.Bytes)?.bytes ?: return Original.Problem.Failed
        }
    }
    if (hash.isNotEmpty()) {
        val digest = java.security.MessageDigest.getInstance("SHA-256").digest(bytes)
        if ("sha256-" + digest.toHexString() != hash) return Original.Problem.Changed
    }
    if (bytes.isEmpty()) return Original.Problem.Changed
    check(copy.parentFile?.mkdirs() == true)
    copy.writeBytes(bytes)
    return Original.Showing(copy)
}
