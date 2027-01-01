package com.drstanfield.healthroadmap.cloud

import com.drstanfield.healthroadmap.bridge.CloudRecordView
import com.drstanfield.healthroadmap.bridge.EditOutcome
import com.drstanfield.healthroadmap.bridge.EngineDoor
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.engine.CloudPort
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.EnginePorts
import com.drstanfield.healthroadmap.engine.EngineResult
import com.drstanfield.healthroadmap.engine.HttpSender
import com.drstanfield.healthroadmap.engine.TokenAnswer
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.engine.read
import com.drstanfield.healthroadmap.engine.valueOrNull
import com.drstanfield.healthroadmap.record.CloudFiles
import com.drstanfield.healthroadmap.record.Disk
import com.drstanfield.healthroadmap.record.Link
import com.drstanfield.healthroadmap.record.PhoneDisk
import com.drstanfield.healthroadmap.record.RecordFile
import com.drstanfield.healthroadmap.record.RecordStore
import java.io.File
import kotlinx.serialization.json.Json

internal const val DROPBOX = "dropbox"
internal const val NOW = "2026-10-21T08:00:00.000Z"

internal object GoodToken : CloudPort {
    override suspend fun accessToken(provider: String, force: Boolean) = TokenAnswer.Token("test-token-good")
    override fun notify(event: String, payload: String, session: Int) = Unit
}

/** One phone: its own folder, its own engine, and the port between them. */
internal class CloudPhone(private val name: String, private val http: HttpSender, private val disk: Disk = PhoneDisk, private val cloud: CloudPort = GoodToken) : AutoCloseable {
    private val root = File(instrumentation.targetContext.noBackupFilesDir, name)
    private val folder = File(root, "Record").apply { root.deleteRecursively(); mkdirs() }
    val file = RecordFile(folder, disk)
    var port = CloudFiles(file)
        private set
    private var running: EngineHost? = null
    lateinit var view: CloudRecordView
        private set

    val record get() = File(folder, "health-roadmap.json").readText()

    suspend fun host(): EngineHost = running ?: EngineHost.open(instrumentation.targetContext.assets, EnginePorts(http, cloud, port)).also { running = it }

    fun store() = RecordStore(file) { host() }

    fun link(): Link.Connected = port.link() as Link.Connected

    suspend fun open(firstConnect: Boolean = false, sameRecordOnly: Boolean = false): EngineResult<CloudRecordView> =
        host().call(EngineDoor.CLOUD_OPEN, listOf(DROPBOX, name, firstConnect, false, sameRecordOnly)).read(CloudRecordView.serializer())
            .also { opened -> opened.valueOrNull()?.let { view = it } }

    suspend fun edit(edit: EngineEdit): EngineResult<EditOutcome> =
        host().call(EngineDoor.CLOUD_EDIT, listOf(Json.encodeToString(EngineEdit.serializer(), edit), view.erase, "si", NOW)).read(EditOutcome.serializer())

    suspend fun ask(door: EngineDoor, vararg args: Any?) = host().call(door, args.toList())

    /** The process ends without a word to the engine, and another starts over the same folder. */
    fun relaunch() {
        close()
        port = CloudFiles(RecordFile(folder, disk))
    }

    override fun close() {
        running?.close()
        running = null
    }

    fun leave() {
        close()
        root.deleteRecursively()
    }
}

internal fun weight(value: Double, day: String) = EngineEdit.Add("weight", value, day)
