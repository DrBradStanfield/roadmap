package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.bridge.CloudStep
import com.drstanfield.healthroadmap.engine.EngineClient
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

internal sealed interface Disconnect {
    class Question(val key: Long, val ask: CloudStep.Leave) : Disconnect
    data object Unsent : Disconnect
    class Protected(val closed: StoreState.Closed) : Disconnect
    data object Failed : Disconnect
    data object Done : Disconnect
    data object NothingCopied : Disconnect
}

private val purpose = buildJsonObject { put("kind", "disconnect") }

private suspend fun EngineClient.leave(before: CloudStep.Leave?, type: String, fields: JsonObjectBuilder.() -> Unit = {}): CloudStep.Leave {
    val request = buildJsonObject {
        put("ask", "leave")
        before?.let { put("state", it.state) }
        put("event", buildJsonObject { put("type", type); fields() })
    }
    return cloudStep(request.toString()) as CloudStep.Leave
}

internal suspend fun EngineClient.disconnect(provider: String, key: Long, question: Disconnect.Question?, close: suspend (String?) -> CloudStep.Outcome): Disconnect {
    if (question != null && question.key != key) return Disconnect.Failed
    val request = buildJsonObject {
        put("ask", "press")
        question?.let { put("state", it.ask.state) }
        put("connected", provider)
        put("purpose", purpose)
    }
    val press = cloudStep(request.toString()) as CloudStep.Press
    val held = eraseHeld()
    if (press.press == "ask") {
        val checking = leave(null, "tapped") {
            put("provider", provider)
            put("purpose", purpose)
        }
        return Disconnect.Question(key, leave(checking, "answered") {
            put("held", held)
            put("connected", provider)
        })
    }
    if (question == null || press.press != "run") return Disconnect.Failed
    val closing = leave(question.ask, "confirmed")
    val check = buildJsonObject {
        put("ask", "heldBack")
        put("held", held)
        put("acknowledging", press.acknowledging)
    }
    val heldBack = cloudStep(check.toString()) as CloudStep.Outcome
    val answer = if (heldBack.outcome == null) close(held) else heldBack
    val result = answer.outcome ?: return Disconnect.Failed
    val ended = leave(closing, "ended") {
        put("from", provider)
        put("purpose", purpose)
        put("outcome", buildJsonObject {
            put("kind", result)
            if (result == "done") put("copied", answer.copied)
        })
    }
    return when {
        ended.step == "notErased" -> Disconnect.Question(key, ended)
        result == "eraseUnsent" -> Disconnect.Unsent
        result == "done" -> if (answer.copied) Disconnect.Done else Disconnect.NothingCopied
        else -> Disconnect.Failed
    }
}
