import java.util.Properties

plugins { id("com.android.application") }

// Signs the app when there's a keystore.properties next to this folder, or at the place in PORCHLIGHT_KEYSTORE. See README.md.
val signing = Properties().apply {
    val file = System.getenv("PORCHLIGHT_KEYSTORE")?.let(::File) ?: rootProject.file("keystore.properties")
    if (file.exists()) { file.inputStream().use(::load); setProperty("folder", file.absoluteFile.parent) }
}

android {
    namespace = "com.porchlightha.app"
    compileSdk = 36
    defaultConfig {
        applicationId = "com.porchlightha.app"
        minSdk = 26
        // From 37 on, phones ask people before an app may reach the home network (ACCESS_LOCAL_NETWORK). Add that question before raising this.
        targetSdk = 36
        versionCode = 1
        versionName = "1.0.0"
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
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("own")
        }
    }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    lint { warningsAsErrors = false; abortOnError = true }
}

// The app itself uses nothing but Android. These are only for its tests.
dependencies {
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
    androidTestImplementation("androidx.test:core:1.7.0")
    androidTestImplementation("androidx.test:runner:1.7.0")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
    androidTestImplementation("androidx.test.uiautomator:uiautomator:2.3.0")
}
