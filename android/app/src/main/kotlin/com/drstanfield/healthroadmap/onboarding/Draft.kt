package com.drstanfield.healthroadmap.onboarding

import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage
import com.drstanfield.healthroadmap.entry.Unprinted
import kotlinx.serialization.Serializable

/** What the boxes of one question hold, as typed. Weight and metric height use `text`. */
@Serializable
data class Box(val us: Boolean, val text: String, val feet: String, val inches: String) : Unprinted() {
    companion object {
        fun empty(us: Boolean) = Box(us, "", "", "")
    }
}

/** `converted` is what the last unit switch showed for what the person `typed`. */
@Serializable
data class Switched(val typed: Box, val converted: Box)

/** A box filled from the record and left alone is not `edited`, and saves nothing in either unit. */
data class Typed(val box: Box, val edited: Boolean = false, val switched: Switched? = null) : Unprinted() {
    /** What the person typed, never the rounded number a unit switch shows for it. */
    val own: Box get() = switched?.takeIf { it.converted == box }?.typed ?: box
}

@Serializable
data class Birth(val year: Long?, val month: Long?) : Unprinted()

data class Draft(val sex: String?, val birth: Birth, val height: Typed, val weight: Typed) : Unprinted() {
    fun typed(step: OnboardingPlanPage): Typed = if (step == OnboardingPlanPage.WEIGHT) weight else height
    fun with(step: OnboardingPlanPage, typed: Typed): Draft = if (step == OnboardingPlanPage.WEIGHT) copy(weight = typed) else copy(height = typed)
}
