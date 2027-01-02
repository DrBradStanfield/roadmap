// Generated from ios/engine/contract.ts, through ios/engine/contract.schema.json, by
// `npx tsx ios/scripts/gen-contract.ts` (ios/engine/contract-kotlin.ts). Never edit it:
// ios/engine/contract-kotlin.test.ts fails when it differs from what the contract generates.

package com.drstanfield.healthroadmap.bridge

/** How a door answers: SYNC at once, PROMISE a Promise, SETTLE a value read through settledJson. */
enum class DoorKind { SYNC, PROMISE, SETTLE }

/**
 * Every door: its name in the engine, its kind, whether it is optional (outside the bridge id: an
 * engine without it reads as the feature unavailable), whether it answers the failure envelope,
 * whether its answer is bytes, its contract arguments, its optional trailing arguments, and its
 * typed answer (a generated type), or null for an answer read as JSON text.
 */
enum class EngineDoor(
    val wireName: String,
    val kind: DoorKind,
    val optional: Boolean,
    val envelope: Boolean,
    val bytes: Boolean,
    val args: kotlin.collections.List<String>,
    val optionalArgs: kotlin.collections.List<String>,
    val result: String?
) {
    APPLY_EDIT_JSON("applyEditJson", DoorKind.SYNC, false, true, false, listOf("recordJson", "editJson", "nowIso", "deviceId", "unitsJson"), listOf(), "EditOutcome"),
    CHAT_CONTEXT_JSON("chatContextJson", DoorKind.SYNC, false, true, false, listOf("recordJson", "nowIso", "deviceId"), listOf(), null),
    CHAT_EDITS_JSON("chatEditsJson", DoorKind.SYNC, false, true, false, listOf("recordJson", "editsJson", "nowIso", "deviceId", "today", "unitsJson"), listOf(), "ChatEditsPreview"),
    CHAT_DELETE_JSON("chatDeleteJson", DoorKind.SETTLE, false, true, false, listOf("historyText", "conversationId", "nowIso", "deviceId"), listOf(), "String"),
    CHAT_LIST_JSON("chatListJson", DoorKind.SETTLE, false, true, false, listOf("historyText", "nowIso", "deviceId"), listOf(), "kotlin.collections.List<ChatConversation>"),
    CHAT_MESSAGES_JSON("chatMessagesJson", DoorKind.SETTLE, false, true, false, listOf("historyText", "conversationId", "nowIso", "deviceId"), listOf(), "kotlin.collections.List<ChatMessage>"),
    CHAT_RECORD_EXCHANGE_JSON("chatRecordExchangeJson", DoorKind.SETTLE, false, true, false, listOf("historyText", "exchangeJson", "nowIso", "deviceId"), listOf(), "ChatRecorded"),
    CLOUD_CLOSE("cloudClose", DoorKind.PROMISE, false, true, false, listOf("copyDown"), listOf(), "CloudCloseAnswer"),
    CLOUD_EDIT("cloudEdit", DoorKind.SYNC, false, true, false, listOf("editJson", "erase", "shownUnits", "nowIso", "unitsJson", "shownLpaUnit"), listOf(), "EditOutcome"),
    CLOUD_ERASE("cloudErase", DoorKind.PROMISE, false, true, false, listOf("historyText", "nowIso", "keepChat"), listOf(), "CloudEraseAnswer"),
    CLOUD_FLUSH("cloudFlush", DoorKind.PROMISE, false, true, false, listOf(), listOf(), "CloudFlushAnswer"),
    CLOUD_HIDDEN("cloudHidden", DoorKind.SYNC, false, true, false, listOf(), listOf(), null),
    CLOUD_OPEN("cloudOpen", DoorKind.PROMISE, false, true, false, listOf("provider", "deviceId", "firstConnect", "mergePhone"), listOf("sameRecordOnly", "joinRule"), "CloudRecordView"),
    CLOUD_REFRESH("cloudRefresh", DoorKind.PROMISE, false, true, false, listOf(), listOf(), "CloudRefreshAnswer"),
    CLOUD_VISIBLE("cloudVisible", DoorKind.SYNC, false, true, false, listOf(), listOf(), null),
    DOCUMENT_SAVE("documentSave", DoorKind.PROMISE, false, true, false, listOf("recordJson", "extractionJson", "choiceJson", "original", "erase", "nowIso", "deviceId"), listOf(), "DocumentSaveAnswer"),
    ERASE_PHONE_JSON("erasePhoneJson", DoorKind.SETTLE, false, true, false, listOf("recordText", "historyText", "nowIso", "deviceId"), listOf(), "PhoneEraseAnswer"),
    HEALTH_WRITES_JSON("healthWritesJson", DoorKind.SYNC, false, true, false, listOf("recordJson", "nowIso", "deviceId"), listOf(), "kotlin.collections.List<HealthWrite>"),
    HISTORY_JSON("historyJson", DoorKind.SYNC, false, true, false, listOf("recordJson", "metric", "nowIso", "deviceId", "unitsJson"), listOf("series"), "MetricHistory"),
    MERGE_JSON("mergeJson", DoorKind.SYNC, false, true, false, listOf("localJson", "remoteJson", "nowIso", "deviceId"), listOf(), null),
    NEW_RECORD_JSON("newRecordJson", DoorKind.SYNC, false, true, false, listOf("nowIso", "deviceId", "locale", "timeZone"), listOf(), null),
    NUMBER_JSON("numberJson", DoorKind.SYNC, false, true, false, listOf("text"), listOf(), "Double?"),
    CONVERT_JSON("convertJson", DoorKind.SYNC, false, true, false, listOf("metric", "value", "from", "to"), listOf(), "UnitConversion"),
    PLAN_JSON("planJson", DoorKind.SYNC, false, true, false, listOf("recordJson", "nowIso", "deviceId", "unitsJson"), listOf(), null),
    LIBRARY_INDEX_JSON("libraryIndexJson", DoorKind.SYNC, false, true, false, listOf(), listOf(), "LibraryIndex"),
    LIBRARY_PAGE_JSON("libraryPageJson", DoorKind.SYNC, false, true, false, listOf("id"), listOf(), "LibraryPage?"),
    ABOUT_PAGE_FOR("aboutPageFor", DoorKind.SYNC, false, true, false, listOf("metricKey"), listOf(), "LibraryLink?"),
    REMINDERS_JSON("remindersJson", DoorKind.SYNC, false, true, false, listOf("recordJson", "nowIso", "deviceId"), listOf("firstSeenJson"), "PhoneReminders"),
    SCREEN_JSON("screenJson", DoorKind.SYNC, false, true, false, listOf("recordJson", "nowIso", "deviceId", "unitsJson"), listOf("isUS", "market", "includeLayout", "hasSettings"), "ScreenAnswer"),
    SECTIONS_JSON("sectionsJson", DoorKind.SYNC, false, true, false, listOf("planJson"), listOf(), "kotlin.collections.List<PlanSection>"),
    FILE_NAMES_JSON("fileNamesJson", DoorKind.SYNC, false, true, false, listOf("filesJson"), listOf(), "kotlin.collections.List<String>"),
    SETTLED_JSON("settledJson", DoorKind.SYNC, false, false, false, listOf(), listOf(), null),
    MOVE_TEST_JSON("moveTestJson", DoorKind.SYNC, true, true, false, listOf("request"), listOf(), "MoveTestAnswer"),
    REMOVE_VALUE_JSON("removeValueJson", DoorKind.SYNC, true, true, false, listOf("request"), listOf(), "RemoveValueAnswer"),
    OTHER_UNIT_JSON("otherUnitJson", DoorKind.SYNC, true, true, false, listOf("metric", "typed", "unit"), listOf(), "OtherUnitOffer?"),
    APPLE_HEALTH_DAYS_JSON("appleHealthDaysJson", DoorKind.PROMISE, true, true, false, listOf("request"), listOf(), "AppleHealthDaysAnswer"),
    LAB_SEARCH_JSON("labSearchJson", DoorKind.SYNC, true, true, false, listOf("text"), listOf(), "kotlin.collections.List<LabSearchMatch>"),
    BLOOD_TEST_SEARCH_JSON("bloodTestSearchJson", DoorKind.SYNC, true, true, false, listOf("ask"), listOf(), "BloodTestSearch"),
    BP_SYS_ADVANCE("bpSysAdvance", DoorKind.SYNC, true, true, false, listOf("systolic", "diastolic"), listOf(), "BpAdvance"),
    PHONE_HOLDS_JSON("phoneHoldsJson", DoorKind.SYNC, true, true, false, listOf("phoneJson", "shownJson", "nowIso", "deviceId"), listOf(), "Boolean"),
    DOCUMENT_ORIGINAL("documentOriginal", DoorKind.PROMISE, true, true, true, listOf("id"), listOf(), null),
    UPLOAD_VERDICTS_JSON("uploadVerdictsJson", DoorKind.SYNC, true, true, false, listOf("request"), listOf(), "UploadVerdicts"),
    CLOUD_ONLINE("cloudOnline", DoorKind.SYNC, true, true, false, listOf(), listOf(), null),
    CLOUD_ERASE_HELD("cloudEraseHeld", DoorKind.PROMISE, true, true, false, listOf(), listOf(), "EraseHeldAnswer"),
    UPLOAD_START_JSON("uploadStartJson", DoorKind.SYNC, true, true, false, listOf("platform"), listOf(), null),
    UPLOAD_STEP_JSON("uploadStepJson", DoorKind.SYNC, true, true, false, listOf("stateJson", "eventJson", "recordJson", "deviceId"), listOf("fits", "letters"), "UploadEffects"),
    UPLOAD_VIEW_JSON("uploadViewJson", DoorKind.SYNC, true, true, false, listOf("stateJson", "recordJson", "nowIso", "cloudConnected", "deviceId"), listOf("fits", "letters"), "UploadView"),
    UPLOAD_SAVE_PLAN_JSON("uploadSavePlanJson", DoorKind.SYNC, true, true, false, listOf("stateJson", "recordJson", "nowIso", "cloudConnected", "deviceId"), listOf("fits", "letters"), "UploadSavePlan"),
    UPLOAD_USAGE_JSON("uploadUsageJson", DoorKind.SYNC, true, true, false, listOf("stateJson"), listOf(), "UploadUsage"),
    UPLOAD_SAVE_JSON("uploadSaveJson", DoorKind.PROMISE, true, true, false, listOf("stateJson", "recordJson", "erase", "nowIso", "deviceId", "originalsJson", "readOriginal"), listOf("fits", "letters"), "UploadSaveResult"),
    PHONE_UNIT_SYSTEM("phoneUnitSystem", DoorKind.SYNC, true, true, false, listOf("locale", "timeZone", "measurement", "regionMeasurement"), listOf(), null),
    MEDICATION_RECORDS_RULES_JSON("medicationRecordsRulesJson", DoorKind.SYNC, true, true, false, listOf(), listOf(), "ClinicalRulesVersion"),
    MEDICATION_LIST_JSON("medicationListJson", DoorKind.SYNC, true, true, false, listOf("recordJson", "nowIso", "deviceId"), listOf(), null),
    MEDICATION_REVIEW_JSON("medicationReviewJson", DoorKind.SYNC, true, true, false, listOf("recordJson", "recordId", "incomplete", "nowIso", "deviceId"), listOf(), null),
    MEDICATION_IMPORT_JSON("medicationImportJson", DoorKind.PROMISE, true, true, false, listOf("recordsJson", "recordJson", "recordId", "erase", "nowIso", "deviceId"), listOf(), "MedicationImportResult"),
    MEDICATION_REVIEW_SAVE_JSON("medicationReviewSaveJson", DoorKind.PROMISE, true, true, false, listOf("draftJson", "incomplete", "recordJson", "recordId", "erase", "nowIso", "deviceId"), listOf(), "MedicationReviewResult"),
    LIBRARY_READING_JSON("libraryReadingJson", DoorKind.SYNC, true, true, false, listOf("id"), listOf(), "LibraryReading?"),
    LIBRARY_FIGURE_JSON("libraryFigureJson", DoorKind.SYNC, true, true, false, listOf("id"), listOf(), "LibraryFigureArt?"),
    GUIDE_LINK_FOR("guideLinkFor", DoorKind.SYNC, true, true, false, listOf("place", "key"), listOf(), "LibraryLink?"),
    LAB_RESULTS_RULES_JSON("labResultsRulesJson", DoorKind.SYNC, true, true, false, listOf(), listOf(), "ClinicalRulesVersion"),
    TYPED_ENTRY_JSON("typedEntryJson", DoorKind.SYNC, true, true, false, listOf("ask"), listOf(), "TypedEntryResult"),
    ONBOARDING_ANSWER_JSON("onboardingAnswerJson", DoorKind.SYNC, true, true, false, listOf("ask"), listOf(), "OnboardingAnswerResult"),
    ONBOARDING_PLAN_JSON("onboardingPlanJson", DoorKind.SYNC, true, true, false, listOf("ask"), listOf(), "OnboardingPlanAnswer"),
    SUPPLEMENT_DOSE_SAVE_JSON("supplementDoseSaveJson", DoorKind.SYNC, true, true, false, listOf("ask"), listOf(), "SupplementDoseSave"),
    SUPPLEMENT_SEARCH_JSON("supplementSearchJson", DoorKind.SYNC, true, true, false, listOf("ask"), listOf(), "SupplementSearch"),
    MEDICINE_SHEET_SAVE_JSON("medicineSheetSaveJson", DoorKind.SYNC, true, true, false, listOf("ask"), listOf(), "MedicineSheetSave"),
    INBOX_START("inboxStart", DoorKind.SYNC, true, true, false, listOf("port"), listOf(), null),
    INBOX_RUN_JSON("inboxRunJson", DoorKind.PROMISE, true, true, false, listOf("request"), listOf(), "InboxAnswer"),
    CLOUD_STEP_JSON("cloudStepJson", DoorKind.SYNC, true, true, false, listOf("ask"), listOf(), "CloudStep"),
    PHONE_WORDS_JSON("phoneWordsJson", DoorKind.SYNC, true, true, false, listOf(), listOf(), "PhoneWords"),
    PLACE_NAME("placeName", DoorKind.SYNC, true, true, false, listOf("name"), listOf(), null),
    PHONE_EDIT("phoneEdit", DoorKind.SYNC, true, true, false, listOf("recordJson", "editJson", "shownEpoch", "shownUnits", "shownLpaUnit", "nowIso", "deviceId", "unitsJson"), listOf(), "EditOutcome");
}
