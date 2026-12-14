import org.gradle.api.GradleException

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val releaseKeystorePath = System.getenv("MIRA_KEYSTORE_PATH") ?: "mira-release.jks"
val releaseStorePassword = System.getenv("MIRA_KEYSTORE_PASSWORD") ?: ""
val releaseKeyAlias = System.getenv("MIRA_KEY_ALIAS") ?: "mira"
val releaseKeyPassword = System.getenv("MIRA_KEY_PASSWORD") ?: ""
val releaseKeystoreFile = file(releaseKeystorePath)
val hasReleaseSigning = releaseKeystoreFile.exists()
    && releaseStorePassword.isNotBlank()
    && releaseKeyAlias.isNotBlank()
    && releaseKeyPassword.isNotBlank()

// Guard: release builds MUST use the permanent keystore — never silently fall back to debug/unsigned!
gradle.taskGraph.whenReady {
    val isReleaseBuild = allTasks.any {
        val n = it.name
        n.contains("Release", ignoreCase = false) && (
            n.startsWith("assemble") || n.startsWith("bundle") || n.startsWith("package")
        )
    }
    if (isReleaseBuild && !hasReleaseSigning) {
        throw GradleException(
            "HATA: Kalici Android release imza anahtari eksik! " +
            "Keystore dosyasi (${releaseKeystoreFile.absolutePath}) veya " +
            "MIRA_KEYSTORE_PASSWORD / MIRA_KEY_ALIAS / MIRA_KEY_PASSWORD degiskenleri tanimli degil. " +
            "Lutfen scripts/android_keystore_olustur.ps1 ile kalici anahtar uretip GitHub Secrets'a ekleyin."
        )
    }
}

android {
    namespace = "com.mira.adhd"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.mira.adhd"
        minSdk = 26
        targetSdk = 35
        versionCode = 19
        versionName = "2.11.0"
    }

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = releaseKeystoreFile
                storePassword = releaseStorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
            }
        }
    }

    buildTypes {
        release {
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.activity:activity-ktx:1.9.2")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.6")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
    implementation("androidx.work:work-runtime-ktx:2.9.1")
    implementation("androidx.health.connect:connect-client:1.1.0")
}
