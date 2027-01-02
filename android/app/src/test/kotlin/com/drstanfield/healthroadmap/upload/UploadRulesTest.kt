package com.drstanfield.healthroadmap.upload

import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class UploadRulesTest {
    /** US-83 AC51 */
    @Test fun reportBytesFollowThePagesAndForgetRemovesThem() {
        val folder = Files.createTempDirectory("scan").toFile()
        try {
            for (order in listOf("a", "ba", "bac")) {
                val pages = order.map { letter ->
                    val page = File(folder.child(), "source").apply { writeText(letter.toString()) }
                    HeldFile("page.jpg", "image/jpeg", page, false)
                }
                val scan = HeldFile("report.pdf", "application/pdf", File(folder.child(), "source"),
                    false, pages.sumOf { it.length }, pages)
                assertEquals(order, scan.bytes().bufferedReader().use { it.readText() })
                scan.forget()
                assertEquals(0, checkNotNull(folder.list()).size)
            }
        } finally {
            folder.deleteRecursively()
        }
    }

    @Test fun cameraFinishesOnce() {
        for ((from, launch, finish) in listOf(
            Triple(Shot.Ready, Shot.Waiting, Shot.Closed),
            Triple(Shot.Waiting, Shot.Waiting, Shot.Closed),
            Triple(Shot.Closed, Shot.Closed, Shot.Closed)
        )) {
            assertEquals(launch, from.transition(Shot.Event.Launch))
            assertEquals(finish, from.transition(Shot.Event.Finish))
        }
    }

    @Test fun cutsAtLinesThenSpacesAndLeavesNumbersAndPairsWhole() {
        for ((input, limit, result) in listOf(
            Triple("ab\ncd ef", 6, "ab"),
            Triple("ab cd", 3, "ab"),
            Triple("ab12.34", 5, "ab"),
            Triple("ab😀c", 3, "ab"),
            Triple("abc", 3, "abc"),
            Triple("abc", 0, "")
        )) assertEquals(result, cutPage(input, limit))
    }

    @Test fun boundsBeforeAllocating() {
        for ((size, scale, result) in listOf(
            Triple(100 to 50, 1.0, 100 to 50),
            Triple(100 to 50, 1.5, 150 to 75),
            Triple(300 to 600, 1.5, 100 to 200),
            Triple(Int.MAX_VALUE to 1, 1.0, 200 to 1)
        )) assertEquals(result, dimensions(size.first, size.second, 200, scale))
    }

    @Test fun neverTrustMemberPaths() {
        for (path in listOf("/x", "../x", "a/../x", "a\\..\\x", "C:/x", "\\x", "a\u0000b")) {
            assertEquals(false, insideArchive(path))
        }
        for (path in listOf("a/b.pdf", "a/..b.pdf", ".x")) assertEquals(true, insideArchive(path))
    }

    @Test fun unknownLengthCannotOverrun() {
        for (size in listOf(0, 1, 8192, 8193)) {
            val output = ByteArrayOutputStream()
            val input = ByteArray(size).inputStream()
            if (size <= 8192) assertEquals(size.toLong(), input.copyLimited(output, 8192))
            else {
                val failure = assertThrows(ReadFailure::class.java) { input.copyLimited(output, 8192) }
                assertEquals("tooLarge", failure.reason)
                assertEquals(8192, output.size())
            }
        }
        val failure = assertThrows(ReadFailure::class.java) { reading { error("private") } }
        assertNull(failure.cause)
        assertNull(failure.message)
    }
}
