package com.drstanfield.healthroadmap.screenings

import com.drstanfield.healthroadmap.bridge.FormField

val FormField.key: String get() = when (this) {
    is FormField.Choice -> key
    is FormField.Month -> key
    is FormField.Number -> key
    is FormField.Measurement -> metric
    is FormField.Unknown -> kind
}

val FormField.label: String get() = when (this) {
    is FormField.Choice -> label
    is FormField.Month -> label
    is FormField.Number -> label
    is FormField.Measurement -> label
    is FormField.Unknown -> ""
}

/** Empty for a question with no answer. */
val FormField.value: String get() = when (this) {
    is FormField.Choice -> value
    is FormField.Month -> value
    is FormField.Number -> value
    is FormField.Measurement, is FormField.Unknown -> ""
}
