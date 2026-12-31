package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.chat.*
import java.io.File
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

/** US-84 */
class ChatHistoryTest {
    private val disk = FakeDisk()
    private val file = RecordFile(File("/data/no_backup/Record"), disk)
    private val chat = "chat-history.json"
    private val eraser = Eraser { EraseEvent.Ended(EraseOutcome.NotSaved) }
    private val body = """{"conversations":[]}"""
    private val answer = buildJsonObject { put("value", body); put("saved", true) }.toString()
    private val done = ChatReply.Done(null, false, null)

    @Test fun onlyConfirmedAnswersAreWritten() = runBlocking {
        val refused = ChatHistory(file, eraser) { _, _, _ -> answer.replace("true", "false") }
        assertFalse(refused.record(0, Question("question"), done, "reply"))
        assertNull(file.history())
        val history = ChatHistory(file, eraser) { _, previous, arg ->
            assertNull(previous)
            assertEquals("reply", Json.parseToJsonElement(arg!!).jsonObject["assistantText"]?.jsonPrimitive?.content)
            answer
        }
        assertTrue(history.record(0, Question("question"), done, "reply"))
        assertEquals(body, file.history())
    }

    @Test fun invalidFilesNeverReachTheWriter() = runBlocking {
        for (bytes in listOf(byteArrayOf(-1), byteArrayOf(), "{".toByteArray(), "null".toByteArray(), "{}".toByteArray())) {
            disk.files[chat] = bytes
            val history = ChatHistory(file, eraser) { _, _, _ -> answer }
            assertTrue(runCatching { history.delete(0, "id") }.isFailure)
            assertTrue(runCatching { history.record(0, Question("question"), done, "answer") }.isFailure)
            assertArrayEquals(bytes, disk.files[chat])
        }
    }

    @Test fun eraseDuringEveryDoorDropsItsResult() = runBlocking {
        for (step in listOf("list", "messages", "delete", "record")) {
            val gate = Eraser { EraseEvent.Ended(EraseOutcome.NotSaved) }
            val history = ChatHistory(file, gate) { _, _, _ ->
                gate.send(EraseEvent.Asked)
                if (step in listOf("list", "messages")) """{"value":[]}""" else answer
            }
            when (step) {
                "list" -> assertNull(history.list(0))
                "messages" -> assertNull(history.messages(0, "id"))
                "delete" -> assertFalse(history.delete(0, "id"))
                else -> assertFalse(history.record(0, Question("question"), done, "reply"))
            }
            assertNull(file.history())
        }
    }

    @Test fun incompleteEraseBlocksUntilRetry() {
        val before = "record".toByteArray()
        disk.files["health-roadmap.json"] = before
        disk.files[chat] = "old".toByteArray()
        assertEquals(RecordResult.Saved, file.replaceForErase("empty", before, body))
        disk.failing["create .$chat.tmp"] = 1
        assertFalse(file.finishChatErase())
        assertTrue(runCatching { file.history() }.isFailure)
        disk.failing["create .health-roadmap.json.tmp"] = 1
        assertTrue(file.replaceForErase("again", "empty".toByteArray(), null) is RecordResult.NotSaved)
        assertTrue(file.finishChatErase())
        assertEquals(body, file.history())
    }
}
