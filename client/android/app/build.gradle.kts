plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

dependencies {
    implementation("androidx.core:core:1.15.0")
}

android {
    namespace = "ink.lfen.qmdj"
    compileSdk = 36

    defaultConfig {
        applicationId = "ink.lfen.qmdj"
        minSdk = 26
        targetSdk = 35
        val version = providers.gradleProperty("qmdjVersion").getOrElse("dev")
        versionName = version
        versionCode = if (!version.matches(Regex("[0-9]+[.][0-9]+[.][0-9]+"))) 1 else {
            val parts = version.split('.')
            require(parts.size == 3 && parts.all { it.matches(Regex("0|[1-9][0-9]*")) }) { "版本号应为三段数字" }
            val (major, minor, patch) = parts.map { it.toInt() }
            // 每段独占一段数值空间，避免 1.10.0 与 1.1.0 或下一主版本冲突。
            require(major <= 2099 && minor <= 999 && patch <= 999) { "版本号超出安卓可用范围" }
            1 + major * 1_000_000 + minor * 1_000 + patch
        }
        ndk.abiFilters += setOf("arm64-v8a", "x86_64")
    }

    // 安装时需要把可执行文件解压到应用专属的只读原生库目录。
    sourceSets["debug"].jniLibs.srcDir("build/engine/debug")
    sourceSets["release"].jniLibs.srcDir("build/engine/release")
    packaging.jniLibs {
        useLegacyPackaging = true
        keepDebugSymbols += "**/libqmdj.so"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}
