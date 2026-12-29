import java.util.Properties

plugins {
    id("com.android.application")
    kotlin("plugin.compose")
}

// Signs the app when there's a keystore.properties next to this folder, or at the place in PORCHLIGHT_KEYSTORE. See README.md.
val signing = Properties().apply {
    val file = System.getenv("PORCHLIGHT_KEYSTORE")?.let(::File) ?: rootProject.file("keystore.properties")
    if (file.exists()) { file.inputStream().use(::load); setProperty("folder", file.absoluteFile.parent) }
}

android {
    namespace = "com.porchlightha.app"
    compileSdk { version = release(37) { minorApiLevel = 2 } }
    defaultConfig {
        applicationId = "com.porchlightha.app"
        minSdk = 26
        // From 37 on, phones ask people before an app may reach the home network (ACCESS_LOCAL_NETWORK). Add that question before raising this.
        targetSdk = 36
        versionCode = 4
        versionName = "2.2.0"
        // Someone with their own copy of Porchlight Cloud builds the app with -Pcloud=https://…
        buildConfigField("String", "CLOUD", "\"${providers.gradleProperty("cloud").getOrElse("https://users.porchlightha.com").trimEnd('/')}\"")
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }
    buildFeatures { buildConfig = true }
    if (!signing.isEmpty) signingConfigs.create("own") {
        storeFile = File(signing.getProperty("folder"), signing.getProperty("storeFile"))
        storePassword = signing.getProperty("storePassword")
        keyAlias = signing.getProperty("keyAlias")
        keyPassword = signing.getProperty("storePassword")
    }
    buildTypes {
        release {
            // The app is small, and this way it's the same code that the tests ran.
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("own")
        }
    }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    lint { warningsAsErrors = false; abortOnError = true }
}

dependencies {
    implementation(project(":screens"))
    implementation("androidx.activity:activity-compose:1.13.1")
    implementation("androidx.webkit:webkit:1.18.0") // sends web pages through the tunnel
    implementation("com.squareup.okhttp3:okhttp:5.5.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
    implementation("org.unifiedpush.android:embedded-fcm-distributor:3.1.0") // asks Google Play services for notifications, without a Google account for Porchlight
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test:core:1.7.0")
    androidTestImplementation("androidx.test:runner:1.7.0")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
    androidTestImplementation("androidx.test.uiautomator:uiautomator:2.3.0")
}
