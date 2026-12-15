import java.security.KeyStore
import java.util.Base64
import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "com.example"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.aistudio.rauchtownscout.pabkrt"
        minSdk = 24
        targetSdk = 36
        versionCode = 7
        versionName = "7.0"
    }

    signingConfigs {
        create("debugConfig") {
            storeFile = file("${rootDir}/debug.keystore")
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
        create("release") {
            val props = Properties()
            val propsFile = file("${rootDir}/keystore.properties")
            if (propsFile.exists()) {
                propsFile.inputStream().use { props.load(it) }
            }

            fun resolveSetting(keys: List<String>): String? {
                for (k in keys) {
                    val p = project.findProperty(k)?.toString()?.takeIf { it.isNotBlank() }
                    if (p != null) return p
                    val e = System.getenv(k)?.takeIf { it.isNotBlank() }
                    if (e != null) return e
                    val f = props.getProperty(k)?.takeIf { it.isNotBlank() }
                    if (f != null) return f
                }
                return null
            }

            fun isUsableKeystore(ksFile: java.io.File, password: String, alias: String): Boolean {
                if (!ksFile.exists() || !ksFile.isFile) return false
                return try {
                    val ks = KeyStore.getInstance(ksFile, password.toCharArray())
                    ks.containsAlias(alias)
                } catch (_: Exception) {
                    false
                }
            }

            val externalPath = resolveSetting(
                listOf(
                    "RELEASE_STORE_FILE",
                    "KEYSTORE_FILE",
                    "KEYSTORE_PATH",
                    "ANDROID_KEYSTORE_PATH",
                    "SIGNING_KEYSTORE_PATH",
                    "storeFile"
                )
            )
            val externalStorePass = resolveSetting(
                listOf(
                    "RELEASE_STORE_PASSWORD",
                    "KEYSTORE_PASSWORD",
                    "ANDROID_KEYSTORE_PASSWORD",
                    "SIGNING_STORE_PASSWORD",
                    "storePassword"
                )
            )
            val externalKeyAlias = resolveSetting(
                listOf(
                    "RELEASE_KEY_ALIAS",
                    "KEY_ALIAS",
                    "ANDROID_KEY_ALIAS",
                    "SIGNING_KEY_ALIAS",
                    "keyAlias"
                )
            )
            val externalKeyPass = resolveSetting(
                listOf(
                    "RELEASE_KEY_PASSWORD",
                    "KEY_PASSWORD",
                    "ANDROID_KEY_PASSWORD",
                    "SIGNING_KEY_PASSWORD",
                    "keyPassword"
                )
            ) ?: externalStorePass

            val externalFile = externalPath?.let { file(it) }
            val releaseKeystoreFile = file("${rootDir}/release.keystore")
            val releasePass = externalStorePass ?: "android"
            val releaseAlias = externalKeyAlias ?: "release"

            if (
                externalFile != null &&
                externalStorePass != null &&
                externalKeyAlias != null &&
                isUsableKeystore(externalFile, externalStorePass, externalKeyAlias)
            ) {
                storeFile = externalFile
                storePassword = externalStorePass
                keyAlias = externalKeyAlias
                keyPassword = externalKeyPass ?: externalStorePass
            } else if (isUsableKeystore(releaseKeystoreFile, releasePass, releaseAlias)) {
                storeFile = releaseKeystoreFile
                storePassword = releasePass
                keyAlias = releaseAlias
                keyPassword = externalKeyPass ?: releasePass
            } else {
                val rootUploadKs = file("${rootDir}/upload.keystore")
                val resolvedUploadKs = if (rootUploadKs.exists()) {
                    rootUploadKs
                } else {
                    val b64PropsFile = file("${rootDir}/gradle/upload-keystore.properties")
                    val decodedFile = layout.buildDirectory.file("signing/upload.keystore").get().asFile
                    if (b64PropsFile.exists()) {
                        val b64Props = Properties()
                        b64PropsFile.inputStream().use { b64Props.load(it) }
                        val b64 = b64Props.getProperty("keystoreBase64")?.trim().orEmpty()
                        if (b64.isNotEmpty()) {
                            decodedFile.parentFile?.mkdirs()
                            decodedFile.writeBytes(Base64.getMimeDecoder().decode(b64))
                        }
                    }
                    decodedFile
                }

                if (resolvedUploadKs.exists()) {
                    storeFile = resolvedUploadKs
                    storePassword = "rauchtown_upload_2026"
                    keyAlias = "upload"
                    keyPassword = "rauchtown_upload_2026"
                } else {
                    storeFile = file("${rootDir}/debug.keystore")
                    storePassword = "android"
                    keyAlias = "androiddebugkey"
                    keyPassword = "android"
                }
            }
        }
    }

    buildTypes {
        debug {
            signingConfig = signingConfigs.getByName("debugConfig")
        }
        release {
            signingConfig = signingConfigs.getByName("release")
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

    buildFeatures {
        compose = true
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.activity.compose)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.ui)
    implementation(libs.androidx.ui.graphics)
    implementation(libs.androidx.ui.tooling.preview)
    implementation(libs.androidx.material3)
    implementation(libs.androidx.material.icons.extended)
    implementation(libs.androidx.webkit)
    debugImplementation(libs.androidx.ui.tooling)
}
