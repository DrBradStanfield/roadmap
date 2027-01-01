package com.drstanfield.healthroadmap.ui

import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.EnginePorts
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.engine.packagedWords
import com.drstanfield.healthroadmap.onboarding.onMain
import com.drstanfield.healthroadmap.record.RecordFile
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.StoreStage
import com.drstanfield.healthroadmap.record.settled
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test

class LiveLabelTest : DeletePages() {
    /** US-83 AC57 */
    @Test fun theRunningEnginesLabelIsDrawn() {
        files.record.writeText(StoreStage.sample)
        val change = "\nHealthEngine = Object.assign({}, HealthEngine, {phoneWordsJson: () => ({ok:true, value:JSON.stringify({common:{units:'Measures'}})})}); void 0"
        store = RecordStore(RecordFile(files.folder, files.disk), null, null, null, packagedWords = instrumentation.targetContext.assets::packagedWords) {
            EngineHost.open(appText("engine-host.js"), appText("health-engine.js") + change, EnginePorts())
        }
        runBlocking { store.settled() }
        held = onMain { Held() }
        draw()
        waitFor("My health")
        stage.onNodeWithContentDescription("Settings").performClick()
        waitFor("Measures")
        assertEquals(0, count(hasText("Units")))
    }
}
