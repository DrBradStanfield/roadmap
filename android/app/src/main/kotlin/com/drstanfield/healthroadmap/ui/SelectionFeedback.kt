package com.drstanfield.healthroadmap.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filterNotNull

@Composable
internal fun SelectionFeedback(selection: Any?) {
    val current = rememberUpdatedState(selection)
    val touch = LocalHapticFeedback.current
    LaunchedEffect(touch) {
        snapshotFlow { current.value }.drop(1).filterNotNull().collect {
            touch.performHapticFeedback(HapticFeedbackType.SegmentTick)
        }
    }
}
