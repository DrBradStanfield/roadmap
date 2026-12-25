import SwiftUI

extension OnboardingView {
    func begin() async {
        guard mode == .starting else { return }
        guard let data = store.myData else { return send(.began(nil)) }
        fromHealth = OnboardingSteps.decode(fromHealthNames)
        if onlyMissing || afterErase { healthAsked = true }
        // Cloud records and erased records keep their own units, even on resume.
        let ownUnits = onlyMissing || afterErase || store.cloudErase != nil
        let hasValues = data.profile.sex != nil || data.profile.birthYear != nil || data.profile.height != nil
            || (data.vitals + data.bloodTests + [data.psa]).contains { $0.latest != nil }
        let engineUnits = hasValues || ownUnits ? nil : await store.regionUnits()
        if let units = OnboardingSteps.regionUnits(hasValues: hasValues, onlyMissing: ownUnits, current: data.unitSystem, engine: engineUnits) {
            _ = await store.apply(.units(units))
            // `onDisappear` unpins only a begun run.
            guard !Task.isCancelled, mode == .starting else { return }
        }
        answers.height.us = recordUnits(.height) == "conventional"
        answers.weight.us = recordUnits(.weight) == "conventional"
        await prefill(from: HealthCharacteristics.none)
        let first = await firstPage()
        guard !Task.isCancelled, mode == .starting else { return }
        // Pinned as it shows so each answer checks against the record shown.
        send(.began(first))
    }

    private func firstPage() async -> OnboardingFlow.Page? {
        return await replan().map { .init(step: $0.first) }
    }

    var planAsk: OnboardingPlan.Ask? {
        guard let profile else { return nil }
        return .init(profile: .init(sex: profile.sex != nil, birth: OnboardingSteps.birthKept(profile), height: profile.height != nil),
                     hasWeight: recordWeight != nil, weightDay: weightRow?.latest?.day, today: DayText.iso(.now),
                     healthAsked: healthAsked, onlyMissing: onlyMissing, fromHealth: fromHealth)
    }

    @discardableResult
    func replan() async -> OnboardingPlan? {
        let settled = await OnboardingPlan.settled(current: { planAsk }, answer: { await store.engine.onboardingPlan($0) })
        let answer = settled ?? .plain
        let shown = afterErase ? answer.withoutHealthPage() : answer
        plan = shown
        return settled == nil ? nil : shown
    }

    private func restart() async {
        store.repinScreen()
        answers.forget(whatIsNotIn: profile)
        // "From Apple Health" only on an answer the record still holds.
        fromHealth = fromHealth.filter { step in
            switch step {
            case .sex: profile?.sex != nil
            case .birth: profile.map { OnboardingSteps.birthKept($0) } ?? false
            case .height: profile?.height != nil
            case .weight: recordWeight != nil
            case .health, .review: false
            }
        }
        await prefill(from: HealthCharacteristics.none)
        send(.replanned(await firstPage()))
    }

    func send(_ event: OnboardingFlow.Event) {
        let (next, effects) = OnboardingFlow.transition(mode, event)
        if let from = mode.step, let to = next.step, from != to {
            withAnimation(.snappy) { mode = next }
        } else {
            mode = next
        }
        effects.forEach(run)
    }

    private func run(_ effect: OnboardingFlow.Effect) {
        switch effect {
        case .pin: store.pinScreen()
        case .repin: store.repinScreen()
        case .unpin: store.unpinScreen()
        case .finish: finish()
        case .connect: Task { await connect() }
        case .restart: Task { await restart() }
        case .save(let step): Task { await land(await save(step), step) }
        // “Replace it” is a FHIR correction of today's weight, never a removal.
        case .replace(let replace): Task { await land(.replaced(await store.apply(.correct(id: replace.id, value: replace.value))), .weight) }
        }
    }

    private func connect() async {
        let heightBefore = profile?.height
        let weightBefore = recordWeight
        await health.connect()
        // Only once Apple Health has answered: a quit inside its sheet asks again.
        healthAsked = true
        let given = health.characteristics()
        if profile?.sex == nil, given.sex != nil { fromHealth.insert(.sex) }
        if profile?.birthYear == nil, given.birthYear != nil { fromHealth.insert(.birth) }
        if heightBefore == nil, profile?.height != nil { fromHealth.insert(.height) }
        if weightBefore == nil, recordWeight != nil { fromHealth.insert(.weight) }
        await prefill(from: given)
        // Sex and birth share one edit. If refused, both are asked.
        if let profile, let edit = OnboardingSteps.healthEdit(given, profile: profile), await store.apply(edit) != .saved() {
            fromHealth.subtract([.sex, .birth])
        }
        send(.connected(next: await next(after: .health)))
    }

    private func prefill(from health: HealthCharacteristics) async {
        answers.sex = profile?.sex ?? health.sex ?? answers.sex
        let kept = profile.flatMap { OnboardingSteps.birthKept($0) ? $0 : nil }
        if let year = kept?.birthYear ?? health.birthYear {
            answers.birthYear = year
            answers.birthMonth = kept?.birthMonth ?? health.birthMonth ?? answers.birthMonth
            answers.birthAnswered = true
        }
        for (step, path) in [(OnboardingStep.height, \Answers.height), (.weight, \Answers.weight)] where !answers[keyPath: path].edited {
            let (recorded, recordUnits) = (recorded(step), recordUnits(step))
            await update(path) { await $0.show(recorded, recordUnits: recordUnits, convert: store.convert) }
        }
    }

    var summaryLines: [(step: OnboardingStep, text: String, spoken: String)] {
        guard let profile else { return [] }
        let weight = weightRow.flatMap { row in row.latest.map { (value: $0.value, unit: row.unit) } }
        return OnboardingStep.questions.filter(plan.supplied.contains).map {
            let text = OnboardingSteps.summary($0, profile: profile, weight: weight) ?? ""
            return ($0, text, OnboardingSteps.spoken($0, text: text, profile: profile))
        }
    }

    /// The record's height or weight, in `recordUnits(step)`.
    private func recorded(_ step: OnboardingStep) -> Double? {
        step == .weight ? recordWeight : profile?.height.flatMap(Double.init)
    }

    private var recordWeight: Double? { weightRow?.latest.flatMap { Double($0.value) } }

    private func save(_ step: OnboardingStep) async -> OnboardingFlow.SaveOutcome {
        switch await OnboardingSteps.change(
            for: step, answers: answers, profile: profile, recordWeight: recordWeight, recordUnits: recordUnits(step),
            staleWeight: staleWeight, confirmedWeight: confirmedWeight, today: DayText.iso(.now), convert: store.convert) {
        case .stay: return .stay
        case .unchanged: return .unchanged
        case .edit(let edit, let typed): return .applied(await store.apply(edit), typed: typed)
        }
    }

    /// Confirm the stored kilograms, even when the screen shows rounded pounds.
    private func confirmedWeight() async -> RecordEdit? {
        guard let id = weightRow?.latest?.id, let json = store.readable?.json,
              let kg = await OnboardingSteps.storedKilograms(rowId: id, recordJSON: json, engine: store.engine, deviceId: store.deviceId) else { return nil }
        return OnboardingSteps.confirmedWeight(kilograms: kg, now: .now)
    }

    /// The save stays claimed while the engine plans.
    private func land(_ outcome: OnboardingFlow.SaveOutcome, _ step: OnboardingStep) async {
        let landing = OnboardingFlow.landing(outcome, step: step, moved: !store.pinStillShown)
        send(.landed(landing, next: await next(after: step)))
    }

    private func next(after step: OnboardingStep) async -> OnboardingStep? {
        return await replan()?.next[step]
    }

    /// For entry only. The record's units stay as they are.
    func chooseUnits(us: Bool, on step: OnboardingStep) {
        send(.wordsStale)
        let path: WritableKeyPath<Answers, TypedAnswer> = step == .weight ? \.weight : \.height
        let (recorded, recordUnits) = (recorded(step), recordUnits(step))
        // Count in the tap so a later tap wins over this conversion.
        let tapped = answers[keyPath: path].tapped()
        Task {
            await update(path, from: tapped) { await $0.switchUnits(toUS: us, recorded: recorded, recordUnits: recordUnits, convert: store.convert) }
            focus = firstField(step)
        }
    }

    /// `start` is the box as the tap left it. Never apply a conversion over
    /// a keystroke or another unit switch.
    private func update(_ path: WritableKeyPath<Answers, TypedAnswer>, from start: TypedAnswer? = nil, _ change: (inout TypedAnswer) async -> Void) async {
        let before = start ?? answers[keyPath: path]
        var after = before
        await change(&after)
        answers[keyPath: path].land(after, from: before)
    }

    func previous(_ page: OnboardingFlow.Page) -> OnboardingFlow.Page? {
        page.fromSummary ? .init(step: .review) : plan.previous[page.step].map { .init(step: $0) }
    }
}
