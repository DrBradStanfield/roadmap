package com.drstanfield.healthroadmap

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@Composable
fun RecordScreen(state: RecordState) {
    Scaffold(Modifier.fillMaxSize()) { edges ->
        LazyColumn(contentPadding = edges, modifier = Modifier.padding(horizontal = 20.dp)) {
            when (state) {
                RecordState.Loading -> item { Text("Loading") }
                RecordState.Failed -> item { Text("Something went wrong as the app started. Close it and open it again.") }
                is RecordState.Ready -> {
                    item { Text("Engine ${state.version}", style = MaterialTheme.typography.headlineSmall) }
                    items(state.topics) { Text(it, Modifier.padding(top = 8.dp), style = MaterialTheme.typography.titleMedium) }
                    items(state.rows) { Text(it, Modifier.padding(top = 4.dp), style = MaterialTheme.typography.bodyMedium) }
                }
            }
        }
    }
}
