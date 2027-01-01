package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.bridge.CloudStep.Status
import java.io.File
import com.drstanfield.healthroadmap.pageSize
import com.drstanfield.healthroadmap.OpenedFile
import com.drstanfield.healthroadmap.transition as fileTransition
import androidx.compose.ui.unit.IntSize
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.*
import org.junit.Test

/** US-83 AC4, US-73 AC12 */
class OriginalTest {
    @Test fun previewFitsAndBoundsTallPagesUS83AC66() {
        assertEquals(IntSize(600, 900), pageSize(200, 300, 600))
        assertEquals(IntSize(400, 10000), pageSize(400, 10000, 600))
        assertEquals(IntSize(2000, 4000), pageSize(500, 1000, 1000, 3f))
        assertEquals(IntSize(600, 300), pageSize(1200, 600, 600))
        assertEquals(IntSize(1, 4_000_000), pageSize(1, Int.MAX_VALUE, 600))
    }

    @Test fun openedFileTableUS83AC66() {
        val opened = OpenedFile.Open(6, { _, _, _ -> error("unexpected draw") }, {})
        val states = listOf(OpenedFile.Opening, opened, OpenedFile.Failed, OpenedFile.Closed)
        for (from in states) for (next in states) {
            val expected = if (from == OpenedFile.Opening || next == OpenedFile.Closed) next else from
            assertSame(expected, fileTransition(from, next))
        }
    }

    @Test fun viewerTable() {
        val loading = Original.Loading
        val showing = Original.Showing(File("copy"))
        val done = Original.Done
        val shared = Original.Shared(showing.file)
        for (from in listOf(Original.Idle, loading, showing, shared, done, Original.Kept) + Original.Problem.entries) {
            assertSame(Original.Idle, transition(from, Original.Idle))
            assertSame(from, transition(from, Original.Kept))
            assertSame(if (from is Original.Showing) from else loading, transition(from, loading))
            assertSame(if (from == loading) showing else from, transition(from, showing))
            assertSame(if (from == showing) shared else from, transition(from, shared))
            assertSame(when (from) { showing -> done; shared -> Original.Kept; else -> from }, transition(from, done))
            for (failure in Original.Problem.entries) {
                assertSame(if (from == loading || from is Original.Showing && failure == Original.Problem.Failed) failure else from,
                    transition(from, failure))
            }
        }
    }

    @Test fun aClosedCloudSaysWhy() {
        fun because(status: String, kind: String? = null) =
            notOpen(Status(status, problem = kind?.let { buildJsonObject { put("kind", it) } }))
        assertEquals(Original.Problem.Opening, because("connecting"))
        assertEquals(Original.Problem.SignIn, because("problem", "sign-in"))
        assertEquals(Original.Problem.Offline, because("problem", "busy"))
        assertEquals(Original.Problem.Offline, notOpen(null))
    }

    @Test fun onlyOneLeafInAnAllowedFolder() {
        val folders = setOf("Scans")
        assertTrue(allowedOriginal("Scans/a.pdf", folders))
        for (path in listOf("/Scans/a.pdf", "Scans/../a.pdf", "Scans/..", "Scans/.", "Scans/",
            "Scans/..\\a.pdf", "Scans//a.pdf", "Scans/a/b.pdf", "other/a.pdf", "a.pdf", "Scans/%2e%2e%2fa.pdf"))
            assertFalse(allowedOriginal(path, folders))
    }
}
