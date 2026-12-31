package com.drstanfield.healthroadmap.ui

import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SheetValue
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.LocalSaveableStateRegistry
import kotlinx.coroutines.launch

/** Stands over the page it was opened from. A swipe down, a tap above it and Back close it, but not while it is `busy`. `content` is given what closes it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BottomSheet(busy: Boolean, close: () -> Unit, content: @Composable (hide: () -> Unit) -> Unit) {
    val kept = LocalSaveableStateRegistry.current
    val held by rememberUpdatedState(busy)
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = { it != SheetValue.Hidden || !held })
    val scope = rememberCoroutineScope()
    ModalBottomSheet(close, sheetState = state, containerColor = MaterialTheme.colorScheme.background, contentColor = MaterialTheme.colorScheme.onBackground) {
        // A sheet's window has a registry of its own, which Android would keep outside the app.
        CompositionLocalProvider(LocalSaveableStateRegistry provides kept) {
            content { scope.launch { state.hide() }.invokeOnCompletion { if (!state.isVisible) close() } }
        }
    }
}
