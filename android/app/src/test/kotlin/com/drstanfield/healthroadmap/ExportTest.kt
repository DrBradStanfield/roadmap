package com.drstanfield.healthroadmap

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Test

/** US-83 AC16 */
class ExportTest {
    @Test
    fun oneFileFromTapUntilReturn() {
        val file = File("first")
        val tap = ExportEvent.Start(file)
        val writing = Export.Writing(file)
        val sharing = Export.Sharing(file)
        val ready = ExportEvent.Ready(file)
        val again = ExportEvent.Start(File("another"))
        listOf(
            Triple(Export.Idle, tap, writing),
            Triple(writing, again, writing),
            Triple(writing, ready, sharing),
            Triple(writing, ExportEvent.Ready(again.file), writing),
            Triple(sharing, again, sharing),
            Triple(sharing, ExportEvent.Returned, Export.Idle),
            Triple(writing, ExportEvent.Returned, writing),
            Triple(Export.Failed, ExportEvent.Returned, Export.Failed),
            Triple(sharing, ExportEvent.End, Export.Idle),
            Triple(writing, ExportEvent.End, Export.Idle),
            Triple(Export.Idle, ready, Export.Idle),
            Triple(writing, ExportEvent.Error, Export.Failed),
            Triple(sharing, ExportEvent.Error, Export.Failed),
            Triple(Export.Failed, tap, writing),
        ).forEach { (before, event, after) -> assertEquals(after, transition(before, event)) }
    }
}
