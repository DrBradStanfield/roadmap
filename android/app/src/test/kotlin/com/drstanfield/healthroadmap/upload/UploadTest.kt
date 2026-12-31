package com.drstanfield.healthroadmap.upload

import com.drstanfield.healthroadmap.bridge.UploadView
import com.drstanfield.healthroadmap.bridge.UploadViewFiles
import com.drstanfield.healthroadmap.bridge.UploadViewSave
import org.junit.Assert.assertSame
import org.junit.Test

class UploadTest {
    @Test fun transitions() {
        val view = UploadView(
            summary = "", sections = emptyList(), files = UploadViewFiles("", emptyList()),
            notices = emptyList(), save = UploadViewSave("", false),
        )
        val first = Upload.Running("first", view)
        val next = Upload.Running("next", view)
        val start = Upload.Starting
        val end = Upload.Closed
        for ((from, event, expected) in listOf(
            Triple(start, start, start), Triple(start, first, first), Triple(start, end, end),
            Triple(first, start, first), Triple(first, next, next), Triple(first, end, end),
            Triple(end, start, end), Triple(end, next, end), Triple(end, end, end),
        )) assertSame(expected, transition(from, event))
    }
}
