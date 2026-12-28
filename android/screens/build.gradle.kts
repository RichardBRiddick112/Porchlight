plugins {
    kotlin("multiplatform")
    id("com.android.kotlin.multiplatform.library")
    kotlin("plugin.compose")
    kotlin("plugin.serialization")
    id("org.jetbrains.compose")
}

// The screens. Nothing in commonMain may know about Android, so that an iPhone app can use the same ones. Building them for a computer
// as well (`jvm`) guards that, and lets the tests draw every screen at any size without a phone.
kotlin {
    android { namespace = "com.porchlightha.screens"; compileSdk { version = release(37) { minorApiLevel = 2 } }; minSdk = 26; androidResources.enable = true }
    jvm()
    sourceSets {
        commonMain.dependencies {
            api("org.jetbrains.compose.runtime:runtime:1.13.0")
            api("org.jetbrains.compose.foundation:foundation:1.13.0")
            api("org.jetbrains.compose.ui:ui:1.13.0")
            implementation("org.jetbrains.compose.components:components-resources:1.13.0")
            api("org.jetbrains.kotlinx:kotlinx-serialization-json:1.11.0")
            api("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.11.0")
        }
        jvmTest.dependencies { implementation(kotlin("test")); implementation(compose.desktop.currentOs) }
    }
}
compose.resources { packageOfResClass = "com.porchlightha.screens.res" }

tasks.withType<Test>().configureEach { maxParallelForks = 4; environment("SHOTS", System.getenv("SHOTS").orEmpty()) }
