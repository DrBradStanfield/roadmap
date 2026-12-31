package com.drstanfield.healthroadmap.onboarding

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.drstanfield.healthroadmap.bridge.AlcoholWords
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.health.latestBirthMonth
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.erasures
import com.drstanfield.healthroadmap.record.problem
import com.drstanfield.healthroadmap.record.open
import java.time.Instant
import kotlinx.coroutines.launch

class AboutYouModel(private val store: RecordStore, private val judge: Judge = { store.questions.judge(it) }) : ViewModel() {
    var state: AboutYou by mutableStateOf(AboutYou.Showing())
        private set

    init {
        viewModelScope.launch { store.erasures.collect { send(AboutYouEvent.Erased) } }
    }

    fun send(event: AboutYouEvent) {
        val (next, effect) = transition(state, event)
        state = next
        if (effect != null) viewModelScope.launch { carryOut(effect, (next as? AboutYou.Height)?.question) }
    }

    /** A saved month the new year has not reached yet moves back to its latest. */
    fun pickYear(year: Long, now: Instant) {
        val latest = latestBirthMonth(year, now)
        val month = store.open?.profile?.birthMonth?.takeIf { it in latest + 1..12 }?.let { latest.toDouble() }
        send(AboutYouEvent.Picked(EngineEdit.Profile(birthYear = year.toDouble(), birthMonth = month)))
    }

    /** Filled in only in feet and inches, as the iPhone's wheels are. */
    fun openHeight() {
        val record = store.open ?: return
        viewModelScope.launch {
            val draft = store.questions.draft(record)
            val height = if (draft.height.box.us) draft.height else Typed(Box.empty(us = false))
            if (store.open?.health?.erase == record.health.erase) send(AboutYouEvent.HeightOpened(Question(OnboardingPlanPage.HEIGHT, record, draft.copy(height = height))))
        }
    }

    /** The alcohol suggestion's Dismiss. */
    fun askAboutAlcohol(words: AlcoholWords) {
        store.open?.let { send(AboutYouEvent.DismissTapped(words, it.seen)) }
    }

    private suspend fun carryOut(effect: AboutYouEffect, question: Question?) {
        when (effect) {
            is AboutYouEffect.Ask -> {
                val came = store.carryOut(effect.effect, question ?: return, judge)
                send(if (came is EntryEvent.Saved) AboutYouEvent.Saved else AboutYouEvent.Asked(came))
            }
            is AboutYouEffect.Save -> {
                val seen = effect.seen ?: store.open?.seen ?: return send(AboutYouEvent.NotSaved(SharedWords.NOT_SAVED))
                val problem = store.save(effect.edit, seen).problem
                send(if (problem == null) AboutYouEvent.Saved else AboutYouEvent.NotSaved(problem))
            }
        }
    }
}
