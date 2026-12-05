plugins {
    id("com.android.application")
}

android {
    namespace = "tv.aurora.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "tv.aurora.app"
        minSdk = 24
        targetSdk = 36
        versionCode = 2
        versionName = "1.0.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            // Personal sideloaded build: signed with the local debug key.
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // The web app (built from ../web) is copied into assets/web by the copyWeb task.
    sourceSets["main"].assets.directories.add(layout.buildDirectory.dir("generated/webassets").get().asFile.path)
}

val copyWeb by tasks.registering(Copy::class) {
    from(rootProject.file("../web/dist"))
    into(layout.buildDirectory.dir("generated/webassets/web"))
}
tasks.named("preBuild") { dependsOn(copyWeb) }

dependencies {
    val media3 = "1.11.1"
    implementation("androidx.media3:media3-exoplayer:$media3")
    implementation("androidx.media3:media3-exoplayer-hls:$media3")
    implementation("androidx.media3:media3-ui:$media3")
    implementation("androidx.webkit:webkit:1.18.0")
}
