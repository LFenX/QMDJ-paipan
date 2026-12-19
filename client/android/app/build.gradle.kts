plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "ink.lfen.qmdj"
    compileSdk = 36

    defaultConfig {
        applicationId = "ink.lfen.qmdj"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = providers.gradleProperty("qmdjVersion").getOrElse("dev")
        ndk.abiFilters += setOf("arm64-v8a", "x86_64")
    }

    // 安装时需要把可执行文件解压到应用专属的只读原生库目录。
    sourceSets["main"].jniLibs.srcDir("build/engine")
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

androidComponents {
    // 正式签名和分发在发布任务中单独接入。
    beforeVariants(selector().withBuildType("release")) { it.enable = false }
}
