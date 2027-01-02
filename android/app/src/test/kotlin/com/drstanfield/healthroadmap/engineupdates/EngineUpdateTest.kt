package com.drstanfield.healthroadmap.engineupdates

import com.drstanfield.healthroadmap.BuildConfig
import com.drstanfield.healthroadmap.bridge.CloudStep
import com.drstanfield.healthroadmap.bridge.EngineBridge
import com.drstanfield.healthroadmap.bridge.ScreenPlan
import com.drstanfield.healthroadmap.chat.ChatState
import com.drstanfield.healthroadmap.chat.ChatTurn
import com.drstanfield.healthroadmap.chat.Exchange
import com.drstanfield.healthroadmap.chat.Tail
import com.drstanfield.healthroadmap.cloud.SignInFailure
import com.drstanfield.healthroadmap.cloud.SignInState
import com.drstanfield.healthroadmap.engine.EngineHttp
import com.drstanfield.healthroadmap.engineupdates.EngineDownloader.Outcome
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.healthconnect.LiveState
import com.drstanfield.healthroadmap.record.Original
import com.drstanfield.healthroadmap.record.Erase
import com.drstanfield.healthroadmap.upload.Door
import com.drstanfield.healthroadmap.healthconnect.Ticket
import java.io.File
import java.time.Instant
import java.util.Collections
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit.SECONDS
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.yield
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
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

// US-83 AC12
class EngineUpdateTest {
    @get:Rule val temp = TemporaryFolder()
    private val tableSHA256 = "308efd4155b110bd903210b5eac4aaa372749ad7a8a06754ed830513e2f7a82c"

    @Serializable private class Table(
        val now: String, val publicKey: String, val bundle: String, val vectors: List<Vector>,
        val stages: List<Stage>, val launches: List<Launch>, val checks: List<Poll>,
    )
    @Serializable private class Vector(val bytes: String, val signature: String, val accepted: Boolean)
    @Serializable private class Stage(val bundled: Long, val high: Long, val floor: Long, val stage: Boolean, val nextFloor: Long)
    @Serializable private class Poll(val elapsed: Long, val failed: Boolean, val due: Boolean)
    @Serializable private class Launch(
        val event: String, val running: Long, val staged: Set<Long>, val proven: Set<Long>, val trying: Long, val bad: Set<Long>,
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

    @Test fun wrongPublicKeyAndMissingSignaturePaddingAreRefused() {
        val keys = Json.decodeFromString<Map<String, String>>(File("../../ios/engine/signing-keys.json").readText())
        val bytes = vector.bytes.encodeToByteArray()
        val signature = vector.signature.encodeToByteArray()
        for (key in keys.values) {
            val verifier = Verifier(bundled, mapOf("test" to key))
            assertThrows(IllegalArgumentException::class.java) { verifier.verify(bytes, signature, now) }
        }
        val verifier = Verifier(bundled, pins)
        assertThrows(IllegalArgumentException::class.java) {
            verifier.verify(bytes, vector.signature.trimEnd('=').encodeToByteArray(), now)
        }
    }

    @Test fun repositoryRelease() {
        val dirs = checkNotNull(File("../../ios/engine-release").listFiles())
            .filter { it.name.matches(Regex("bridge-[0-9a-f]{16}")) }
        assertTrue(dirs.isNotEmpty())
        val keys = Json.decodeFromString<Map<String, String>>(File("../../ios/engine/signing-keys.json").readText())
        assertEquals(setOf("ci", "daily", "cold"), keys.keys)
        for (dir in dirs) {
            val bytes = dir.resolve("manifest.json").readBytes()
            val facts = Json.decodeFromString<EngineManifest>(bytes.decodeToString())
            val verifier = Verifier(dir.name.removePrefix("bridge-"), facts.schemaVersion, keys)
            val release = verifier.signed(bytes, dir.resolve("manifest.sig").readBytes())
            release.checkBundle(dir.resolve("${release.sha256}.js").readBytes())
        }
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

    @Test fun onlyAPlanOrExpectedMissingDetailsCanConfirm() {
        val plan = ScreenPlan(sections = emptyList(), tiles = emptyList())
        for ((answer, accepts) in listOf(
            plan to true,
            ScreenPlan(error = "expected", planError = true) to true,
            ScreenPlan(error = "thrown", planError = false) to false,
            plan.copy(error = "thrown") to false,
            ScreenPlan() to false,
            plan.copy(tiles = null) to false,
        )) assertEquals(accepts, answer.planned())
    }

    @Test fun choicesAndTrials() {
        for (row in table.launches) {
            val initial = Ledger(Marks(floor = row.floor), staged = row.staged, proven = row.proven, bad = row.bad, trial = trial(row.trying))
            val event = when (row.event) {
                "foreground" -> Event.Foreground
                "background" -> Event.Background
                "confirm" -> Event.Confirm(row.running)
                "refused", "unreadable" -> Event.Foreground
                else -> error(row.event)
            }
            val first = initial.transition(event, 0)
            val (after, chosen) = when (row.event) {
                "refused" -> first.ledger.transition(Event.Refused(checkNotNull(first.chosen), Event.Foreground), 0)
                "unreadable" -> first.ledger.transition(Event.Defer(checkNotNull(first.chosen)), 0)
                else -> first
            }
            if (event is Event.Confirm && row.running != row.trying) assertEquals(initial, after)
            assertEquals(row.chosen, chosen ?: 0L)
            assertEquals(row.kept, after.staged)
            assertEquals(row.failed, after.bad)
            assertEquals(row.passed, after.proven)
            assertEquals(trial(row.next), after.trial)
        }
    }

    @Test fun recordAtLaunch() {
        val trying = Ledger(staged = setOf(4L, 3L), proven = setOf(3L), trial = Trial.Trying(4))
        val waiting = trying.copy(trial = Trial.None)
        val proven = waiting.copy(proven = setOf(4L, 3L))
        for ((start, event, expected) in listOf(
            Triple(trying, Event.Defer(4), Decision(waiting)),
            Triple(trying, Event.Defer(3), Decision(trying)),
            Triple(waiting, Event.Foreground, Decision(trying, 4)),
            Triple(waiting, Event.Confirm(4), Decision(waiting)),
            Triple(trying, Event.Confirm(4), Decision(proven)),
            Triple(proven, Event.RecordFailed(4, Comparison.Opened), Decision(proven)),
            Triple(trying, Event.RecordFailed(3, Comparison.Opened), Decision(trying)),
            Triple(trying, Event.RecordFailed(4, Comparison.Failed), Decision(waiting)),
            Triple(trying, Event.RecordFailed(4, Comparison.Opened), Decision(waiting.copy(staged = setOf(3L), bad = setOf(4L)), 3)),
        )) assertEquals(expected, start.transition(event, 0))
    }

    @Test fun backgroundRefusalOnlyEndsTheMatchingTrial() {
        for ((trying, expected) in listOf(0L to 0L, 2L to 0L, 4L to 4L)) {
            val start = Ledger(staged = setOf(4L, 2L, 1L), proven = setOf(2L, 1L), trial = trial(trying))
            val (after, chosen) = start.transition(Event.Refused(2, Event.Background), 0)
            assertEquals(trial(expected), after.trial)
            assertEquals(setOf(2L), after.bad)
            assertEquals(setOf(4L, 1L), after.staged)
            assertEquals(1L, chosen ?: 0L)
        }
    }

    private val paths = Collections.synchronizedList(mutableListOf<String>())
    private fun store(folder: File) = EngineStore(folder) { }
    private val files = mutableMapOf(
        "manifest.json" to vector.bytes, "manifest.sig" to vector.signature + "\n", "${manifest.sha256}.js" to table.bundle,
    )

    private fun downloader(
        folder: File, at: Instant = now, status: Int = 200, streamed: Boolean = false,
        storage: EngineStore = store(folder), facts: Bundled = bundled,
        source: Map<String, String> = files, clock: () -> Instant = { at }, before: (String) -> Unit = {},
    ): EngineDownloader {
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
            before(name)
            val bytes = source.getValue(name).encodeToByteArray()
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
        return EngineDownloader(storage, facts, pins, client, clock)
    }

    @Test fun everyUpdateTransition() {
        val idle = Update.Idle
        val check = Update.Checking
        val pull = Update.Pulling(30000)
        val pending = Update.Pending
        val requested = Update.Requested(30000)
        val cover = Update.Restarting(pending)
        assertSame(cover, pending.transition(Update.Action.Freeze, 0, cover))
        assertSame(pending, cover.uncovered)
        assertSame(pending, pending.uncovered)
        val frozen = Update.Frozen
        val retired = Update.Retired
        val rows = mapOf(
            idle to listOf(check, pull, idle, idle, idle, idle),
            check to listOf(check, pull, pending, check, check, idle),
            pull to listOf(pull, pull, requested, pull, pull, idle),
            requested to listOf(check, pull, requested, frozen, requested, idle),
            pending to listOf(check, pull, pending, frozen, pending, idle),
            cover to listOf(cover, cover, cover, cover, cover, idle),
            frozen to listOf(frozen, frozen, frozen, frozen, retired, idle),
            retired to listOf(retired, retired, retired, retired, retired, idle),
        )
        for ((state, expected) in rows) assertEquals(expected + state, Update.Action.entries.map { state.transition(it, 0) })
    }

    @Test fun openCards() {
        val a = Cards.Open(setOf("a"))
        val both = Cards.Open(setOf("a", "b"))
        val rows = listOf(
            Cards.Closed to listOf(a, Cards.Closed),
            a to listOf(a, Cards.Closed),
            both to listOf(both, Cards.Open(setOf("b"))),
        )
        for ((cards, expected) in rows) assertEquals(expected, listOf(true, false).map { cards.transition("a", it) })
    }

    @Test fun lastInputStartsTheWait() {
        val still = ListMotion.Still(0)
        val touch = ListMotion.Moving(setOf(Input.Touch))
        val scroll = ListMotion.Moving(setOf(Input.Scroll))
        val both = ListMotion.Moving(Input.entries.toSet())
        val end = ListMotion.Still(123)
        val rows = mapOf(
            still to listOf(touch, end, scroll, end),
            touch to listOf(touch, end, both, touch),
            scroll to listOf(both, scroll, scroll, end),
            both to listOf(both, scroll, both, touch),
        )
        for ((motion, expected) in rows) {
            val actual = Input.entries.flatMap { listOf(motion.transition(it, true, 123), motion.transition(it, false, 123)) }
            assertEquals(expected, actual)
        }
    }

    @Test fun featuresStayOff() {
        assertFalse(BuildConfig.ENGINE_UPDATES)
        assertFalse(BuildConfig.DROPBOX_SYNC)
        assertFalse(BuildConfig.UPLOADS_ENABLED)
        assertFalse(BuildConfig.CHAT_ENABLED)
    }

    @Test fun aPullOnlySkipsListConditions() {
        val list = ListFacts(ListMotion.Still(0), true, emptySet())
        val chat = ChatState(0, UUID.randomUUID())
        val phone = CloudStep.Connection("", null, 0, null, false, 0, emptyList())
        val consent = SignInState.Consent({ error("unused") }, 1L)
        val opening = phone.copy(provider = "dropbox")
        val linked = opening.copy(session = 1L)
        for (update in listOf(Update.Pending, Update.Requested(30001))) {
            fun allowed(work: SwapFacts) = list.quiet(update, 30000, work)
            val free = SwapFacts(connection = phone, chat = chat)
            assertTrue(allowed(free))
            assertTrue(allowed(free.copy(originals = listOf(Original.Done), live = LiveState.NotConnected)))
            assertTrue(allowed(free.copy(signIns = listOf(SignInState.None, SignInState.Failed(SignInFailure.DECLINED)))))
            for (state in listOf(SignInState.Exchanging(1), consent, SignInState.Launched(consent))) {
                assertFalse(allowed(free.copy(signIns = listOf(SignInState.None, state))))
            }
            for (phase in ChatTurn.Phase.entries) {
                assertEquals(phase == ChatTurn.Phase.Idle, allowed(free.copy(chat = chat.copy(turn = ChatTurn(phase)))))
            }
            assertFalse(allowed(free.copy(chat = chat.copy(tail = Tail.Pending(Exchange(""))))))
            for (busy in listOf(
                free.copy(connection = opening), free.copy(connection = linked),
                free.copy(connection = phone.copy(session = 1L)),
                free.copy(signIns = listOf(SignInState.Away)),
                free.copy(originals = listOf(Original.Loading)),
                free.copy(originals = listOf(Original.Showing(File("copy")))),
                free.copy(live = LiveState.Requesting(Ticket())),
                free.copy(pages = listOf(Page.Fitness("metric"))),
                free.copy(erase = Erase.Erasing), free.copy(checking = true),
                free.copy(pending = true), free.copy(chatErase = true), free.copy(linked = true),
            )) assertFalse(allowed(busy))
        }
    }

    @Test fun swapDecision() {
        val session = CloudStep.Connection("", "dropbox", 0, 1L, false, 0, emptyList())
        val linked = SwapFacts(connection = session, linked = true, counted = true, status = "synced")
        val rows = listOf(
            SwapFacts() to Swap.InPlace,
            linked to Swap.Restart,
            linked.copy(linked = false) to Swap.Wait,
            linked.copy(connection = session.copy(session = null)) to Swap.Wait,
            linked.copy(connection = session.copy(firstConnect = true)) to Swap.Wait,
            linked.copy(status = "problem") to Swap.Wait,
            linked.copy(counted = false) to Swap.Wait,
            linked.copy(firstConnect = true) to Swap.Wait,
            linked.copy(attempt = true) to Swap.Wait,
            linked.copy(exported = true) to Swap.Wait,
            SwapFacts(exported = true) to Swap.InPlace,
            linked.copy(pending = true) to Swap.Wait,
            linked.copy(checking = true) to Swap.Wait,
            linked.copy(chatErase = true) to Swap.Wait,
            linked.copy(inbox = true) to Swap.Wait,
            linked.copy(erase = Erase.Erasing) to Swap.Wait,
            linked.copy(signIns = listOf(SignInState.Away)) to Swap.Wait,
        )
        for ((work, expected) in rows) assertEquals(expected, work.decision())
    }

    @Test fun quietList() {
        val still = ListMotion.Still(100)
        val finger = still.transition(Input.Touch, true, 200)
        val both = finger.transition(Input.Scroll, true, 300)
        val fling = both.transition(Input.Touch, false, 400)
        val stopped = fling.transition(Input.Scroll, false, 500)
        assertEquals(ListMotion.Still(500), stopped)
        val rows = listOf(
            ListFacts(still, true, emptySet()) to true,
            ListFacts(still, false, emptySet()) to false,
            ListFacts(still, true, setOf("a")) to false,
            ListFacts(finger, true, emptySet()) to false,
            ListFacts(both, true, emptySet()) to false,
            ListFacts(fling, true, emptySet()) to false,
            ListFacts(stopped, true, emptySet()) to false,
        )
        for ((facts, automatic) in rows) {
            assertEquals(automatic, facts.quiet(Update.Pending, 20100))
            assertFalse(facts.quiet(Update.Pending, 20099))
            assertEquals(facts.motion is ListMotion.Still, facts.quiet(Update.Requested(30000), 501))
            assertFalse(facts.quiet(Update.Checking, 20100))
        }
    }

    @Test fun pullJoinsTheCheckAndRequestsItsFindUS83AC59() = runBlocking {
        val client = downloader(temp.newFolder())
        val loop = UpdateLoop({ 100L }) { client }
        val result = CompletableDeferred<Boolean>()
        val swapped = CompletableDeferred<Update>()
        val owner = launch(start = CoroutineStart.UNDISPATCHED) {
            loop.run({ if (paths.isEmpty()) false else result.await() }) {
                swapped.complete(loop.state.value)
                awaitCancellation()
            }
        }
        try {
            assertEquals(Update.Checking, loop.state.value)
            withTimeout(5000) {
                val caller = launch(start = CoroutineStart.UNDISPATCHED) { loop.pull() }
                assertFalse(caller.isCompleted)
                result.complete(true)
                caller.join()
                assertEquals(Update.Requested(30100), swapped.await())
            }
            assertEquals(files.keys.toList(), paths)
        } finally {
            owner.cancelAndJoin()
        }
    }

    @Test fun pullAsTheAppReturnsChecksBeforeItIsDueUS83AC59() = runBlocking {
        val folder = temp.newFolder()
        store(folder).locked(bundled.version) { checked(now.epochSecond) }
        val loop = UpdateLoop({ 0L }) { downloader(folder) }
        val held = CompletableDeferred<Boolean>()
        val owner = launch(start = CoroutineStart.UNDISPATCHED) { loop.run({ held.await() }) {} }
        try {
            val caller = launch(start = CoroutineStart.UNDISPATCHED) { loop.pull() }
            held.complete(false)
            withTimeout(5000) { caller.join() }
            assertTrue(paths.isNotEmpty())
        } finally {
            owner.cancelAndJoin()
        }
    }

    @Test fun pullFromIdleSwapsAtOnceAndIgnoresTheCoverUS83AC59() = runBlocking {
        val folder = temp.newFolder()
        store(folder).locked(bundled.version) { checked(now.epochSecond) }
        val client = downloader(folder)
        val loop = UpdateLoop({ 0L }) { client }
        withTimeout(5000) { loop.pull() }
        val owner = launch(start = CoroutineStart.UNDISPATCHED) {
            loop.run({ paths == files.keys.toList() }) {
                assertEquals(Update.Requested(30000), loop.state.value)
                loop.send(Update.Action.Freeze)
                awaitCancellation()
            }
        }
        try {
            withTimeout(5000) {
                loop.pull()
                while (loop.state.value != Update.Frozen) yield()
                loop.pull()
            }
            assertEquals(files.keys.toList(), paths)
        } finally {
            owner.cancelAndJoin()
        }
    }

    @Test fun cancellationReleasesAQueuedPullUS83AC59() = runBlocking {
        val client = downloader(temp.newFolder())
        val loop = UpdateLoop { client }
        val owner = launch(start = CoroutineStart.UNDISPATCHED) {
            loop.run({ true }) { awaitCancellation() }
        }
        assertEquals(Update.Pending, loop.state.value)
        withTimeout(5000) {
            val caller = launch(start = CoroutineStart.UNDISPATCHED) { loop.pull() }
            assertFalse(caller.isCompleted)
            owner.cancelAndJoin()
            caller.join()
        }
        assertEquals(Update.Idle, loop.state.value)
    }

    @Test fun foregroundRepeatsAfterFailureAndStopsWithItsOwner() = runBlocking {
        var time = now
        val folder = temp.newFolder()
        val client = downloader(folder, status = 302, clock = { time }) {
            if (paths.size == 1) time = time.plusSeconds(300)
        }
        val loop = UpdateLoop { client }
        val owner = launch { loop.run({ false }) { fail("no candidate") } }
        withTimeout(5000) {
            while (paths.size < 2) yield()
            loop.pull()
            while (paths.size < 3) yield()
        }
        owner.cancelAndJoin()
        assertEquals(Update.Idle, loop.state.value)
        assertEquals(List(3) { "manifest.json" }, paths)
    }

    @Test fun aPullBypassesTheWaitAndStartsAnother() {
        val folder = temp.newFolder()
        assertEquals(Outcome.Failed, downloader(folder, status = 302).foreground())
        val next = downloader(folder, now.plusSeconds(1))
        assertEquals(299000L, next.waitMillis())
        assertEquals(Outcome.Staged, next.pull(Job()))
        assertEquals(300000L, next.waitMillis())
    }

    @Test fun checks() {
        for (row in table.checks) {
            val folder = temp.newFolder()
            val first = downloader(folder, status = if (row.failed) 302 else 200)
            assertEquals(if (row.failed) Outcome.Failed else Outcome.Staged, first.foreground())
            val second = downloader(folder, now.plusSeconds(row.elapsed)).foreground()
            assertEquals("failed=${row.failed}, elapsed=${row.elapsed}", when {
                !row.due -> Outcome.NotDue
                row.failed -> Outcome.Staged
                else -> Outcome.Current
            }, second)
        }
    }

    @Test fun foregroundCountsAnAttemptEvenWhenItFails() {
        for (elapsed in listOf(-1L, 0L, 299L, 300L, 301L)) {
            val folder = temp.newFolder()
            assertEquals(Outcome.Failed, downloader(folder, status = 302).foreground())
            val second = downloader(folder, now.plusSeconds(elapsed)).foreground()
            assertEquals(if (elapsed in 0..299) Outcome.NotDue else Outcome.Staged, second)
        }
    }

    @Test fun recheckInstalledBytesWithoutInstallExpiry() {
        for (candidate in listOf(manifest, manifest.copy(minAppBuild = 23), manifest.copy(notAfter = table.now))) {
            val row = table.vectors.first { it.bytes == Json.encodeToString(candidate) }
            val folder = temp.newFolder()
            store(folder).locked(0) {
                stage(candidate, row.bytes.encodeToByteArray(), row.signature.encodeToByteArray(), table.bundle.encodeToByteArray(), 0)
                val verifier = Verifier(bundled, pins)
                fun read() = source(candidate.version, verifier)
                if (candidate.minAppBuild > nativeCompatBuild) {
                    assertThrows(IllegalArgumentException::class.java) { read() }
                } else {
                    assertEquals(table.bundle, read())
                    for (suffix in listOf("manifest.json", "manifest.sig", "js")) {
                        val file = folder.resolve("${candidate.version}.$suffix")
                        val bytes = file.readBytes()
                        file.writeBytes(bytes.clone().also { it[0] = 0 })
                        assertThrows(IllegalArgumentException::class.java) { read() }
                        file.writeBytes(bytes)
                    }
                }
            }
        }
    }

    @Test fun currentStartsFiveMinutesEvenWhenInstallWouldFail() {
        val facts = bundled.copy(version = manifest.version)
        for (candidate in listOf(manifest, manifest.copy(minAppBuild = 23), manifest.copy(notAfter = table.now))) {
            val row = table.vectors.first { it.bytes == Json.encodeToString(candidate) }
            val folder = temp.newFolder()
            files["manifest.json"] = row.bytes
            files["manifest.sig"] = row.signature
            paths.clear()
            assertEquals(Outcome.Current, downloader(folder, facts = facts).checkIfDue())
            assertEquals(Outcome.NotDue, downloader(folder, now.plusSeconds(299), facts = facts).checkIfDue())
            assertEquals(listOf("manifest.json", "manifest.sig"), paths)
            store(folder).locked(facts.version) { assertTrue(ledger.staged.isEmpty()) }
            assertEquals(Outcome.Current, downloader(folder, now.plusSeconds(300), facts = facts).checkIfDue())
        }
    }

    @Test fun currentStillRequiresASignedManifestForThisApp() {
        val facts = bundled.copy(version = manifest.version)
        val folder = temp.newFolder()
        val client = downloader(folder, facts = facts)
        val wrong = table.vectors.first { it.bytes == Json.encodeToString(manifest.copy(appId = "other")) }
        files["manifest.json"] = wrong.bytes
        files["manifest.sig"] = wrong.signature
        assertEquals(Outcome.Failed, client.checkIfDue())
        files["manifest.json"] = vector.bytes
        assertEquals(Outcome.Failed, client.checkIfDue())
        store(folder).locked(facts.version) { assertEquals(Check.Due, ledger.check) }
    }

    @Test fun simultaneousChecksPublishOnlyOnce() {
        val newer = table.vectors.single { it.accepted && Json.decodeFromString<EngineManifest>(it.bytes).version > manifest.version }
        fun release(row: Vector) = files + mapOf("manifest.json" to row.bytes, "manifest.sig" to row.signature)
        for ((loser, winner) in listOf(vector to vector, vector to newer, newer to vector)) {
            val folder = temp.newFolder()
            val waiting = CountDownLatch(1)
            val resume = CountDownLatch(1)
            val slow = downloader(folder, source = release(loser)) { name ->
                if (name.endsWith(".js")) {
                    waiting.countDown()
                    check(resume.await(10, SECONDS))
                }
            }
            val fast = downloader(folder, source = release(winner))
            val pool = Executors.newSingleThreadExecutor()
            try {
                val result = pool.submit<Outcome> { slow.checkIfDue() }
                assertTrue(waiting.await(5, SECONDS))
                assertEquals(Outcome.Staged, fast.checkIfDue())
                resume.countDown()
                assertEquals(Outcome.NotDue, result.get(5, SECONDS))
                val accepted = Json.decodeFromString<EngineManifest>(winner.bytes)
                store(folder).locked(0) {
                    assertEquals(setOf(accepted.version), ledger.staged)
                    assertEquals(Marks(accepted.version, accepted.minVersion), ledger.marks)
                }
            } finally {
                resume.countDown()
                pool.shutdownNow()
            }
        }
    }

    @Test fun olderSignedVersionNeverFetchesABundle() {
        val folder = temp.newFolder()
        val facts = bundled.copy(version = manifest.version + 1)
        assertEquals(Outcome.Current, downloader(folder, facts = facts).checkIfDue())
        assertEquals(listOf("manifest.json", "manifest.sig"), paths)
        store(folder).locked(facts.version) { assertTrue(ledger.staged.isEmpty()) }
    }

    @Test fun restartAfterEachAtomicWrite() {
        for (stop in 1..7) {
            val folder = temp.newFolder()
            var writes = 0
            val interrupted = EngineStore(folder) {
                if (++writes == stop) error("stop")
            }
            assertEquals(Outcome.Failed, downloader(folder, storage = interrupted).checkIfDue())
            assertEquals(stop, writes)
            val published = stop >= 6
            store(folder).locked(0) {
                if (published) {
                    assertEquals(setOf(manifest.version), ledger.staged)
                    assertEquals(Marks(manifest.version, manifest.minVersion), ledger.marks)
                    assertEquals(Check.Checked(now.epochSecond), ledger.check)
                } else {
                    assertEquals(Ledger(), ledger)
                }
                for ((name, contents) in files) {
                    val file = folder.resolve("${manifest.version}." + name.substringAfter("${manifest.sha256}."))
                    if (published) assertEquals(contents, file.readText()) else assertFalse(file.exists())
                }
            }
            assertEquals(if (published) Outcome.NotDue else Outcome.Staged, downloader(folder).checkIfDue())
        }
    }

    @Test fun stopAfterLedgerRenameRepairsBothMarks() {
        val folder = temp.newFolder()
        store(folder).locked(0) { assertEquals(Ledger(), ledger) }
        val mirror = folder.resolve("marks")
        val old = mirror.readBytes()
        val ledgerFile = folder.resolve("ledger")
        val initial = ledgerFile.readBytes()
        var syncs = 0
        val interrupted = EngineStore(folder) {
            assertEquals(folder, it)
            syncs++
            if (!initial.contentEquals(ledgerFile.readBytes())) error("stop")
        }
        assertEquals(Outcome.Failed, downloader(folder, storage = interrupted).checkIfDue())
        assertEquals(4, syncs)
        assertArrayEquals(old, mirror.readBytes())
        store(folder).locked(0) {
            assertEquals(Marks(manifest.version, manifest.minVersion), ledger.marks)
            assertEquals(setOf(manifest.version), ledger.staged)
        }
        ledgerFile.writeText("{}")
        store(folder).locked(0) { assertEquals(Marks(manifest.version, manifest.minVersion), ledger.marks) }
    }

    @Test fun goodLedgerRepairsTheMirrorAndClearsTemporaryFiles() {
        val folder = temp.newFolder()
        val mirror = folder.resolve("marks")
        assertEquals(Outcome.Staged, downloader(folder).checkIfDue())
        val good = mirror.readBytes()
        for (contents in listOf(byteArrayOf(1), null)) {
            if (contents == null) assertTrue(mirror.delete()) else mirror.writeBytes(contents)
            val tempFiles = listOf("ledger.tmp", "marks.tmp", "42.js.tmp").map { folder.resolve(it) }
            tempFiles.forEach { it.writeText("unfinished") }
            store(folder).locked(0) {
                assertEquals(Marks(manifest.version, manifest.minVersion), ledger.marks)
                assertEquals(setOf(manifest.version), ledger.staged)
                assertArrayEquals(good, mirror.readBytes())
                assertTrue(tempFiles.none { it.exists() })
            }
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
        store(folder).locked(0) {
            assertEquals(Marks(manifest.version, manifest.minVersion), ledger.marks)
            assertTrue(ledger.staged.isEmpty())
            assertFalse(folder.resolve("${manifest.version}.js").exists())
        }
        assertEquals(Outcome.Current, client.checkIfDue())
        val newer = table.vectors.single { it.accepted && Json.decodeFromString<EngineManifest>(it.bytes).version > manifest.version }
        files["manifest.json"] = newer.bytes
        files["manifest.sig"] = newer.signature
        assertEquals(Outcome.Staged, downloader(folder, now.plusSeconds(300)).checkIfDue())
        store(folder).locked(0) {
            assertEquals(setOf(Json.decodeFromString<EngineManifest>(newer.bytes).version), ledger.staged)
        }
    }

    @Test fun aDownloadStoppedBeforeItIsPublishedIsFetchedAgain() {
        val folder = temp.newFolder()
        val client = downloader(folder)
        store(folder).locked(0) { assertEquals(Ledger(), ledger) }
        assertTrue(folder.resolve("ledger.tmp").mkdir())
        assertEquals(Outcome.Failed, client.checkIfDue())
        assertTrue(folder.resolve("ledger.tmp").delete())
        store(folder).locked(0) { assertTrue(ledger.staged.isEmpty()) }
        assertEquals(Outcome.Staged, client.checkIfDue())
    }

    @Test fun pullDeadlineStartsAtTheGestureUS83AC12() {
        val pulling = Update.Idle.transition(Update.Action.Pull, 100)
        val requested = Update.Requested(30100)
        for ((time, expected) in listOf(30099L to requested, 30100L to Update.Pending)) {
            assertEquals(expected, pulling.transition(Update.Action.Found, time))
            assertEquals(expected, requested.transition(Update.Action.Tick, time))
        }
    }

    @Test fun engineIntervalBoundsAndWaitUS83AC12() {
        for ((minutes, seconds) in listOf(null to 300L, Double.NaN to 300L, 1.0 to 300L, 8.5 to 510L, 400.0 to 21600L)) {
            assertEquals(seconds, checkInterval(minutes))
        }
        var time = now
        val client = downloader(temp.newFolder(), status = 302, clock = { time })
        assertEquals(Outcome.Failed, client.foreground(interval = 510))
        time = now.plusSeconds(300)
        assertEquals(210000L, client.waitMillis(510))
        assertEquals(Outcome.NotDue, client.foreground(interval = 510))
    }

    @Test fun failedLedgerClaimWaitsInMemoryUS83AC12() {
        val folder = temp.newFolder()
        store(folder).locked(bundled.version) { checked(now.epochSecond - 300) }
        var time = now
        val broken = EngineStore(folder, step = { error("write") }, syncFolder = {})
        val client = downloader(folder, storage = broken, clock = { time })
        assertEquals(Outcome.Failed, client.foreground())
        assertEquals(300000L, client.waitMillis())
        time = now.plusSeconds(299)
        assertEquals(Outcome.NotDue, client.foreground())
        assertEquals(1000L, client.waitMillis())
        time = now.plusSeconds(300)
        assertEquals(Outcome.Failed, client.foreground())
    }
}
