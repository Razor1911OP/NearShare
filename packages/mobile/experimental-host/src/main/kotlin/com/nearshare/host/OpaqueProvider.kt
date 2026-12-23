package com.nearshare.host

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.nio.file.Path

interface OpaqueProvider : AutoCloseable {
    fun invite(code: String): String
    fun start(login: String): String
    fun finish(login: String): String
    override fun close()
}

/** The CLI test adapter reuses the reference's maintained OPAQUE engine. Android never spawns this process. */
internal class FixtureOpaque(node: String, script: Path) : OpaqueProvider {
    private val child = ProcessBuilder(node, script.toString())
        .redirectError(ProcessBuilder.Redirect.DISCARD).start()
    private val request = child.outputStream.bufferedWriter()
    private val response = child.inputStream.bufferedReader()

    @Synchronized private fun query(op: String, value: String, field: String): String {
        check(value.length <= 2048)
        request.write(buildJsonObject { put("op", op); put("value", value) }.toString())
        request.newLine()
        request.flush()
        val reply = response.readLine()?.takeIf { it.length <= 4096 }
            ?: throw IllegalStateException("The OPAQUE fixture stopped.")
        val json = Json.parseToJsonElement(reply) as JsonObject
        return json.text(field) ?: throw IllegalStateException("The OPAQUE fixture rejected the operation.")
    }

    override fun invite(code: String) = query("invite", code, "invitationId")
    override fun start(login: String) = query("start", login, "loginResponse")
    override fun finish(login: String) = query("finish", login, "key")
    override fun close() { child.destroy() }
}
