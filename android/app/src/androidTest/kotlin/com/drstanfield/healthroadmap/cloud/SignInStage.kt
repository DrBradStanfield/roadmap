package com.drstanfield.healthroadmap.cloud

import com.drstanfield.healthroadmap.engine.HttpReply
import com.drstanfield.healthroadmap.engine.HttpRequest
import com.drstanfield.healthroadmap.engine.HttpSender
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.record.CloudFiles
import com.drstanfield.healthroadmap.record.Disk
import com.drstanfield.healthroadmap.record.PhoneDisk
import com.drstanfield.healthroadmap.record.RecordFile
import java.io.File
import java.security.KeyStore
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeout

internal const val ACCOUNT = "dbid:made-up"
internal const val GRANT = """{"access_token":"test-token-good","refresh_token":"test-refresh-good","expires_in":14400,"account_id":"$ACCOUNT"}"""

/** A folder and a Keystore key of the test's own, with a token endpoint in memory. */
internal class SignInStage(name: String, disk: Disk = PhoneDisk) : HttpSender {
    private val alias = name
    private val root = File(instrumentation.targetContext.noBackupFilesDir, name)
    val folder = File(root, "Record").apply { root.deleteRecursively(); root.mkdirs() }
    val tokensFile = File(folder, "sync-tokens")
    val attemptFile = File(folder, "sync-attempt")
    private val file = RecordFile(folder, disk)
    var now = 1_800_000_000_000L
    val asked = CopyOnWriteArrayList<HttpRequest>()
    @Volatile var reply: suspend (HttpRequest) -> HttpReply = { said(200, GRANT) }

    lateinit var sealed: SealedFiles
    lateinit var files: CloudFiles
    lateinit var tokens: DropboxTokens
    lateinit var signIn: DropboxSignIn

    init {
        loseKey()
        relaunch()
    }

    fun relaunch() {
        sealed = SealedFiles(file, alias)
        files = CloudFiles(file)
        tokens = DropboxTokens(sealed, this) { now }
        signIn = DropboxSignIn(sealed, files, tokens, this) { now }
    }

    override suspend fun send(request: HttpRequest): HttpReply {
        asked += request
        return reply(request)
    }

    fun loseKey() = KeyStore.getInstance("AndroidKeyStore").run { load(null); deleteEntry(alias) }

    fun leave() {
        loseKey()
        root.deleteRecursively()
    }

    suspend fun rests(): SignInState = withTimeout(10_000) { signIn.state.first { it !is SignInState.Exchanging } }

    suspend fun awaitAsk() = withTimeout(10_000) { while (asked.isEmpty()) delay(10) }

    /** Where the browser would come back to. */
    suspend fun begun(code: String = "made-up-code"): String = back(signIn.begin()!!, "code=$code")
}

internal fun back(address: String, answer: String) = "${DropboxWeb.REDIRECT}?$answer&state=${field(address, "state")}"

internal fun field(address: String, name: String) = address.substringAfter("$name=").substringBefore('&')

internal fun said(status: Int, body: String = "") = HttpReply.Answered(status, "", emptyMap(), body.encodeToByteArray())
