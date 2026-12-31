package com.drstanfield.healthroadmap.health

import kotlinx.serialization.Serializable

@Serializable
class WelcomeWords(
    val title: String,
    val start: String,
    val education: String,
    val numbers: String,
    val record: String,
    val privacy: String,
    val recorded: String,
    val never: String,
    val steps: List<String>,
    val si: List<Example>,
    val conventional: List<Example>,
) {
    @Serializable
    class Example(val label: String, val value: String, val unit: String)
}
