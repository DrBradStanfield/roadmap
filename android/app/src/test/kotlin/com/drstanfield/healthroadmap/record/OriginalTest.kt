package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.bridge.CloudStep.Status
import java.io.File
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.*
import org.junit.Test

/** US-83 AC4, US-73 AC12 */
class OriginalTest {
    /** US-83 AC53 */
    @Test fun chooseAgainOnlyForTheOriginal() {
        val retry = setOf(Original.Problem.Absent, Original.Problem.Missing, Original.Problem.Changed)
        for (problem in Original.Problem.entries) assertEquals(problem in retry, problem.canChoose)
    }

    @Test fun viewerTable() {
        val loading = Original.Loading
        val showing = Original.Showing(File("copy"))
        val done = Original.Done
        for (from in listOf(Original.Idle, loading, showing, done) + Original.Problem.entries) {
            assertSame(if (from is Original.Showing) from else loading, transition(from, loading))
            assertSame(if (from == loading) showing else from, transition(from, showing))
            assertSame(if (from == showing) done else from, transition(from, done))
            for (failure in Original.Problem.entries) {
                assertSame(if (from == loading || from == showing && failure in setOf(Original.Problem.NoViewer, Original.Problem.Failed)) failure else from,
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
