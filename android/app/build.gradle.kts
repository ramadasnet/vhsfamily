import com.github.triplet.gradle.androidpublisher.ResolutionStrategy
import java.time.OffsetDateTime
import java.time.temporal.IsoFields
import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.roborazzi)
    alias(libs.plugins.play.publisher)
}

// Google OAuth client IDs are configuration, not secrets, but stay out of git: read them from
// local.properties (vhsfamily.*) or the environment (VHSFAMILY_*).
val localProperties = Properties().apply {
    rootProject.file("local.properties").takeIf { it.exists() }?.inputStream()?.use(::load)
}
fun config(name: String, env: String, default: String = "") =
    localProperties.getProperty(name) ?: providers.gradleProperty(name).orNull ?: System.getenv(env) ?: default

// Runs a git command in the repository and returns its trimmed output, or null when git is unavailable or fails.
fun gitOutput(vararg args: String): String? =
    runCatching {
        val exec = providers.exec {
            commandLine("git", *args)
            isIgnoreExitValue = true
        }
        if (exec.result.get().exitValue == 0) exec.standardOutput.asText.get().trim().ifEmpty { null } else null
    }.getOrNull()

// The version comes from the HEAD commit so rebuilding a commit gives the same version:
// versionCode is the number of commits on master's main line, versionName is 1.<ISO year>.<ISO week><weekday>.
// Play open testing already has versionCode 1, so a real commit count must be greater than 1.
// .github/workflows/publish.yml tags android-v<versionName>-<versionCode> with this same formula. Keep them together.
val appMajorVersion = 1
val gitIsShallow = gitOutput("rev-parse", "--is-shallow-repository") == "true"
val gitCommitCount = gitOutput("rev-list", "--first-parent", "--count", "HEAD")?.toIntOrNull()
val appVersionCode = gitCommitCount ?: 1
val appVersionName =
    gitOutput("log", "-1", "--format=%cI", "HEAD")?.let {
        val date = OffsetDateTime.parse(it).toLocalDate()
        val year = date.get(IsoFields.WEEK_BASED_YEAR) % 100
        val week = date.get(IsoFields.WEEK_OF_WEEK_BASED_YEAR)
        "$appMajorVersion.$year.$week${date.dayOfWeek.value}"
    } ?: "$appMajorVersion.0.0"

android {
    namespace = "com.vhsfamily.app"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.vhsfamily.app"
        minSdk = 33
        targetSdk = 37
        versionCode = appVersionCode
        versionName = appVersionName
        buildConfigField("String", "GOOGLE_SERVER_CLIENT_ID", "\"${config("vhsfamily.googleServerClientId", "VHSFAMILY_GOOGLE_SERVER_CLIENT_ID")}\"")
        buildConfigField("String", "DEFAULT_SERVER_URL", "\"${config("vhsfamily.serverUrl", "VHSFAMILY_SERVER_URL", "https://vhsfamily.com")}\"")
    }

    androidResources {
        generateLocaleConfig = true
    }

    // Release signing uses the shared Ramadas.net upload key: vhsfamily.releaseProperties (or VHSFAMILY_RELEASE_PROPERTIES)
    // points at its keystore properties file (storeFile, storePassword, keyAlias, keyPassword); a relative storeFile is
    // relative to that file. Without it the release is unsigned. The file is read through providers.fileContents so the
    // configuration cache tracks it, and an unreadable or malformed file only fails release builds.
    val releasePropertiesPath = localProperties.getProperty("vhsfamily.releaseProperties")?.takeIf { it.isNotBlank() }
        ?: System.getenv("VHSFAMILY_RELEASE_PROPERTIES")?.takeIf { it.isNotBlank() }
        ?: ""
    val releasePropertiesFile = releasePropertiesPath.takeIf { it.isNotBlank() }?.let { rootProject.file(it) }
    var releasePropertiesError: String? = null
    val releasePropertiesText = releasePropertiesFile?.let { file ->
        try {
            providers.fileContents(layout.file(provider { file })).asText.orNull
        } catch (e: Exception) {
            releasePropertiesError = "vhsfamily.releaseProperties points to $file, which can't be read: ${e.message ?: e.javaClass.simpleName}"
            null
        }
    }
    val releaseProperties = Properties().apply {
        releasePropertiesText?.let { text ->
            try {
                load(text.reader())
            } catch (e: Exception) {
                releasePropertiesError = "$releasePropertiesFile can't be parsed: ${e.message ?: e.javaClass.simpleName}"
            }
        }
    }
    val releaseStoreFile = releaseProperties.getProperty("storeFile", "")
    val resolvedStoreFile = if (releasePropertiesError == null && releaseStoreFile.isNotBlank()) {
        releasePropertiesFile!!.parentFile.resolve(releaseStoreFile)
    } else {
        null
    }
    val missingSigningFields = if (releasePropertiesError == null && releasePropertiesFile != null && releasePropertiesText != null) {
        buildList {
            if (releaseProperties.getProperty("storePassword").isNullOrEmpty()) add("storePassword")
            if (releaseProperties.getProperty("keyAlias").isNullOrBlank()) add("keyAlias")
            if (releaseProperties.getProperty("keyPassword").isNullOrEmpty()) add("keyPassword")
        }
    } else {
        emptyList()
    }
    val releaseSigningProblem = when {
        releasePropertiesError != null -> releasePropertiesError
        releasePropertiesFile != null && releasePropertiesText == null -> "vhsfamily.releaseProperties points to $releasePropertiesFile, which can't be read"
        releasePropertiesFile != null && releaseStoreFile.isBlank() -> "$releasePropertiesFile has no storeFile"
        missingSigningFields.isNotEmpty() -> "$releasePropertiesFile is missing ${missingSigningFields.joinToString(", ")}"
        else -> null
    }
    if (releaseSigningProblem == null && resolvedStoreFile != null) {
        signingConfigs.create("release") {
            storeFile = resolvedStoreFile
            storePassword = releaseProperties.getProperty("storePassword")
            keyAlias = releaseProperties.getProperty("keyAlias")
            keyPassword = releaseProperties.getProperty("keyPassword")
        }
    }
    val checkReleaseSigning = tasks.register("checkReleaseSigning") {
        description = "Fails release builds whose signing settings are unusable."
        doLast {
            releaseSigningProblem?.let { throw GradleException(it) }
            if (resolvedStoreFile != null && !resolvedStoreFile.isFile) {
                throw GradleException("Release keystore $resolvedStoreFile does not exist or is not a file")
            }
        }
    }
    // Release builds need complete Git history so versionCode stays monotonic for Google Play uploads.
    val releaseVersionProblem = when {
        gitIsShallow -> "Release builds require full Git history to compute a monotonic versionCode (run `git fetch --unshallow`)"
        gitCommitCount == null || gitCommitCount < 2 -> "Release builds require Git commit history with versionCode greater than 1"
        else -> null
    }
    val checkReleaseVersion = tasks.register("checkReleaseVersion") {
        description = "Fails release builds when Git history cannot produce a valid versionCode."
        doLast { releaseVersionProblem?.let { throw GradleException(it) } }
    }
    tasks.matching { it.name == "preReleaseBuild" }.configureEach { dependsOn(checkReleaseSigning, checkReleaseVersion) }

    buildTypes {
        release {
            signingConfigs.findByName("release")?.let { signingConfig = it }
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    testOptions {
        unitTests {
            isIncludeAndroidResources = true
        }
    }

    lint {
        warningsAsErrors = false
        abortOnError = true
        checkDependencies = false
    }
}

kotlin {
    jvmToolchain(21)
}

// Play Console publishing. Tasks are always registered. Credentials are read only when present,
// so a machine without them can still configure and build. Master pushes publish to track beta
// (open testing); workflow_dispatch can override the track with PLAY_TRACK or vhsfamily.playTrack.
val playTrack = sequenceOf(
    localProperties.getProperty("vhsfamily.playTrack"),
    providers.gradleProperty("vhsfamily.playTrack").orNull,
    System.getenv("VHSFAMILY_PLAY_TRACK"),
    System.getenv("PLAY_TRACK"),
).firstOrNull { !it.isNullOrBlank() } ?: "beta"
val playAccount = sequenceOf(
    localProperties.getProperty("vhsfamily.playServiceAccountFile"),
    providers.gradleProperty("vhsfamily.playServiceAccountFile").orNull,
    System.getenv("VHS_PLAY_SERVICE_ACCOUNT_FILE"),
    System.getenv("VHSFAMILY_PLAY_SERVICE_ACCOUNT_FILE"),
).firstOrNull { !it.isNullOrBlank() }.orEmpty()
play {
    track.set(playTrack)
    defaultToAppBundles.set(true)
    if (playAccount.isNotEmpty()) {
        serviceAccountCredentials.set(rootProject.file(playAccount))
        // Keep AUTO so a versionCode that is already higher on Play is left alone and a colliding
        // code is bumped. Do not use FAIL: Play open testing already has versionCode 1.
        // AUTO calls the Play API, so it stays off unless a service account is configured and
        // local bundleRelease keeps defaultConfig.versionCode.
        resolutionStrategy.set(ResolutionStrategy.AUTO)
    }
}

abstract class PrintAppVersionTask : DefaultTask() {
    @get:Input
    abstract val versionName: Property<String>

    @get:Input
    abstract val versionCode: Property<Int>

    @TaskAction
    fun printVersion() {
        val name = versionName.get()
        val code = versionCode.get()
        println("versionName=$name")
        println("versionCode=$code")
        println("tag=android-v$name-$code")
    }
}

tasks.register<PrintAppVersionTask>("printAppVersion") {
    description = "Prints versionName, versionCode and the Play tag for CI."
    group = "help"
    versionName.set(appVersionName)
    versionCode.set(appVersionCode)
}

dependencies {
    implementation(libs.androidx.core)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.lifecycle.process)
    implementation(libs.androidx.work)
    implementation(libs.androidx.credentials)
    implementation(libs.androidx.credentials.play)
    implementation(libs.googleid)
    implementation(libs.androidx.browser)
    implementation(libs.androidx.exifinterface)
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.ui.tooling.preview)
    implementation(libs.compose.material3)
    implementation(libs.compose.material.icons)
    implementation(libs.media3.exoplayer)
    implementation(libs.media3.ui)
    implementation(libs.media3.datasource.okhttp)
    implementation(libs.media3.transformer)
    implementation(libs.media3.effect)
    implementation(libs.media3.common)
    implementation(libs.play.services.location)
    implementation(libs.mlkit.face)
    implementation(libs.mlkit.labeling)
    implementation(libs.mlkit.genai.prompt)
    implementation(libs.okhttp)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.coil.compose)
    implementation(libs.coil.okhttp)
    implementation(libs.coil.video)
    debugImplementation(libs.compose.ui.tooling)
    debugImplementation(libs.compose.ui.test.manifest)

    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.robolectric)
    testImplementation(platform(libs.compose.bom))
    testImplementation(libs.compose.ui.test.junit4)
    testImplementation(libs.roborazzi)
    testImplementation(libs.roborazzi.compose)
    testImplementation(libs.roborazzi.rule)
}
