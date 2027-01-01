package com.drstanfield.healthroadmap.record

import android.content.Context
import com.drstanfield.healthroadmap.chat.ChatFiles
import com.drstanfield.healthroadmap.cloud.Dropbox
import com.drstanfield.healthroadmap.engine.*
import com.drstanfield.healthroadmap.upload.Upload
import java.io.File
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.*

internal val StoppedSave.readAnswer get() = File(folder, "fake-answer")

internal suspend fun StoppedSave.inbox(context: Context, choice: Int, step: () -> Unit = {}) {
    val disk = object : Disk by PhoneDisk {
        override fun rename(from: File, to: File) { step(); PhoneDisk.rename(from, to) }
        override fun remove(file: File) { step(); PhoneDisk.remove(file) }
    }
    val file = RecordFile(folder, disk)
    val remote = remote()
    remote.before = { request ->
        when {
            request.url.endsWith("/list_folder") -> HttpReply.Answered(200, "OK", emptyMap(),
                """{"has_more":false,"entries":[{".tag":"file","name":"file.pdf","id":"id:one","rev":"a","size":4,"content_hash":"${"a".repeat(64)}"}]}""".encodeToByteArray())
            request.headers.downloadPath() in listOf("rev:a", "id:one") -> HttpReply.Answered(200, "OK", mapOf(
                "dropbox-api-result" to """{"id":"id:one","rev":"a"}""", "content-type" to "application/pdf",
            ), "file".encodeToByteArray())
            else -> null
        }
    }
    val box = Dropbox(file, HttpSender { request ->
        remote.send(request).also { if (request.url.endsWith("/upload")) {
            step()
            cloud.writeText(checkNotNull(remote.record))
        } }
    }, "StoppedSave")
    lateinit var host: EngineHost
    val store = RecordStore(file, box.providers, null, null, inboxEnabled = true, inboxReader = {
        InboxReader { _, _, _, _ -> Json.parseToJsonElement(readAnswer.readText()).jsonObject }
    }) { EngineHost.open(context.assets, it).also { opened -> host = opened } }
    store.syncStatus.first { it.status == "synced" }
    val inbox = checkNotNull(store.inbox)
    while (inbox.view == null || inbox.occupied) delay(10)
    if (choice < 0) {
        check(!file.inbox.owesOff() && inbox.view?.message == null)
        host.close()
        return
    }
    inbox.run("enable").join()
    inbox.run("show").join()
    val review = checkNotNull(inbox.review)
    val runner = review.door.runner
    val shown = runner.state.first { it is Upload.Running && it.view.save.enabled } as Upload.Running
    if (choice == 0) {
        runner.save(shown)
        runner.state.first { it is Upload.Running && it.view.done != null }
    }
    inbox.finish(review, if (choice == 1) Inbox.Ending.declined else Inbox.Ending.closed)
    inbox.run("auto").join()
    if (choice == 2) {
        check(store.withdrawUpload { step(); ChatFiles(folder).withdrawLabs() })
        while (file.inbox.owesOff()) delay(10)
    }
    step()
}
