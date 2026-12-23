// Generated from ios/engine/contract.ts by `npx tsx ios/scripts/gen-contract.ts`. Never edit it:
// ios/engine/contract-drift.test.ts fails when it differs from what the contract generates.
// contractHash: 1e585fc0c6ee1d1c

import Foundation
import JavaScriptCore

extension HealthEngine {

    static func medicineDoorsAvailable(_ optionalCall: (String) -> Bool) -> Bool {
        optionalCall("medicationRecordsRulesJson")
            && optionalCall("medicationListJson")
            && optionalCall("medicationReviewJson")
            && optionalCall("medicationImportJson")
            && optionalCall("medicationReviewSaveJson")
    }

    /// `applyEditJson`: answers at once.
    func doorApplyEditJson(recordJson: String, editJson: String, nowIso: String, deviceId: String, unitsJson: String) throws -> EditOutcome {
        try JSONDecoder().decode(EditOutcome.self, from: Data(call("applyEditJson", [recordJson, editJson, nowIso, deviceId, unitsJson]).utf8))
    }

    /// `chatContextJson`: answers at once.
    func doorChatContextJson(recordJson: String, nowIso: String, deviceId: String) throws -> String {
        try call("chatContextJson", [recordJson, nowIso, deviceId])
    }

    /// `chatEditsJson`: answers at once.
    func doorChatEditsJson(recordJson: String, editsJson: String, nowIso: String, deviceId: String, today: String, unitsJson: String) throws -> ChatEditsPreview {
        try JSONDecoder().decode(ChatEditsPreview.self, from: Data(call("chatEditsJson", [recordJson, editsJson, nowIso, deviceId, today, unitsJson]).utf8))
    }

    /// `chatDeleteJson`: a settle door, read through settledJson.
    func doorChatDeleteJson(historyText: String?, conversationId: String, nowIso: String, deviceId: String) throws -> String {
        try settled(String.self, "chatDeleteJson", [historyText.map { $0 as Any } ?? NSNull(), conversationId, nowIso, deviceId])
    }

    /// `chatListJson`: a settle door, read through settledJson.
    func doorChatListJson(historyText: String?, nowIso: String, deviceId: String) throws -> [ChatConversation] {
        try settled([ChatConversation].self, "chatListJson", [historyText.map { $0 as Any } ?? NSNull(), nowIso, deviceId])
    }

    /// `chatMessagesJson`: a settle door, read through settledJson.
    func doorChatMessagesJson(historyText: String?, conversationId: String, nowIso: String, deviceId: String) throws -> [ChatMessage] {
        try settled([ChatMessage].self, "chatMessagesJson", [historyText.map { $0 as Any } ?? NSNull(), conversationId, nowIso, deviceId])
    }

    /// `chatRecordExchangeJson`: a settle door, read through settledJson.
    func doorChatRecordExchangeJson(historyText: String?, exchangeJson: String, nowIso: String, deviceId: String) throws -> ChatRecorded {
        try settled(ChatRecorded.self, "chatRecordExchangeJson", [historyText.map { $0 as Any } ?? NSNull(), exchangeJson, nowIso, deviceId])
    }

    /// `cloudClose`: answers a Promise.
    func doorCloudClose(copyDown: Bool) async throws -> String {
        try await callAsync("cloudClose", [copyDown])
    }

    /// `cloudClose`, its settled value read by `read` on the engine's queue.
    func doorCloudClose<T: Sendable>(copyDown: Bool, read: @escaping (JSValue) throws -> T) async throws -> T {
        try await callAsync("cloudClose", [copyDown], read: read)
    }

    static func readCloudClose(_ text: String) -> CloudCloseAnswer { CloudCloseAnswer(rawValue: text) }

    /// `cloudEdit`: answers at once.
    func doorCloudEdit(editJson: String, erase: String, shownUnits: String, nowIso: String, unitsJson: String, shownLpaUnit: String) throws -> EditOutcome {
        try JSONDecoder().decode(EditOutcome.self, from: Data(call("cloudEdit", [editJson, erase, shownUnits, nowIso, unitsJson, shownLpaUnit]).utf8))
    }

    /// `cloudErase`: answers a Promise.
    func doorCloudErase(historyText: String?, nowIso: String, keepChat: AnyObject) async throws -> String {
        try await callAsync("cloudErase", [historyText.map { $0 as Any } ?? NSNull(), nowIso, keepChat])
    }

    /// `cloudErase`, its settled value read by `read` on the engine's queue.
    func doorCloudErase<T: Sendable>(historyText: String?, nowIso: String, keepChat: AnyObject, read: @escaping (JSValue) throws -> T) async throws -> T {
        try await callAsync("cloudErase", [historyText.map { $0 as Any } ?? NSNull(), nowIso, keepChat], read: read)
    }

    /// Read the JSON reply from `cloudErase`.
    static func readCloudErase(_ text: String) throws -> CloudEraseAnswer {
        try JSONDecoder().decode(CloudEraseAnswer.self, from: Data(text.utf8))
    }

    /// `cloudFlush`: answers a Promise.
    func doorCloudFlush() async throws -> String {
        try await callAsync("cloudFlush", [])
    }

    /// `cloudFlush`, its settled value read by `read` on the engine's queue.
    func doorCloudFlush<T: Sendable>(read: @escaping (JSValue) throws -> T) async throws -> T {
        try await callAsync("cloudFlush", [], read: read)
    }

    static func readCloudFlush(_ text: String) -> CloudFlushAnswer { CloudFlushAnswer(rawValue: text) }

    /// `cloudHidden`: answers at once.
    func doorCloudHidden() throws -> String {
        try call("cloudHidden", [])
    }

    /// `cloudOpen`: answers a Promise.
    func doorCloudOpen(provider: String, deviceId: String, firstConnect: Bool, mergePhone: Bool) async throws -> String {
        try await callAsync("cloudOpen", [provider, deviceId, firstConnect, mergePhone])
    }

    /// `cloudOpen`, its settled value read by `read` on the engine's queue.
    func doorCloudOpen<T: Sendable>(provider: String, deviceId: String, firstConnect: Bool, mergePhone: Bool, read: @escaping (JSValue) throws -> T) async throws -> T {
        try await callAsync("cloudOpen", [provider, deviceId, firstConnect, mergePhone], read: read)
    }

    /// Read the JSON reply from `cloudOpen`.
    static func readCloudOpen(_ text: String) throws -> CloudRecordView {
        try JSONDecoder().decode(CloudRecordView.self, from: Data(text.utf8))
    }

    /// `cloudRefresh`: answers a Promise.
    func doorCloudRefresh() async throws -> String {
        try await callAsync("cloudRefresh", [])
    }

    /// `cloudRefresh`, its settled value read by `read` on the engine's queue.
    func doorCloudRefresh<T: Sendable>(read: @escaping (JSValue) throws -> T) async throws -> T {
        try await callAsync("cloudRefresh", [], read: read)
    }

    static func readCloudRefresh(_ text: String) -> CloudRefreshAnswer { CloudRefreshAnswer(rawValue: text) }

    /// `cloudVisible`: answers at once.
    func doorCloudVisible() throws -> String {
        try call("cloudVisible", [])
    }

    /// `documentSave`: answers a Promise.
    func doorDocumentSave(recordJson: String, extractionJson: String, choiceJson: String, original: Data?, erase: String, nowIso: String, deviceId: String) async throws -> String {
        try await callAsync("documentSave", [recordJson, extractionJson, choiceJson, original.map { arrayBuffer($0) as Any } ?? NSNull(), erase, nowIso, deviceId])
    }

    /// `documentSave`, its settled value read by `read` on the engine's queue.
    func doorDocumentSave<T: Sendable>(recordJson: String, extractionJson: String, choiceJson: String, original: Data?, erase: String, nowIso: String, deviceId: String, read: @escaping (JSValue) throws -> T) async throws -> T {
        try await callAsync("documentSave", [recordJson, extractionJson, choiceJson, original.map { arrayBuffer($0) as Any } ?? NSNull(), erase, nowIso, deviceId], read: read)
    }

    /// Read the JSON reply from `documentSave`.
    static func readDocumentSave(_ text: String) throws -> DocumentSaveAnswer {
        try JSONDecoder().decode(DocumentSaveAnswer.self, from: Data(text.utf8))
    }

    /// `erasePhoneJson`: a settle door, read through settledJson.
    func doorErasePhoneJson(recordText: String, historyText: String?, nowIso: String, deviceId: String) throws -> PhoneEraseAnswer {
        try settled(PhoneEraseAnswer.self, "erasePhoneJson", [recordText, historyText.map { $0 as Any } ?? NSNull(), nowIso, deviceId])
    }

    /// `healthWritesJson`: answers at once.
    func doorHealthWritesJson(recordJson: String, nowIso: String, deviceId: String) throws -> [HealthWrite] {
        try JSONDecoder().decode([HealthWrite].self, from: Data(call("healthWritesJson", [recordJson, nowIso, deviceId]).utf8))
    }

    /// `historyJson`: answers at once.
    func doorHistoryJson(recordJson: String, metric: String, nowIso: String, deviceId: String, unitsJson: String, series: String? = nil) throws -> MetricHistory {
        var arguments: [Any] = [recordJson, metric, nowIso, deviceId, unitsJson]
        if let series { arguments.append(series) }
        return try JSONDecoder().decode(MetricHistory.self, from: Data(call("historyJson", arguments).utf8))
    }

    /// `mergeJson`: answers at once.
    func doorMergeJson(localJson: String, remoteJson: String, nowIso: String, deviceId: String) throws -> String {
        try call("mergeJson", [localJson, remoteJson, nowIso, deviceId])
    }

    /// `newRecordJson`: answers at once.
    func doorNewRecordJson(nowIso: String, deviceId: String, locale: String, timeZone: String) throws -> String {
        try call("newRecordJson", [nowIso, deviceId, locale, timeZone])
    }

    /// `numberJson`: answers at once.
    func doorNumberJson(text: String) throws -> String {
        try call("numberJson", [text])
    }

    /// Read the JSON reply from `numberJson`.
    static func readNumberJson(_ text: String) throws -> Double? {
        try JSONDecoder().decode(Double?.self, from: Data(text.utf8))
    }

    /// `convertJson`: answers at once.
    func doorConvertJson(metric: String, value: Double, from: String, to: String) throws -> UnitConversion {
        try JSONDecoder().decode(UnitConversion.self, from: Data(call("convertJson", [metric, value, from, to]).utf8))
    }

    /// `planJson`: answers at once.
    func doorPlanJson(recordJson: String, nowIso: String, deviceId: String, unitsJson: String) throws -> String {
        try call("planJson", [recordJson, nowIso, deviceId, unitsJson])
    }

    /// `libraryIndexJson`: answers at once.
    func doorLibraryIndexJson() throws -> LibraryIndex {
        try JSONDecoder().decode(LibraryIndex.self, from: Data(call("libraryIndexJson", []).utf8))
    }

    /// `libraryPageJson`: answers at once.
    func doorLibraryPageJson(id: String) throws -> LibraryPage? {
        try JSONDecoder().decode(LibraryPage?.self, from: Data(call("libraryPageJson", [id]).utf8))
    }

    /// `aboutPageFor`: answers at once.
    func doorAboutPageFor(metricKey: String) throws -> LibraryLink? {
        try JSONDecoder().decode(LibraryLink?.self, from: Data(call("aboutPageFor", [metricKey]).utf8))
    }

    /// `remindersJson`: answers at once.
    func doorRemindersJson(recordJson: String, nowIso: String, deviceId: String, firstSeenJson: String? = nil) throws -> PhoneReminders {
        var arguments: [Any] = [recordJson, nowIso, deviceId]
        if let firstSeenJson { arguments.append(firstSeenJson) }
        return try JSONDecoder().decode(PhoneReminders.self, from: Data(call("remindersJson", arguments, refusal: ReminderRefusal.self).utf8))
    }

    /// `screenJson`: answers at once.
    func doorScreenJson(recordJson: String, nowIso: String, deviceId: String, unitsJson: String, isUS: Bool? = nil, market: String? = nil) throws -> ScreenAnswer {
        var arguments: [Any] = [recordJson, nowIso, deviceId, unitsJson]
        if let isUS { arguments.append(isUS) }
        if let market { arguments.append(market) }
        return try JSONDecoder().decode(ScreenAnswer.self, from: Data(call("screenJson", arguments).utf8))
    }

    /// `sectionsJson`: answers at once.
    func doorSectionsJson(planJson: String) throws -> String {
        try call("sectionsJson", [planJson])
    }

    /// Read the JSON reply from `sectionsJson`.
    static func readSectionsJson(_ text: String) throws -> [PlanSection] {
        try JSONDecoder().decode([PlanSection].self, from: Data(text.utf8))
    }

    /// `fileNamesJson`: answers at once.
    func doorFileNamesJson(filesJson: String) throws -> String {
        try call("fileNamesJson", [filesJson])
    }

    /// Read the JSON reply from `fileNamesJson`.
    static func readFileNamesJson(_ text: String) throws -> [String] {
        try JSONDecoder().decode([String].self, from: Data(text.utf8))
    }

    /// `settledJson`: answers at once.
    func doorSettledJson() throws -> String {
        try call("settledJson", [])
    }

    /// `moveTestJson`: answers at once; nil from an engine without it.
    func doorMoveTestJson(request: String) throws -> String? {
        try optionalCall("moveTestJson", [request])
    }

    /// `moveTestJson`'s answer read as MoveTestAnswer: a field this build does not know is ignored, an optional one left out is nil.
    static func readMoveTestJson(_ text: String) throws -> MoveTestAnswer {
        try JSONDecoder().decode(MoveTestAnswer.self, from: Data(text.utf8))
    }

    /// `appleHealthDaysJson`: answers a Promise; nil from an engine without it.
    func doorAppleHealthDaysJson(request: String) async throws -> String? {
        try await optionalCall("appleHealthDaysJson", [request], read: HealthEngine.text)
    }

    /// `appleHealthDaysJson`, its settled value read by `read` on the engine's queue.
    func doorAppleHealthDaysJson<T: Sendable>(request: String, read: @escaping (JSValue) throws -> T) async throws -> T? {
        try await optionalCall("appleHealthDaysJson", [request], read: read)
    }

    /// `appleHealthDaysJson`'s answer read as AppleHealthDaysAnswer: a field this build does not know is ignored, an optional one left out is nil.
    static func readAppleHealthDaysJson(_ text: String) throws -> AppleHealthDaysAnswer {
        try JSONDecoder().decode(AppleHealthDaysAnswer.self, from: Data(text.utf8))
    }

    /// `labSearchJson`: answers at once; nil from an engine without it.
    func doorLabSearchJson(text: String) throws -> String? {
        try optionalCall("labSearchJson", [text])
    }

    /// `labSearchJson`'s answer read as [LabSearchMatch]: a field this build does not know is ignored, an optional one left out is nil.
    static func readLabSearchJson(_ text: String) throws -> [LabSearchMatch] {
        try JSONDecoder().decode([LabSearchMatch].self, from: Data(text.utf8))
    }

    /// `bpSysAdvance`: answers at once; nil from an engine without it.
    func doorBpSysAdvance(systolic: String, diastolic: String) throws -> String? {
        try optionalCall("bpSysAdvance", [systolic, diastolic])
    }

    static func readBpSysAdvance(_ text: String) -> BpAdvance { BpAdvance(rawValue: text) }

    /// `documentOriginal`, its settled value read by `read` on the engine's queue.
    func doorDocumentOriginal<T: Sendable>(id: String, read: @escaping (JSValue) throws -> T) async throws -> T? {
        try await optionalCall("documentOriginal", [id], read: read)
    }

    /// `uploadVerdictsJson`: answers at once; nil from an engine without it.
    func doorUploadVerdictsJson(request: String) throws -> String? {
        try optionalCall("uploadVerdictsJson", [request])
    }

    /// `uploadVerdictsJson`'s answer read as UploadVerdicts: a field this build does not know is ignored, an optional one left out is nil.
    static func readUploadVerdictsJson(_ text: String) throws -> UploadVerdicts {
        try JSONDecoder().decode(UploadVerdicts.self, from: Data(text.utf8))
    }

    /// `cloudOnline`: answers at once; nil from an engine without it.
    func doorCloudOnline() throws -> String? {
        try optionalCall("cloudOnline", [])
    }

    /// `cloudEraseHeld`: answers a Promise; nil from an engine without it.
    func doorCloudEraseHeld() async throws -> String? {
        try await optionalCall("cloudEraseHeld", [], read: HealthEngine.text)
    }

    /// `cloudEraseHeld`, its settled value read by `read` on the engine's queue.
    func doorCloudEraseHeld<T: Sendable>(read: @escaping (JSValue) throws -> T) async throws -> T? {
        try await optionalCall("cloudEraseHeld", [], read: read)
    }

    static func readCloudEraseHeld(_ text: String) -> EraseHeldAnswer { EraseHeldAnswer(rawValue: text) }

    /// `uploadStartJson`: answers at once; nil from an engine without it.
    func doorUploadStartJson(platform: String) throws -> String? {
        try optionalCall("uploadStartJson", [platform])
    }

    /// `uploadStepJson`: answers at once; nil from an engine without it.
    func doorUploadStepJson(stateJson: String, eventJson: String, recordJson: String, deviceId: String) throws -> String? {
        try optionalCall("uploadStepJson", [stateJson, eventJson, recordJson, deviceId])
    }

    /// `uploadStepJson`'s answer read as UploadEffects: a field this build does not know is ignored, an optional one left out is nil.
    static func readUploadStepJson(_ text: String) throws -> UploadEffects {
        try JSONDecoder().decode(UploadEffects.self, from: Data(text.utf8))
    }

    /// `uploadViewJson`: answers at once; nil from an engine without it.
    func doorUploadViewJson(stateJson: String, recordJson: String, nowIso: String, cloudConnected: Bool, deviceId: String) throws -> String? {
        try optionalCall("uploadViewJson", [stateJson, recordJson, nowIso, cloudConnected, deviceId])
    }

    /// `uploadViewJson`'s answer read as UploadView: a field this build does not know is ignored, an optional one left out is nil.
    static func readUploadViewJson(_ text: String) throws -> UploadView {
        try JSONDecoder().decode(UploadView.self, from: Data(text.utf8))
    }

    /// `uploadSavePlanJson`: answers at once; nil from an engine without it.
    func doorUploadSavePlanJson(stateJson: String, recordJson: String, nowIso: String, cloudConnected: Bool, deviceId: String) throws -> String? {
        try optionalCall("uploadSavePlanJson", [stateJson, recordJson, nowIso, cloudConnected, deviceId])
    }

    /// `uploadSavePlanJson`'s answer read as UploadSavePlan: a field this build does not know is ignored, an optional one left out is nil.
    static func readUploadSavePlanJson(_ text: String) throws -> UploadSavePlan {
        try JSONDecoder().decode(UploadSavePlan.self, from: Data(text.utf8))
    }

    /// `uploadUsageJson`: answers at once; nil from an engine without it.
    func doorUploadUsageJson(stateJson: String) throws -> String? {
        try optionalCall("uploadUsageJson", [stateJson])
    }

    /// `uploadUsageJson`'s answer read as UploadUsage: a field this build does not know is ignored, an optional one left out is nil.
    static func readUploadUsageJson(_ text: String) throws -> UploadUsage {
        try JSONDecoder().decode(UploadUsage.self, from: Data(text.utf8))
    }

    /// `uploadSaveJson`: answers a Promise; nil from an engine without it.
    func doorUploadSaveJson(stateJson: String, recordJson: String, erase: String, nowIso: String, deviceId: String, originalsJson: String, readOriginal: AnyObject) async throws -> String? {
        try await optionalCall("uploadSaveJson", [stateJson, recordJson, erase, nowIso, deviceId, originalsJson, readOriginal], read: HealthEngine.text)
    }

    /// `uploadSaveJson`, its settled value read by `read` on the engine's queue.
    func doorUploadSaveJson<T: Sendable>(stateJson: String, recordJson: String, erase: String, nowIso: String, deviceId: String, originalsJson: String, readOriginal: AnyObject, read: @escaping (JSValue) throws -> T) async throws -> T? {
        try await optionalCall("uploadSaveJson", [stateJson, recordJson, erase, nowIso, deviceId, originalsJson, readOriginal], read: read)
    }

    /// `uploadSaveJson`'s answer read as UploadSaveResult: a field this build does not know is ignored, an optional one left out is nil.
    static func readUploadSaveJson(_ text: String) throws -> UploadSaveResult {
        try JSONDecoder().decode(UploadSaveResult.self, from: Data(text.utf8))
    }

    /// `phoneUnitSystem`: answers at once; nil from an engine without it.
    func doorPhoneUnitSystem(locale: String, timeZone: String, measurement: String, regionMeasurement: String) throws -> String? {
        try optionalCall("phoneUnitSystem", [locale, timeZone, measurement, regionMeasurement])
    }

    /// `medicationRecordsRulesJson`: answers at once; nil from an engine without it.
    func doorMedicationRecordsRulesJson() throws -> String? {
        try optionalCall("medicationRecordsRulesJson", [])
    }

    /// `medicationRecordsRulesJson`'s answer read as ClinicalRulesVersion: a field this build does not know is ignored, an optional one left out is nil.
    static func readMedicationRecordsRulesJson(_ text: String) throws -> ClinicalRulesVersion {
        try JSONDecoder().decode(ClinicalRulesVersion.self, from: Data(text.utf8))
    }

    /// `medicationListJson`: answers at once; nil from an engine without it.
    func doorMedicationListJson(recordJson: String, nowIso: String, deviceId: String) throws -> String? {
        try optionalCall("medicationListJson", [recordJson, nowIso, deviceId])
    }

    /// `medicationReviewJson`: answers at once; nil from an engine without it.
    func doorMedicationReviewJson(recordJson: String, recordId: String, incomplete: Bool, nowIso: String, deviceId: String) throws -> String? {
        try optionalCall("medicationReviewJson", [recordJson, recordId, incomplete, nowIso, deviceId])
    }

    /// `medicationImportJson`: answers a Promise; nil from an engine without it.
    func doorMedicationImportJson(recordsJson: String, recordJson: String, recordId: String, erase: String, nowIso: String, deviceId: String) async throws -> String? {
        try await optionalCall("medicationImportJson", [recordsJson, recordJson, recordId, erase, nowIso, deviceId], read: HealthEngine.text)
    }

    /// `medicationImportJson`, its settled value read by `read` on the engine's queue.
    func doorMedicationImportJson<T: Sendable>(recordsJson: String, recordJson: String, recordId: String, erase: String, nowIso: String, deviceId: String, read: @escaping (JSValue) throws -> T) async throws -> T? {
        try await optionalCall("medicationImportJson", [recordsJson, recordJson, recordId, erase, nowIso, deviceId], read: read)
    }

    /// `medicationImportJson`'s answer read as MedicationImportResult: a field this build does not know is ignored, an optional one left out is nil.
    static func readMedicationImportJson(_ text: String) throws -> MedicationImportResult {
        try JSONDecoder().decode(MedicationImportResult.self, from: Data(text.utf8))
    }

    /// `medicationReviewSaveJson`: answers a Promise; nil from an engine without it.
    func doorMedicationReviewSaveJson(draftJson: String, incomplete: Bool, recordJson: String, recordId: String, erase: String, nowIso: String, deviceId: String) async throws -> String? {
        try await optionalCall("medicationReviewSaveJson", [draftJson, incomplete, recordJson, recordId, erase, nowIso, deviceId], read: HealthEngine.text)
    }

    /// `medicationReviewSaveJson`, its settled value read by `read` on the engine's queue.
    func doorMedicationReviewSaveJson<T: Sendable>(draftJson: String, incomplete: Bool, recordJson: String, recordId: String, erase: String, nowIso: String, deviceId: String, read: @escaping (JSValue) throws -> T) async throws -> T? {
        try await optionalCall("medicationReviewSaveJson", [draftJson, incomplete, recordJson, recordId, erase, nowIso, deviceId], read: read)
    }

    /// `medicationReviewSaveJson`'s answer read as MedicationReviewResult: a field this build does not know is ignored, an optional one left out is nil.
    static func readMedicationReviewSaveJson(_ text: String) throws -> MedicationReviewResult {
        try JSONDecoder().decode(MedicationReviewResult.self, from: Data(text.utf8))
    }

    /// `labResultsRulesJson`: answers at once; nil from an engine without it.
    func doorLabResultsRulesJson() throws -> String? {
        try optionalCall("labResultsRulesJson", [])
    }

    /// `labResultsRulesJson`'s answer read as ClinicalRulesVersion: a field this build does not know is ignored, an optional one left out is nil.
    static func readLabResultsRulesJson(_ text: String) throws -> ClinicalRulesVersion {
        try JSONDecoder().decode(ClinicalRulesVersion.self, from: Data(text.utf8))
    }

    /// `onboardingPlanJson`: answers at once; nil from an engine without it.
    func doorOnboardingPlanJson(ask: String) throws -> String? {
        try optionalCall("onboardingPlanJson", [ask])
    }

    /// `onboardingPlanJson`'s answer read as OnboardingPlanAnswer: a field this build does not know is ignored, an optional one left out is nil.
    static func readOnboardingPlanJson(_ text: String) throws -> OnboardingPlanAnswer {
        try JSONDecoder().decode(OnboardingPlanAnswer.self, from: Data(text.utf8))
    }

    /// `supplementDoseSaveJson`: answers at once; nil from an engine without it.
    func doorSupplementDoseSaveJson(ask: String) throws -> String? {
        try optionalCall("supplementDoseSaveJson", [ask])
    }

    /// `supplementDoseSaveJson`'s answer read as SupplementDoseSave: a field this build does not know is ignored, an optional one left out is nil.
    static func readSupplementDoseSaveJson(_ text: String) throws -> SupplementDoseSave {
        try JSONDecoder().decode(SupplementDoseSave.self, from: Data(text.utf8))
    }

    /// `supplementSearchJson`: answers at once; nil from an engine without it.
    func doorSupplementSearchJson(ask: String) throws -> String? {
        try optionalCall("supplementSearchJson", [ask])
    }

    /// `supplementSearchJson`'s answer read as SupplementSearch: a field this build does not know is ignored, an optional one left out is nil.
    static func readSupplementSearchJson(_ text: String) throws -> SupplementSearch {
        try JSONDecoder().decode(SupplementSearch.self, from: Data(text.utf8))
    }

    /// `phoneEdit`: answers at once; nil from an engine without it.
    func doorPhoneEdit(recordJson: String, editJson: String, shownEpoch: Int, shownUnits: String, shownLpaUnit: String, nowIso: String, deviceId: String, unitsJson: String) throws -> String? {
        try optionalCall("phoneEdit", [recordJson, editJson, shownEpoch, shownUnits, shownLpaUnit, nowIso, deviceId, unitsJson])
    }

    /// `phoneEdit`'s answer read as EditOutcome: a field this build does not know is ignored, an optional one left out is nil.
    static func readPhoneEdit(_ text: String) throws -> EditOutcome {
        try JSONDecoder().decode(EditOutcome.self, from: Data(text.utf8))
    }

    static func readFailedEvent(_ text: String) -> FailedEvent? {
        try? JSONDecoder().decode(FailedEvent.self, from: Data(text.utf8))
    }

    static func readSyncedEvent(_ text: String) -> SyncedEvent {
        SyncedEvent(rawValue: text)
    }
}
