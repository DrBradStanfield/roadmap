package com.drstanfield.healthroadmap.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.engine.measurement
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.health.WelcomeWords
import com.drstanfield.healthroadmap.onboarding.FirstRun
import com.drstanfield.healthroadmap.onboarding.LOOP_MS
import com.drstanfield.healthroadmap.onboarding.SCENE_MS
import com.drstanfield.healthroadmap.onboarding.US
import com.drstanfield.healthroadmap.onboarding.WelcomeFrame
import com.drstanfield.healthroadmap.onboarding.welcomeFrame
import kotlin.math.sin

@Composable
internal fun WelcomePage(
    state: FirstRun,
    words: QuestionWords,
    units: suspend () -> String?,
    start: () -> Unit,
) {
    val copy = words.welcomeWords
    val locale = LocalConfiguration.current.locales[0]
    val examples by produceState(if (locale.measurement() == "ussystem") copy.conventional else copy.si, locale) {
        when (units()) {
            US -> value = copy.conventional
            "si" -> value = copy.si
            else -> Unit
        }
    }
    Column(Modifier.fillMaxSize().navigationBarsPadding().padding(horizontal = 28.dp).padding(bottom = 12.dp)) {
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
            val wide = maxWidth.value >= 280 * LocalDensity.current.fontScale
            val frame = if (still() || !wide || LocalDensity.current.fontScale > 1.12f) WelcomeFrame.Still else movingFrame()
            Column(
                Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(vertical = 12.dp),
                Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
                Alignment.CenterHorizontally,
            ) {
                Logo(frame)
                Text(copy.title, Modifier.semantics { heading() }, textAlign = TextAlign.Center, style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
                Story(frame, copy, words.phoneWords.place, examples, wide)
                Text(copy.education, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        val ready = state is FirstRun.Welcome
        val sync = LocalSync.current
        Foot((state as? FirstRun.Welcome)?.words) {
            MainButton(phoneWord("welcome.start"), ready && (sync == null || sync.status.status == "onPhone" && sync.canStart), start)
            if (ready && sync != null) SyncButton(existing = true)
        }
    }
}

@Composable
private fun movingFrame(): WelcomeFrame {
    val loop = rememberInfiniteTransition(label = "welcome")
    val ms by loop.animateFloat(0f, LOOP_MS.toFloat(), infiniteRepeatable(tween(LOOP_MS, easing = LinearEasing)), label = "story")
    val frame by remember(loop) { derivedStateOf { welcomeFrame(ms.toInt()) } }
    return frame
}

private fun Int.progress(start: Int, duration: Int) = ((this - start).toFloat() / duration).coerceIn(0f, 1f)

@Composable
private fun Logo(frame: WelcomeFrame) {
    val ms = when (frame) {
        is WelcomeFrame.Numbers -> frame.ms
        is WelcomeFrame.Privacy -> SCENE_MS - frame.ms
        else -> SCENE_MS
    }
    val pulse = if (frame is WelcomeFrame.Numbers) sin(Math.PI * ms.progress(0, 500)).toFloat() else 0f
    Box(Modifier.size(100.dp).graphicsLayer {
        alpha = ms.progress(0, 320)
        scaleX = .6f + .4f * ms.progress(0, 400) + .08f * pulse
        scaleY = scaleX
    }) {
        Image(painterResource(R.drawable.logo), null, Modifier.fillMaxSize())
        Image(painterResource(R.drawable.logo_heart), null, Modifier.fillMaxSize().graphicsLayer {
            transformOrigin = TransformOrigin(.6f, .24f)
            scaleX = 1f + .25f * pulse
            scaleY = scaleX
        })
    }
}

@Composable
private fun Story(frame: WelcomeFrame, words: WelcomeWords, place: String, examples: List<WelcomeWords.Example>, wide: Boolean) {
    val tint = MaterialTheme.colorScheme.primary
    val panel = Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp))
        .background(Brush.verticalGradient(listOf(tint.copy(alpha = .10f), tint.copy(alpha = .03f))))
    // One stable description, moving or still, so nothing reads out the made-up measurements as the person's own.
    val description = listOf(phoneWord("welcome.numbers"), phoneWord("welcome.record"), words.privacy, place, words.never).joinToString(". ")
    val told = Modifier.clearAndSetSemantics { contentDescription = description }
    if (frame == WelcomeFrame.Still) {
        Column(panel.then(told).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Readings(words, examples, wide, WelcomeFrame.Numbers(SCENE_MS))
            Readings(words, examples, wide, WelcomeFrame.Record(SCENE_MS))
            Privacy(words, place, SCENE_MS)
        }
        return
    }
    Box(panel.heightIn(min = (236 * LocalDensity.current.fontScale.coerceAtLeast(1f)).dp).then(told)) {
        when (frame) {
            is WelcomeFrame.Numbers -> Scene(frame.ms) { Readings(words, examples, wide, frame) }
            is WelcomeFrame.Record -> Scene(frame.ms) { Readings(words, examples, wide, frame) }
            is WelcomeFrame.Privacy -> Scene(frame.ms) { Privacy(words, place, frame.ms) }
            WelcomeFrame.Still -> Unit
        }
    }
}

@Composable
private fun Scene(ms: Int, content: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxWidth().graphicsLayer {
            val entering = 1f - ms.progress(0, 250)
            val leaving = ms.progress(SCENE_MS - 250, 250)
            alpha = 1f - entering - leaving
        }.drawWithContent {
            val travel = 1f - ms.progress(0, 250) - ms.progress(SCENE_MS - 250, 250)
            translate(left = travel * size.width) { this@drawWithContent.drawContent() }
        }.padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) { content() }
}

@Composable
private fun Readings(words: WelcomeWords, examples: List<WelcomeWords.Example>, wide: Boolean, frame: WelcomeFrame) {
    StoryHeading(if (frame is WelcomeFrame.Record) phoneWord("welcome.record") else phoneWord("welcome.numbers"))
    examples.forEachIndexed { index, example ->
        val shown = when (frame) {
            is WelcomeFrame.Numbers -> frame.ms.progress(200 + index * 400, 450)
            is WelcomeFrame.Record -> frame.ms.progress(450 + index * 400, 450)
            else -> 1f
        }
        val plate = Modifier.fillMaxWidth().graphicsLayer {
            alpha = shown
            if (frame is WelcomeFrame.Record) translationY = size.height * (1 - shown)
            else {
                scaleX = .85f + .15f * shown
                scaleY = scaleX
            }
        }.background(MaterialTheme.colorScheme.surface, RoundedCornerShape(12.dp)).padding(10.dp)
        val label = if (frame is WelcomeFrame.Record) words.steps[index] else example.label
        Row(plate, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ReadingIcon(if (frame is WelcomeFrame.Record) (index + 1) % 3 else index)
            Column(Modifier.weight(1f)) {
                Text(label, style = MaterialTheme.typography.bodyMedium, fontWeight = if (frame is WelcomeFrame.Record) FontWeight.Medium else FontWeight.Normal)
                if (!wide) ReadingResult(frame, example)
            }
            if (wide) ReadingResult(frame, example)
        }
    }
}

@Composable
private fun ReadingResult(frame: WelcomeFrame, example: WelcomeWords.Example) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        if (frame is WelcomeFrame.Record) {
            Caption(phoneWord("welcome.recorded"))
            Icon(painterResource(R.drawable.check_circle), null, Modifier.size(18.dp), tint = Color(0xff219653))
        } else {
            Text(example.value, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
            Caption(example.unit)
        }
    }
}

@Composable
private fun ReadingIcon(index: Int) {
    val (icon, color) = when (index) {
        0 -> R.drawable.topic_weight to Color(0xffa855f7)
        1 -> R.drawable.topic_blood_pressure to Color(0xffef4444)
        else -> R.drawable.topic_cholesterol to MaterialTheme.colorScheme.primary
    }
    Icon(painterResource(icon), null, Modifier.size(22.dp), tint = color)
}

@Composable
private fun StoryHeading(title: String) {
    Text(title, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
}

@Composable
private fun Caption(text: String) {
    Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall, textAlign = TextAlign.Center)
}

@Composable
private fun Privacy(words: WelcomeWords, place: String, ms: Int) {
    StoryHeading(words.privacy)
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
        PhoneLock(ms)
        Caption(place)
        Text(
            words.never,
            Modifier.background(MaterialTheme.colorScheme.surface, RoundedCornerShape(24.dp)).padding(horizontal = 14.dp, vertical = 8.dp),
            color = MaterialTheme.colorScheme.primary,
            textAlign = TextAlign.Center,
            style = MaterialTheme.typography.bodyMedium,
            fontWeight = FontWeight.SemiBold,
        )
    }
}

@Composable
private fun PhoneLock(ms: Int) {
    val tint = MaterialTheme.colorScheme.primary
    val surface = MaterialTheme.colorScheme.surface
    Canvas(Modifier.size(80.dp)) {
        val unit = size.width / 80f
        fun point(x: Int, y: Int) = Offset(x * unit, y * unit)
        fun rect(w: Int, h: Int) = Size(w * unit, h * unit)
        val edge = Stroke(width = 3 * unit)
        val corners = CornerRadius(7 * unit)
        drawRoundRect(surface, point(10, 5), rect(40, 70), corners)
        drawRoundRect(tint, point(10, 5), rect(40, 70), corners, style = edge)
        drawLine(tint, point(24, 68), point(36, 68), 3 * unit)
        drawLine(tint, point(24, 12), point(36, 12), 3 * unit)
        val link = ms.progress(400, 600)
        drawLine(tint, point(24, 40), point(24, 40) + Offset(27 * unit * link, 0f), 3 * unit)
        val closed = ms.progress(1100, 400)
        val top = point(44, 18) + Offset(0f, 9 * unit * closed)
        drawRoundRect(surface, top, rect(18, 22), corners)
        drawRoundRect(tint, top, rect(18, 22), corners, style = edge)
        drawRoundRect(tint, point(37, 37), rect(32, 24), CornerRadius(5 * unit))
        drawCircle(surface, 3 * unit, point(53, 47))
        drawLine(surface, point(53, 47), point(53, 54), 3 * unit)
    }
}
