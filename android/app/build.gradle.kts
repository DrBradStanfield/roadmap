import java.util.Properties
import javax.inject.Inject

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

val repo: File = rootDir.parentFile

val updateTiming = Properties().apply {
    repo.resolve("packages/health-core/src/__fixtures__/engine-update.properties").inputStream().use { load(it) }
}
val healthConnect = false

android {
    namespace = "com.drstanfield.healthroadmap"
    compileSdk = 37
    buildToolsVersion = "37.0.0"

    defaultConfig {
        buildConfigField("boolean", "DROPBOX_SYNC", "false")
        buildConfigField("boolean", "GOOGLE_DRIVE_SYNC", "false")
        applicationId = "com.drstanfield.healthroadmap"
        buildConfigField("boolean", "CHAT_ENABLED", "false")
        buildConfigField("boolean", "UPLOADS_ENABLED", "false")
        buildConfigField("boolean", "INBOX_ENABLED", "false")
        val drive = repo.resolve("packages/health-core/src/drive-rest-files.ts").readLines()
        for (name in listOf("GOOGLE_DRIVE_SCOPE", "DRIVE_API")) {
            val value = drive.single { it.startsWith("export const $name = ") }.split("'")[1]
            buildConfigField("String", name, "\"$value\"")
        }
        fun table(lines: List<String>, name: String): String {
            val declaration = lines.single { it.startsWith("const $name: ") }
            return declaration.substringAfter("new Set([").substringBefore("])").replace("'", "\"")
        }
        val adapter = repo.resolve("packages/health-core/src/adapter.ts").readLines()
        buildConfigField("int[]", "REFUSED_STATUSES", "new int[]{${table(adapter, "REFUSED_STATUSES")}}")
        buildConfigField("String[]", "DRIVE_LIMITS", "new String[]{${table(drive, "LIMITS")}}")
        minSdk = 28
        targetSdk = 37
        buildConfigField("boolean", "ENGINE_UPDATES", "false")
        buildConfigField("long", "UPDATE_CHECK_SECONDS", updateTiming.getProperty("checkSeconds").toLong().toString() + "L")
        buildConfigField("long", "UPDATE_MAX_MINUTES", updateTiming.getProperty("maxMinutes") + "L")
        buildConfigField("long", "UPDATE_PULL_MILLIS", updateTiming.getProperty("pullMillis") + "L")
        buildConfigField("long", "UPDATE_QUIET_MILLIS", updateTiming.getProperty("quietMillis").toLong().toString() + "L")
        buildConfigField("boolean", "HEALTH_CONNECT", healthConnect.toString())
        versionCode = 1
        versionName = "0.1"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        buildConfig = true
        compose = true
    }

    sourceSets.named("main") {
        kotlin.directories += rootDir.resolve("bridge/generated").path
    }
    sourceSets.named("test") {
        kotlin.directories += file("src/sharedTest/kotlin").path
        resources.directories += repo.resolve("packages/health-core/src/__fixtures__").path
    }
    sourceSets.named("androidTest") {
        kotlin.directories += file("src/sharedTest/kotlin").path
        assets.directories += repo.resolve("packages/health-core/src/__fixtures__").path
    }
}

abstract class CopyAsset @Inject constructor(private val files: FileSystemOperations) : DefaultTask() {
    @get:InputFile
    abstract val source: RegularFileProperty

    @get:Input
    abstract val asset: Property<String>

    @get:OutputDirectory
    abstract val folder: DirectoryProperty

    @TaskAction
    fun copy() {
        files.sync {
            from(source) { rename { asset.get() } }
            into(folder)
        }
    }
}

/** The iPhone's own made-up record (its `--demo-sample`), so both phones can be compared on the same rows. */
abstract class SampleRecord : DefaultTask() {
    @get:InputFile
    abstract val source: RegularFileProperty

    @get:OutputDirectory
    abstract val folder: DirectoryProperty

    @TaskAction
    fun write() {
        val quote = "\"\"\""
        val record = source.get().asFile.readText().substringAfter("#$quote", "").substringBefore("$quote#")
        check(record.trimStart().startsWith("{")) { "DemoSample.swift holds no record" }
        folder.file("sample-record.json").get().asFile.writeText(record)
    }
}

/** What Node answers for the engine being packed, over every golden record. */
abstract class EngineAnswers @Inject constructor(private val processes: ExecOperations) : DefaultTask() {
    @get:InputFiles
    abstract val sources: ConfigurableFileCollection

    @get:Internal
    abstract val repo: DirectoryProperty

    @get:OutputDirectory
    abstract val folder: DirectoryProperty

    @TaskAction
    fun answer() {
        processes.exec {
            workingDir(repo)
            commandLine("node_modules/.bin/tsx", "android/scripts/engine-answers.ts", folder.get().asFile.path)
        }
    }
}

val engine = repo.resolve("ios/HealthRoadmap/Engine/health-engine.js")
val sample = repo.resolve("docs/examples/health-roadmap.sample.json")
if (!engine.exists()) logger.warn("The engine is not built. Run: node ios/scripts/build-engine.mjs")

val engineAsset = tasks.register<CopyAsset>("engineAsset") {
    source = engine
    asset = "health-engine.js"
}
val engineFacts = tasks.register<CopyAsset>("engineFacts") {
    source = engine.resolveSibling("health-engine.json")
    asset = "health-engine.json"
}
val enginePins = tasks.register<CopyAsset>("enginePins") {
    source = repo.resolve("ios/engine/signing-keys.json")
    asset = "engine-pins.json"
}
val sampleAsset = tasks.register<SampleRecord>("sampleAsset") {
    source = repo.resolve("ios/HealthRoadmap/App/DemoSample.swift")
}
val syncPage = tasks.register<CopyAsset>("syncPage") {
    source = repo.resolve("packages/health-core/src/__fixtures__/sync-page.json")
    asset = "sync-page.json"
}
val sharedConstants = tasks.register<CopyAsset>("sharedConstants") {
    source = repo.resolve("packages/health-core/src/__fixtures__/shared-constants.json")
    asset = "shared-constants.json"
}
val fitnessRules = tasks.register<CopyAsset>("fitnessRules") {
    source = repo.resolve("packages/health-core/src/__fixtures__/fitness-rules.json")
    asset = "fitness-rules.json"
}
val chatConstants = tasks.register<CopyAsset>("chatConstants") {
    source = repo.resolve("packages/health-core/src/__fixtures__/shared-chat.json")
    asset = "shared-chat.json"
}
val originals = tasks.register<CopyAsset>("originals") {
    source = repo.resolve("packages/health-core/src/__fixtures__/originals.json")
    asset = "originals.json"
}
val productControls = tasks.register<CopyAsset>("productControls") {
    source = repo.resolve("packages/health-core/src/__fixtures__/product-controls.json")
    asset = "product-controls.json"
}
val productPhotos = fileTree(repo.resolve("ios/HealthRoadmap/Assets.xcassets")) {
    include("supplement-*.imageset/*.jpg", "supplement-*.imageset/*.png")
}.files.sortedBy { it.name }.mapIndexed { index, photo ->
    tasks.register<CopyAsset>("productPhoto$index") {
        source = photo
        asset = photo.name
    }
}
val pageWords = tasks.register<CopyAsset>("pageWords") {
    source = repo.resolve("packages/health-core/src/__fixtures__/page-words.json")
    asset = "page-words.json"
}
val phoneWords = tasks.register<CopyAsset>("phoneWords") {
    source = repo.resolve("packages/health-core/src/__fixtures__/phone-words.json")
    asset = "phone-words.json"
}
val engineAnswers = tasks.register<EngineAnswers>("engineAnswers") {
    repo = rootDir.parentFile
    sources.from(
        engine,
        sample,
        rootDir.resolve("scripts"),
        file("src/androidTest/assets/pins.js"),
        rootDir.resolve("../packages/health-core/src/chat-records.test-helpers.ts"),
        rootDir.resolve("../ios/engine/fixtures.mjs"),
        rootDir.resolve("../ios/engine/screen-golden.test-helpers.ts"),
    )
}

androidComponents {
    onVariants { variant ->
        val manifest = if (healthConnect) "healthConnect" else "noHealthConnect"
        variant.sources.manifests.addStaticManifestFile("src/$manifest/AndroidManifest.xml")
        variant.sources.assets?.addGeneratedSourceDirectory(syncPage, CopyAsset::folder)
        variant.sources.assets?.addGeneratedSourceDirectory(engineAsset, CopyAsset::folder)
        variant.sources.assets?.addGeneratedSourceDirectory(engineFacts, CopyAsset::folder)
        variant.sources.assets?.addGeneratedSourceDirectory(enginePins, CopyAsset::folder)
        variant.sources.assets?.addGeneratedSourceDirectory(originals, CopyAsset::folder)
        variant.sources.assets?.addGeneratedSourceDirectory(productControls, CopyAsset::folder)
        productPhotos.forEach { variant.sources.assets?.addGeneratedSourceDirectory(it, CopyAsset::folder) }
        variant.sources.assets?.addGeneratedSourceDirectory(pageWords, CopyAsset::folder)
        variant.sources.assets?.addGeneratedSourceDirectory(phoneWords, CopyAsset::folder)
        variant.sources.assets?.addGeneratedSourceDirectory(sharedConstants, CopyAsset::folder)
        if (healthConnect) variant.sources.assets?.addGeneratedSourceDirectory(fitnessRules, CopyAsset::folder)
        variant.sources.assets?.addGeneratedSourceDirectory(chatConstants, CopyAsset::folder)
        variant.sources.assets?.addGeneratedSourceDirectory(sampleAsset, SampleRecord::folder)
        variant.androidTest?.sources?.assets?.addGeneratedSourceDirectory(engineAnswers, EngineAnswers::folder)
    }
}

dependencies {
    implementation(platform(libs.compose.bom))
    implementation(libs.activity.compose)
    implementation(libs.health.connect)
    implementation(libs.compose.material3)
    implementation(libs.coroutines.android)
    implementation("com.google.android.gms:play-services-auth:22.0.0")
    implementation(libs.quickjs)
    implementation("com.google.crypto.tink:tink:1.7.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation(libs.serialization.json)

    testImplementation(libs.junit)
    androidTestImplementation(libs.androidx.junit)
    androidTestImplementation(libs.androidx.runner)
    androidTestImplementation(platform(libs.compose.bom))
    androidTestImplementation(libs.compose.ui.test)
    constraints { androidTestImplementation(libs.espresso) { because("the one Compose asks for calls a method Android 17 lacks") } }
}
