plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "app.companion"
    compileSdk = 35

    defaultConfig {
        applicationId = "app.companion.assistant"
        minSdk = 29
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
    }

    // A fixed keystore is committed so every build is signed with the SAME key.
    // That lets you install new APKs over the old one without uninstalling (your data stays).
    signingConfigs {
        create("companion") {
            storeFile = file("companion.keystore")
            storePassword = "companion123"
            keyAlias = "companion"
            keyPassword = "companion123"
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("companion")
        }
        debug { signingConfig = signingConfigs.getByName("companion") }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }

    // The UI lives in /web at the repo root and is shared with the Chrome extension.
    sourceSets["main"].assets.srcDirs("src/main/assets", "../../web")

    lint {
        abortOnError = false
        checkReleaseBuilds = false
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.core:core-splashscreen:1.0.1")
}
