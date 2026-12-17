plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "fr.maggiemonde.app"
    compileSdk = 36
    defaultConfig {
        applicationId = "fr.maggiemonde.app"
        minSdk = 26
        targetSdk = 36
        // chaque construction a un numéro plus grand : Android accepte la mise à jour par-dessus (l'app se met à jour seule)
        versionCode = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()
        versionName = "1." + versionCode
    }
    // shortcut: clé dans le dépôt public (app installée à la main, hors Play Store) ; la passer en secret GitHub si l'app va un jour sur le Play Store
    signingConfigs {
        create("cle") {
            storeFile = file("maggiemonde.jks")
            storePassword = "maggiemonde"; keyAlias = "maggiemonde"; keyPassword = "maggiemonde"
        }
    }
    buildTypes { release { signingConfig = signingConfigs.getByName("cle") } }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
}
kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }

dependencies {
    implementation("androidx.health.connect:connect-client:1.1.0")
    implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.7.4")
    implementation("androidx.activity:activity-ktx:1.10.1")
}
