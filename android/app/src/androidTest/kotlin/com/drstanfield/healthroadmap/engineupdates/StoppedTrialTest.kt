package com.drstanfield.healthroadmap.engineupdates

import com.google.crypto.tink.subtle.Ed25519Sign
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.EnginePorts
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.engine.testText
import com.drstanfield.healthroadmap.record.RecordFile
import com.drstanfield.healthroadmap.record.RecordResult
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.StoppedSave
import com.drstanfield.healthroadmap.record.StoreState
import com.drstanfield.healthroadmap.record.open
import com.drstanfield.healthroadmap.record.startStopped
import java.util.Base64
import java.util.concurrent.TimeUnit.SECONDS
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.*
import org.junit.Test

/** US-25 AC18. A process stop, not a power cut. */
class StoppedTrialTest {
    private val context = instrumentation.targetContext
    private val place = StoppedSave(context)
    private val asset = Json.decodeFromString<Bundled>(appText("health-engine.json"))
    private val facts = asset.copy(version = 0)
    private val version = asset.version
    private val keys = Ed25519Sign.KeyPair.newKeyPair()
    private val pins = mapOf("test" to Base64.getEncoder().encodeToString(keys.publicKey))
    private val template = Json.parseToJsonElement(testText("engine-update-cases.json")).jsonObject
        .getValue("vectors").jsonArray.first().jsonObject.getValue("bytes").jsonPrimitive.content
    private val store = EngineStore(place.engines)
    private val sample = appText("sample-record.json")

    @After fun leave() = place.reset()

    private fun stage(extra: String = "") {
        place.reset()
        assertEquals(RecordResult.Saved, RecordFile(place.folder).create(sample))
        place.publicKey.writeText(pins.getValue("test"))
        val bundle = (appText("health-engine.js") + extra).encodeToByteArray()
        val manifest = Json.decodeFromString<EngineManifest>(template).copy(
            bridge = facts.bridge, schemaVersion = facts.schemaVersion, version = version, minVersion = 0,
            size = bundle.size, sha256 = digest(bundle),
        )
        val bytes = Json.encodeToString(manifest).encodeToByteArray()
        val signed = "health-roadmap-engine-manifest/v1\n".encodeToByteArray() + bytes
        val signature = Base64.getEncoder().encode(Ed25519Sign(keys.privateKey).sign(signed))
        store.locked(0) { stage(manifest, bytes, signature, bundle, 0) }
    }

    @Test fun stopBeforeEachStepAndLaunchAgain() {
        val phases = mutableListOf<Int>()
        do {
            assertTrue("trial never finished", phases.size < 32)
            stage()
            assertTrue(context.startStopped(phases.size, StoppedSave.TRIAL).await(60, SECONDS))
            assertTrue((RecordFile(place.folder).read() as? RecordResult.Record)?.text == sample)
            store.locked(0) {
                assertEquals(version, ledger.marks.high)
                assertTrue(ledger.bad.isEmpty())
                val before = ledger
                val proven = version in before.proven
                val trying = before.trial == Trial.Trying(version)
                phases += if (proven) 2 else if (trying) 1 else 0
                assertEquals(if (proven) version else null, decide(Event.Background))
                assertEquals(before, ledger)
                if (trying) {
                    assertNull(decide(Event.Foreground))
                    assertTrue(version in ledger.bad)
                    assertNull(decide(Event.Foreground))
                    assertFalse(place.engines.resolve("$version.js").exists())
                } else {
                    assertEquals(version, decide(Event.Foreground))
                    assertEquals(if (proven) Trial.None else Trial.Trying(version), ledger.trial)
                }
            }
        } while (!place.finished.exists())
        assertEquals(phases.sorted(), phases)
        assertEquals(listOf(0, 1, 2), phases.distinct())
        assertTrue(phases.count { it == 1 } >= 10)
    }

    @Test fun readOnceAndRetryAConfirmationThatCouldNotBeWritten() = runBlocking {
        stage()
        val file = place.engines.resolve("$version.js")
        var step = 0
        val boot = EngineBoot(context, Event.Foreground, store, facts, pins) {
            if (++step == 2) file.writeText("changed")
        }
        val result = checkNotNull(boot.downloaded(EnginePorts()) { Unit }).first
        result.host.use {
            assertEquals(version.toString(), it.version)
            val blocked = place.engines.resolve("ledger.tmp")
            assertTrue(blocked.mkdir())
            result.drawn()
            assertEquals(Trial.Trying(version), store.locked(0) { ledger.trial })
            assertTrue(blocked.delete())
            result.drawn()
            assertEquals(setOf(version), store.locked(0) { ledger.proven })
        }
        assertNull(boot.downloaded(EnginePorts()) { Unit })
        assertTrue(store.locked(0) { version in ledger.bad })
    }

    @Test fun refusedDownloadStillOpensTheSameRecord() = runBlocking {
        stage()
        val boot = EngineBoot(context, Event.Foreground, store, facts, pins)
        place.engines.resolve("$version.manifest.sig").writeText("")
        val record = RecordStore(RecordFile(place.folder), null, null, { boot }) { EngineHost.open(context.assets, it) }
        withTimeout(30000) { record.state.first { it is StoreState.Ready || it is StoreState.Closed } }
        assertTrue(record.open?.text == sample)
        assertTrue(store.locked(0) { version in ledger.bad })
    }

    @Test fun aBackgroundStartRunsOnlyAProvenVersion() = runBlocking {
        stage()
        val background = EngineBoot(context, Event.Background, store, facts, pins)
        assertNull(background.downloaded(EnginePorts()) { Unit })
        assertEquals(Trial.None, store.locked(0) { ledger.trial })
        val boot = EngineBoot(context, Event.Foreground, store, facts, pins)
        val trial = checkNotNull(boot.downloaded(EnginePorts()) { Unit }).first
        trial.drawn()
        trial.host.discard()
        val kept = checkNotNull(background.downloaded(EnginePorts()) { Unit }).first
        assertEquals(version.toString(), kept.host.version)
        kept.host.discard()
        assertEquals(Trial.None, store.locked(0) { ledger.trial })
    }

    @Test fun aMissingStoreDoorFailsBeforeLiveAccess() = runBlocking {
        stage("\nHealthEngine.cloudStepJson = undefined;")
        val boot = EngineBoot(context, Event.Foreground, store, facts, pins)
        var opened = 0
        assertNull(boot.downloaded(EnginePorts()) { opened++ })
        assertEquals(0, opened)
        assertEquals(setOf(version), store.locked(0) { ledger.bad })
    }

    @Test fun aBrokenRealDrawFallsBackBeforeOpeningTheStore() = runBlocking {
        stage("""
            const screen = HealthEngine.screenJson
            HealthEngine.screenJson = (record, ...args) => {
              if (JSON.parse(record).measurements.length) throw Error()
              return screen(record, ...args)
            }
        """.trimIndent().let { "\n;$it" })
        val boot = EngineBoot(context, Event.Foreground, store, facts, pins)
        val record = RecordStore(RecordFile(place.folder), null, null, { boot }) { EngineHost.open(context.assets, it) }
        withTimeout(30000) { record.state.first { it is StoreState.Ready || it is StoreState.Closed } }
        assertTrue(record.open?.text == sample)
        assertEquals(setOf(version), store.locked(0) { ledger.bad })
    }

    @Test fun onlyTheSavedFirstRecordConfirmsMissingDetails() = runBlocking {
        stage()
        val file = RecordFile(place.folder)
        assertTrue(file.remove())
        val boot = EngineBoot(context, Event.Foreground, store, facts, pins)
        val record = RecordStore(file, null, null, { boot }) { EngineHost.open(context.assets, it) }
        assertEquals(StoreState.NoRecord, withTimeout(30000) { record.state.first { it != StoreState.Opening } })
        assertEquals(Trial.Trying(version), store.locked(0) { ledger.trial })
        record.create()
        assertTrue(record.open?.health?.screen?.plan?.planError == true)
        assertEquals(setOf(version), store.locked(0) { ledger.proven })
    }

    @Test fun unreadableWaitsButAFailedOpenDoesNot() = runBlocking {
        stage()
        val boot = EngineBoot(context, Event.Foreground, store, facts, pins)
        val file = place.engines.resolve("$version.js")
        val held = place.engines.resolve("held")
        assertTrue(file.renameTo(held))
        assertNull(boot.downloaded(EnginePorts()) { Unit })
        assertEquals(Trial.None, store.locked(0) { ledger.trial })
        assertTrue(held.renameTo(file))
        var opens = 0
        repeat(2) { assertNull(boot.downloaded<Unit>(EnginePorts()) { opens++; error("open") }) }
        assertEquals(1, opens)
        assertEquals(setOf(version), store.locked(0) { ledger.bad })
    }
}
