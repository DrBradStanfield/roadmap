package com.drstanfield.healthroadmap.bridge

import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

class BridgeJsonRoundTripTest {

    private val json = Json { ignoreUnknownKeys = true }

    private fun <T> roundTrip(serializer: KSerializer<T>, value: T): Pair<T, JsonObject> {
        val encoded = json.encodeToString(serializer, value)
        val decoded = json.decodeFromString(serializer, encoded)
        assertEquals(value, decoded)
        return decoded to json.parseToJsonElement(encoded).jsonObject
    }

    private fun JsonObject.tag(name: String): String? = this[name]?.jsonPrimitive?.content

    @Test
    fun libraryReadingPieceListKeepsItsItemsAndKindTag() {
        val piece: LibraryReadingPiece = LibraryReadingPiece.List(
            lead = "Before you start",
            ordered = true,
            items = listOf(
                LibraryReadingItem(label = "Sit", text = "Sit down", whole = "Sit: Sit down"),
                LibraryReadingItem(text = "Rest")
            ),
            layout = LibraryListLayout.STEPS
        )
        val (decoded, wire) = roundTrip(LibraryReadingPiece.serializer(), piece)
        val list = assertIs<LibraryReadingPiece.List>(decoded)
        assertEquals("list", wire.tag("kind"))
        assertEquals(2, list.items.size)
        assertEquals("Sit down", list.items[0].text)
        assertNull(list.items[1].label)
        assertEquals(2, wire.getValue("items").jsonArray.size)

        val reading = LibraryReading(
            sections = listOf(
                LibraryReadingSection(
                    heading = "Blood pressure",
                    pieces = listOf(LibraryReadingPiece.Paragraph("Measure at rest."), piece)
                )
            )
        )
        val (decodedReading, _) = roundTrip(LibraryReading.serializer(), reading)
        assertIs<LibraryReadingPiece.List>(decodedReading.sections[0].pieces[1])
    }

    @Test
    fun uploadEffectsFromTheEngineDecodeTheirTypeTagsAndListFields() {
        val decoded = json.decodeFromString(
            UploadEffects.serializer(),
            """{"effects":[{"type":"list","run":3,"id":"file-1"},{"type":"abort","ids":["file-2","file-3"]},{"type":"forget","ids":["file-4"]},{"type":"send","run":3,"id":"file-1","attempt":1,"flags":{"ownDates":false,"undatedPrev":false,"refusedRows":true}}]}"""
        )
        assertEquals(UploadEffect.List(run = 3, id = "file-1"), decoded.effects[0])
        assertEquals(listOf("file-2", "file-3"), assertIs<UploadEffect.Abort>(decoded.effects[1]).ids)
        assertEquals(listOf("file-4"), assertIs<UploadEffect.Forget>(decoded.effects[2]).ids)
        assertEquals(UploadEffect.Send(run = 3, id = "file-1", attempt = 1, flags = UploadFlags(ownDates = false, undatedPrev = false, refusedRows = true)), decoded.effects[3])
    }

    @Test
    fun uploadEffectListEncodesItsFieldsAndReadsBackOnceTheTypeTagIsThere() {
        val effect: UploadEffect = UploadEffect.List(run = 3, id = "file-1")
        val body = json.parseToJsonElement(json.encodeToString(UploadEffect.serializer(), effect)).jsonObject
        assertEquals("3", body.tag("run"))
        assertEquals("file-1", body.tag("id"))
        assertEquals(effect, json.decodeFromJsonElement(UploadEffect.serializer(), JsonObject(body + ("type" to JsonPrimitive("list")))))

        val abort: UploadEffect = UploadEffect.Abort(ids = listOf("file-2", "file-3"))
        val abortBody = json.parseToJsonElement(json.encodeToString(UploadEffect.serializer(), abort)).jsonObject
        assertEquals(2, abortBody.getValue("ids").jsonArray.size)
        assertEquals(abort, json.decodeFromJsonElement(UploadEffect.serializer(), JsonObject(abortBody + ("type" to JsonPrimitive("abort")))))
    }

    @Test
    fun anUploadEffectTagThisBuildDoesNotListReadsAsUnknown() {
        val decoded = json.decodeFromString(UploadEffect.serializer(), """{"type":"later","run":1}""")
        assertEquals(UploadEffect.Unknown("later"), decoded)
    }

    @Test
    fun bridgeIdAndContractHashAreTheGeneratedConstants() {
        assertEquals("7f19eeb6cad4bb11", EngineBridge.BRIDGE)
        assertEquals("67f7f2ebb3df4075", EngineBridge.CONTRACT_HASH)
        assertTrue("applyEditJson" in EngineBridge.DOORS)
        assertEquals(EngineBridge.DOORS.sorted(), EngineBridge.DOORS)
        assertEquals("applyEditJson", EngineDoor.APPLY_EDIT_JSON.wireName)
        assertEquals(DoorKind.SYNC, EngineDoor.APPLY_EDIT_JSON.kind)
        assertEquals("EditOutcome", EngineDoor.APPLY_EDIT_JSON.result)
        assertEquals(listOf("recordJson", "editJson", "nowIso", "deviceId", "unitsJson"), EngineDoor.APPLY_EDIT_JSON.args)
        assertEquals("UploadEffects", EngineDoor.UPLOAD_STEP_JSON.result)
    }

    @Test
    fun anEditRequestKeepsItsKindTagAndOptionalFields() {
        val edit: EngineEdit = EngineEdit.BloodPressure(
            systolic = 128.0,
            diastolic = 82.0,
            day = "2026-12-26",
            seenIds = listOf("bp-1")
        )
        val (decoded, wire) = roundTrip(EngineEdit.serializer(), edit)
        assertEquals("bloodPressure", wire.tag("kind"))
        assertIs<EngineEdit.BloodPressure>(decoded)

        val older = json.decodeFromString(EngineEdit.serializer(), """{"kind":"bloodPressure","systolic":128,"diastolic":82,"day":"2026-12-26","laterField":true}""")
        assertEquals(EngineEdit.BloodPressure(systolic = 128.0, diastolic = 82.0, day = "2026-12-26"), older)
    }

    @Test
    fun anEditOutcomeLeavesOutOptionalFieldsTheEngineDidNotSend() {
        val outcome = json.decodeFromString(EditOutcome.serializer(), """{"ok":true}""")
        assertEquals(EditOutcome(ok = true), outcome)
        assertNull(outcome.record)
        assertNull(outcome.healthRecords)

        val full = EditOutcome(
            ok = true,
            record = "{}",
            healthRecords = HealthRecordCounts(added = 1, corrected = 0, withdrawn = 0, alreadyInRecord = 2, notRead = 0)
        )
        roundTrip(EditOutcome.serializer(), full)
    }

    @Test
    fun aFailureEnvelopeKeepsItsKindTagAndWritesOkFalse() {
        val failure: EngineFailure = EngineFailure.Refused(
            reason = RefusalReason.OUT_OF_RANGE,
            message = "Too high",
            existingId = "row-1"
        )
        val (decoded, wire) = roundTrip(EngineFailure.serializer(), failure)
        assertEquals("refused", wire.tag("kind"))
        assertEquals("false", wire.tag("ok"))
        assertEquals("out-of-range", wire.tag("reason"))
        assertIs<EngineFailure.Refused>(decoded)

        val later = json.decodeFromString(
            EngineFailure.serializer(),
            """{"kind":"cloud","ok":false,"reason":"later-reason","message":"Later"}"""
        )
        assertEquals(CloudReason("later-reason"), assertIs<EngineFailure.Cloud>(later).reason)
    }

    @Test
    fun aNullableFieldWithNoDefaultIsWrittenAsNull() {
        val conversion = UnitConversion(value = 180.0, text = "5 ft 11 in", feetInches = null)
        val (_, wire) = roundTrip(UnitConversion.serializer(), conversion)
        assertTrue(wire.containsKey("feetInches"))
        roundTrip(UnitConversion.serializer(), conversion.copy(feetInches = HeightFeetInches(feet = 5, inches = 11)))
    }

    @Test
    fun doorReadersTakeTheSuccessEnvelope() {
        val list = json.parseToJsonElement(
            """{"ok":true,"value":[{"id":"c1","title":"Sleep","createdAt":"2026-12-01","updatedAt":"2026-12-02"}]}"""
        ).jsonObject
        assertEquals(listOf(ChatConversation("c1", "Sleep", "2026-12-01", "2026-12-02")), readChatListJson(list))

        val recorded = json.parseToJsonElement("""{"ok":true,"value":"saved"}""").jsonObject
        assertEquals(ChatRecorded(value = "saved", saved = null), readChatRecordExchangeJson(recorded))

        val failed = readFailedEvent("""{"kind":"unreachable","eraseEpoch":4}""")
        assertEquals(SyncFailureKind.UNREACHABLE, failed?.kind)
        assertEquals(4L, failed?.eraseEpoch)
        assertNull(readFailedEvent("not json"))
    }

    @Test
    fun anInboxAnswerKeepsItsNullableView() {
        val answer = json.decodeFromString(InboxAnswer.serializer(), """{"view":null,"busy":false}""")
        assertEquals(InboxAnswer(view = null, busy = false), answer)
    }
}
