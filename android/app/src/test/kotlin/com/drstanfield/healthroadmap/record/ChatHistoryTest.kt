package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.chat.*
import java.io.File
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

/** US-84 */
class ChatHistoryTest {
    private val disk = FakeDisk()
    private val folder = File("/data/no_backup/Record")
    private val file = RecordFile(folder, disk)
    private val record = "health-roadmap.json"
    private val marker = "chat-erase"
    private val before = """{"meta":{"createdAt":"first"}}"""
    private val empty = """{"meta":{"eraseEpoch":1,"erasedAt":"stamp"}}"""
    private val old = """{"conversations":[{"id":"id"}]}"""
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
            disk.files[chat] = old.toByteArray()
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
            assertEquals(1L, gate.generation.value)
            assertFalse("create .$chat.tmp" in disk.log)
            assertEquals(old, file.history())
        }
    }

    @Test fun eraseAfterTempSyncStopsTheRename() {
        disk.files[chat] = old.toByteArray()
        disk.fails = {
            if (disk.log.lastOrNull() == "sync .$chat.tmp") eraser.send(EraseEvent.Asked)
            false
        }
        assertFalse(file.keepHistory(old, body, eraser, 0))
        assertEquals(1L, eraser.generation.value)
        assertEquals(old, file.history())
    }

    private fun stageErase(refused: Boolean) {
        disk.files[record] = before.toByteArray()
        disk.files[chat] = old.toByteArray()
        if (refused) disk.failing["rename .$record.tmp $record"] = 1
        val result = file.replaceForErase(empty, before.toByteArray(), body)
        if (refused) assertTrue(result is RecordResult.NotSaved) else assertEquals(RecordResult.Saved, result)
        assertTrue(marker in disk.files)
    }

    @Test fun unchangedRecordDiscardsOnlyTheMarker() {
        stageErase(refused = true)
        assertTrue(file.finishChatErase())
        assertFalse(marker in disk.files)
        assertEquals(old, file.history())
    }

    private fun restart() = runBlocking {
        val store = RecordStore(RecordFile(folder, disk)) { error("No engine") }
        withTimeout(5000) { store.state.first { it is StoreState.Closed } }
        assertFalse(marker in disk.files)
    }

    @Test fun unchangedDamagedBytesNeedNoParsing() {
        val damaged = byteArrayOf(-1)
        disk.files[record] = damaged
        disk.files[chat] = old.toByteArray()
        disk.failing["rename .$record.tmp $record"] = 1
        assertTrue(file.replaceForErase(before, damaged, null) is RecordResult.NotSaved)
        assertTrue(marker in disk.files)
        assertTrue(file.finishChatErase())
        assertEquals(old, file.history())
    }

    @Test fun openFinishesTheChatErase() {
        stageErase(refused = false)
        restart()
        assertEquals(body, file.history())
    }

    @Test fun editAfterRefusalKeepsChatsOnRestart() {
        stageErase(refused = true)
        assertEquals(RecordResult.Saved, file.replace(edited(before), before))
        restart()
        assertEquals(old, file.history())
    }

    @Test fun editAfterReplacementStillErasesChatsOnRestart() {
        stageErase(refused = false)
        assertEquals(RecordResult.Saved, file.replace(edited(empty), empty))
        restart()
        assertEquals(body, file.history())
    }

    @Test fun anotherStampAtTheSameEpochIsNotThisErase() {
        stageErase(refused = true)
        assertEquals(RecordResult.Saved, file.replace(empty.replace("stamp", "other"), before))
        restart()
        assertEquals(old, file.history())
    }

    @Test fun aLaterEpochStillFinishesTheErase() {
        stageErase(refused = false)
        assertEquals(RecordResult.Saved, file.replace(empty.replace("1", "2").replace("stamp", "later"), empty))
        restart()
        assertEquals(body, file.history())
    }

    @Test fun damagedRecordReplacementSurvivesAnEdit() {
        val damaged = byteArrayOf(-1)
        disk.files[record] = damaged
        disk.files[chat] = old.toByteArray()
        assertEquals(RecordResult.Saved, file.replaceForErase(before, damaged, body))
        assertEquals(RecordResult.Saved, file.replace(edited(before), before))
        restart()
        assertEquals(body, file.history())
    }

    private fun edited(text: String) = text.replaceFirst("{", """{"edit":true,""")

    @Test fun incompleteEraseBlocksUntilRetry() {
        stageErase(refused = false)
        disk.failing["create .$chat.tmp"] = 1
        assertFalse(file.finishChatErase())
        assertTrue(runCatching { file.history() }.isFailure)
        disk.failing["create .health-roadmap.json.tmp"] = 1
        assertTrue(file.replaceForErase(empty.replace("1", "2"), empty.toByteArray(), null) is RecordResult.NotSaved)
        assertTrue(file.finishChatErase())
        assertEquals(body, file.history())
    }
}
