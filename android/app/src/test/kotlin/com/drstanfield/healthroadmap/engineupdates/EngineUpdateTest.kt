package com.drstanfield.healthroadmap.engineupdates

import com.drstanfield.healthroadmap.bridge.EngineBridge
import com.drstanfield.healthroadmap.engine.EngineHttp
import com.drstanfield.healthroadmap.engineupdates.EngineDownloader.Outcome
import java.io.File
import java.time.Instant
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class EngineUpdateTest {
    @get:Rule val temp = TemporaryFolder()
    private val tableSHA256 = "21d0a305f0a5c3a3ae82d38a95db81ee1125aa54aa21406160fbf19c919748ce"

    @Serializable private class Table(
        val now: String, val publicKey: String, val bundle: String, val vectors: List<Vector>,
        val stages: List<Stage>, val launches: List<Launch>, val checks: List<Poll>,
    )
    @Serializable private class Vector(val bytes: String, val signature: String, val accepted: Boolean)
    @Serializable private class Stage(val bundled: Long, val high: Long, val floor: Long, val stage: Boolean, val nextFloor: Long)
    @Serializable private class Poll(val elapsed: Long, val failed: Boolean, val due: Boolean)
    @Serializable private class Launch(
        val event: String, val staged: Set<Long>, val proven: Set<Long>, val trying: Long, val bad: Set<Long>,
        val floor: Long, val kept: Set<Long>, val chosen: Long, val next: Long, val failed: Set<Long>, val passed: Set<Long>,
    )

    private val table = checkNotNull(javaClass.getResourceAsStream("/engine-update-cases.json")).use {
        val bytes = it.readBytes()
        assertEquals(tableSHA256, digest(bytes))
        Json.decodeFromString<Table>(bytes.decodeToString())
    }
    private val pins = mapOf("test" to table.publicKey)
    private val bundled = Bundled(EngineBridge.BRIDGE, 5, 0)
    private val now = Instant.parse(table.now)
    private val vector = table.vectors.first()
    private val manifest = Json.decodeFromString<EngineManifest>(vector.bytes)

    @Test fun signedVectors() {
        val verifier = Verifier(bundled, pins)
        for (row in table.vectors) {
            val result = runCatching { verifier.verify(row.bytes.encodeToByteArray(), row.signature.encodeToByteArray(), now) }
            assertEquals(row.bytes, row.accepted, result.isSuccess)
        }
        assertTrue(runCatching { bundled.copy(bridge = "other") }.isFailure)
        assertTrue(runCatching {
            verifier.verify(vector.bytes.replace("22", "21").encodeToByteArray(), vector.signature.encodeToByteArray(), now)
        }.isFailure)
    }

    @Test fun repositoryRelease() {
        val dir = File("../../ios/engine-release/bridge-${EngineBridge.BRIDGE}")
        val keys = Json.decodeFromString<Map<String, String>>(File("../../ios/engine/signing-keys.json").readText())
        assertEquals(setOf("ci", "daily", "cold"), keys.keys)
        val bytes = dir.resolve("manifest.json").readBytes()
        val at = Instant.parse(Json.decodeFromString<EngineManifest>(bytes.decodeToString()).issuedAt)
        val release = Verifier(bundled, keys).verify(bytes, dir.resolve("manifest.sig").readBytes(), at)
        release.checkBundle(dir.resolve("${release.sha256}.js").readBytes())
    }

    @Test fun staging() {
        for (row in table.stages) {
            val ledger = Ledger(Marks(row.high, row.floor))
            val result = runCatching { ledger.transition(Event.Stage(manifest, now.epochSecond), row.bundled).ledger }
            assertEquals(row.stage, result.isSuccess)
            assertEquals(row.nextFloor, (result.getOrNull() ?: ledger).marks.floor)
        }
    }

    private fun trial(version: Long) = if (version == 0L) Trial.None else Trial.Trying(version)

    @Test fun choicesAndTrials() {
        for (row in table.launches) {
            val initial = Ledger(Marks(floor = row.floor), staged = row.staged, proven = row.proven, bad = row.bad, trial = trial(row.trying))
            val event = when (row.event) {
                "foreground" -> Event.Foreground
                "background" -> Event.Background
                "confirm" -> Event.Confirm
                else -> error(row.event)
            }
            val (after, chosen) = initial.transition(event, 0)
            assertEquals(row.chosen, chosen ?: 0L)
            assertEquals(row.kept, after.staged)
            assertEquals(row.failed, after.bad)
            assertEquals(row.passed, after.proven)
            assertEquals(trial(row.next), after.trial)
        }
    }

    private val paths = mutableListOf<String>()
    private val files = mutableMapOf(
        "manifest.json" to vector.bytes, "manifest.sig" to vector.signature + "\n", "${manifest.sha256}.js" to table.bundle,
    )

    private fun downloader(folder: File, at: Instant = now, status: Int = 200, streamed: Boolean = false): EngineDownloader {
        val client = releaseClient().newBuilder().addInterceptor { chain ->
            val request = chain.request()
            val name = request.url.pathSegments.last()
            paths.add(name)
            val root = "https://raw.githubusercontent.com/DrBradStanfield/roadmap/main/ios/engine-release/bridge-${EngineBridge.BRIDGE}/"
            assertEquals(root + name, request.url.toString())
            assertEquals("GET", request.method)
            assertEquals(0, request.headers.size)
            assertNull(request.body)
            assertNull(EngineHttp.check("GET", root + name, mapOf("Authorization" to "Bearer native-token:drive"), null))
            val bytes = files.getValue(name).encodeToByteArray()
            val body = if (!streamed) bytes.toResponseBody() else object : ResponseBody() {
                private val buffer = Buffer().write(bytes)
                override fun contentType() = null
                override fun contentLength() = -1L
                override fun source() = buffer
            }
            Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(status).message("")
                .body(body).build()
        }.build()
        assertFalse(client.followRedirects)
        assertFalse(client.followSslRedirects)
        assertEquals(15000, client.readTimeoutMillis)
        assertEquals(60000, client.callTimeoutMillis)
        return EngineDownloader(EngineStore(folder), bundled, pins, client) { at }
    }

    @Test fun checks() {
        for (row in table.checks) {
            val folder = temp.newFolder()
            val first = downloader(folder, status = if (row.failed) 302 else 200)
            assertEquals(if (row.failed) Outcome.Failed else Outcome.Staged, first.checkIfDue())
            val second = downloader(folder, now.plusSeconds(row.elapsed)).checkIfDue()
            assertEquals(when {
                !row.due -> Outcome.NotDue
                row.failed -> Outcome.Staged
                else -> Outcome.Current
            }, second)
        }
    }

    @Test fun refusalLeavesTheCheckDue() {
        val client = downloader(temp.newFolder())
        for ((name, original) in files.toMap()) {
            for (wrong in listOf(original.trimEnd().dropLast(1), "X" + original.drop(1), original + " ".repeat(smallLimit))) {
                files[name] = wrong
                paths.clear()
                assertEquals(Outcome.Failed, client.checkIfDue())
                if (!name.endsWith(".js")) assertFalse(paths.any { it.endsWith(".js") })
            }
            files[name] = original
        }
        paths.clear()
        assertEquals(Outcome.Staged, client.checkIfDue())
        assertEquals(files.keys.toList(), paths)
    }

    @Test fun streamsWithoutALengthAreBoundedToo() {
        val client = downloader(temp.newFolder(), streamed = true)
        for ((name, original) in files.toMap()) {
            files[name] = original + " ".repeat(smallLimit)
            assertEquals(Outcome.Failed, client.checkIfDue())
            files[name] = original
        }
        assertEquals(Outcome.Staged, client.checkIfDue())
    }

    @Test fun damagedLedgerDropsDownloadsAndPreservesBothMarks() {
        val folder = temp.newFolder()
        val client = downloader(folder)
        assertEquals(Outcome.Staged, client.checkIfDue())
        assertEquals(table.bundle, folder.resolve("${manifest.version}.js").readText())
        folder.resolve("ledger").writeText("{}")
        folder.resolve("ledger.tmp").writeText("unfinished")
        EngineStore(folder).locked(0) {
            assertEquals(Marks(manifest.version, manifest.minVersion), ledger.marks)
            assertTrue(ledger.staged.isEmpty())
            assertFalse(folder.resolve("${manifest.version}.js").exists())
        }
        assertEquals(Outcome.Current, client.checkIfDue())
    }

    @Test fun aDownloadStoppedBeforeItIsPublishedIsFetchedAgain() {
        val folder = temp.newFolder()
        val client = downloader(folder)
        EngineStore(folder).locked(0) { assertEquals(Ledger(), ledger) }
        assertTrue(folder.resolve("ledger.tmp").mkdir())
        assertEquals(Outcome.Failed, client.checkIfDue())
        assertTrue(folder.resolve("ledger.tmp").delete())
        EngineStore(folder).locked(0) { assertTrue(ledger.staged.isEmpty()) }
        assertEquals(Outcome.Staged, client.checkIfDue())
    }
}
