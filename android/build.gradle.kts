buildscript {
    dependencies {
        classpath(libs.kotlin.gradle.plugin)
    }
}

plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.kotlin.compose) apply false
    alias(libs.plugins.kotlin.serialization) apply false
}

// The checkout can sit in a synced folder, so build output stays out of it, one folder per checkout.
val outputs = File(System.getProperty("user.home"), "Library/Caches/health-roadmap-android")
    .resolve("build-" + Integer.toHexString(rootDir.path.hashCode()))

allprojects {
    layout.buildDirectory = outputs.resolve(if (this == rootProject) "root" else name)
}
