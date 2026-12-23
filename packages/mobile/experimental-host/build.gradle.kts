plugins {
    kotlin("jvm") version "2.3.21"
    application
}

repositories { mavenCentral() }

dependencies {
    implementation("io.ktor:ktor-server-cio-jvm:3.6.3")
    implementation("io.ktor:ktor-server-websockets-jvm:3.6.3")
    implementation("com.google.crypto.tink:tink:1.24.0")
    implementation("com.google.zxing:core:3.5.4")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json-jvm:1.11.0")
    testImplementation(kotlin("test"))
}

kotlin { jvmToolchain(21) }
application { mainClass.set("com.nearshare.host.MainKt") }
tasks.processResources { from(projectDir.resolve("../../shared/device-name-packs.json")) }
