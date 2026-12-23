package com.nearshare.host

import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.call
import io.ktor.server.cio.CIO
import io.ktor.server.engine.embeddedServer
import io.ktor.server.request.receiveChannel
import io.ktor.server.response.respondText
import io.ktor.server.response.header
import io.ktor.server.routing.delete
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.routing
import io.ktor.utils.io.readBuffer
import kotlinx.io.readByteArray
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardOpenOption
import java.security.MessageDigest
import java.security.SecureRandom
import java.time.Instant
import java.util.Base64
import java.util.UUID
import java.util.concurrent.CountDownLatch

// On-device wiring must wait for the same public contract that the reference host passes.
fun main() {
    val port = requireNotNull(System.getenv("NEARSHARE_EXPERIMENTAL_PORT")?.toIntOrNull())
    require(port in 1..65535)
    val readyFile = Path.of(requireNotNull(System.getenv("NEARSHARE_EXPERIMENTAL_READY")))
    val local = "http://127.0.0.1:$port"
    val admin = ByteArray(32).apply { SecureRandom().nextBytes(this) }
        .let { Base64.getUrlEncoder().withoutPadding().encodeToString(it) }
    val testMode = System.getenv("NODE_ENV") == "test"
    val pairing = Pairing(
        ttl = System.getenv("NEARSHARE_PAIRING_TTL_MS")?.toLongOrNull()?.coerceIn(100, 900_000) ?: 120_000,
        failureLimit = System.getenv("NEARSHARE_PAIRING_FAILURES")?.toIntOrNull()?.coerceIn(2, 20) ?: 5,
        allowLoopbackFixture = testMode && System.getenv("NEARSHARE_DEV_ALLOW_SELF_PAIR") == "1",
    )
    val name = "NearShare Kotlin fixture"
    fun ApplicationCall.isAdmin(): Boolean {
        val host = request.headers[HttpHeaders.Host]
        val origin = request.headers[HttpHeaders.Origin]
        val authorization = request.headers[HttpHeaders.Authorization] ?: return false
        return host == "127.0.0.1:$port" && (origin == null || origin == local) &&
            MessageDigest.isEqual(authorization.toByteArray(), "Bearer $admin".toByteArray())
    }
    suspend fun ApplicationCall.rejectAdmin() = error(403, "Host administration requires a local admin session.")
    suspend fun ApplicationCall.respondPair(result: Pairing.Result) {
        result.retryAfter?.let { response.header(HttpHeaders.RetryAfter, it.toString()) }
        json(result.status, buildJsonObject {
        put("ok", result.status < 400)
        result.error?.let { put("error", it) }
        result.waiting?.let { put("pending", it.id); put("expiresAt", it.expiresAt) }
        result.grant?.let { grant ->
            put("token", grant.token)
            put("expiresAt", grant.expiresAt)
            put("role", "client")
            put("scopes", buildJsonArray { listOf("send", "receive", "notes", "clipboard").forEach { add(JsonPrimitive(it)) } })
            put("device", grant.device.asJson())
            put("host", buildJsonObject { put("deviceId", pairing.instance); put("deviceName", name) })
        }
        })
    }
    val server = embeddedServer(CIO, host = "127.0.0.1", port = port) {
        routing {
            get("/api/health") {
                call.respondText(
                    """{"ok":true,"version":"0.4.1-preview.4","port":$port,"time":"${Instant.now()}"}""",
                    ContentType.Application.Json,
                )
            }
            get("/api/ping") {
                call.respondText("""{"ok":true,"at":"${Instant.now()}"}""", ContentType.Application.Json)
            }
            get("/api/info") {
                call.json(200, buildJsonObject {
                    put("app", "NearShare")
                    put("deviceName", name)
                    put("protocolVersion", 2)
                    put("privatePairing", false)
                })
            }
            get("/api/admin/state") {
                if (!call.isAdmin()) return@get call.rejectAdmin()
                val state = pairing.snapshot()
                call.json(200, buildJsonObject {
                    put("instance", pairing.instance)
                    put("code", state.invitation.code)
                    put("expiresAt", state.invitation.expiresAt)
                    put("approval", state.approval)
                    put("privatePairing", false)
                    put("port", port)
                    put("lanUrl", local)
                    put("pending", buildJsonArray { state.pending.forEach { pending -> add(buildJsonObject {
                        put("id", pending.id); put("device", pending.device.asJson()); put("expiresAt", pending.expiresAt)
                    }) } })
                    put("devices", buildJsonArray { state.devices.forEach { add(it.asJson()) } })
                })
            }
            post("/api/admin/settings") {
                if (!call.isAdmin()) return@post call.rejectAdmin()
                val body = call.smallJson() ?: return@post call.error(400, "Expected a small JSON object.")
                if (body.containsKey("privatePairing")) return@post call.error(501, "Private pairing is unavailable in this fixture.")
                val approval = (body["approval"] as? JsonPrimitive)?.booleanOrNull
                    ?: return@post call.error(400, "Supply an approval setting.")
                pairing.setApproval(approval)
                call.ok()
            }
            post("/api/admin/code") {
                if (!call.isAdmin()) return@post call.rejectAdmin()
                val invitation = pairing.regenerate()
                call.json(200, buildJsonObject { put("code", invitation.code); put("expiresAt", invitation.expiresAt) })
            }
            post("/api/pair") {
                val body = call.smallJson() ?: return@post call.error(400, "Expected a small JSON object.")
                val id = body.text("deviceId")?.takeIf { it.matches(Regex("[A-Za-z0-9._:-]{1,120}")) }
                    ?: UUID.randomUUID().toString()
                val device = Pairing.Device(id, body.text("name").orEmpty().trim().take(70).ifBlank { "NearShare device" })
                // The fixture listens only on IPv4 loopback.
                call.respondPair(pairing.join(body.text("code").orEmpty(), device, "127.0.0.1"))
            }
            post("/api/pair/claim") {
                val body = call.smallJson() ?: return@post call.error(400, "Expected a small JSON object.")
                call.respondPair(pairing.claim(body.text("pending").orEmpty()))
            }
            post("/api/admin/pending/{id}") {
                if (!call.isAdmin()) return@post call.rejectAdmin()
                val body = call.smallJson() ?: return@post call.error(400, "Expected a small JSON object.")
                val allow = (body["allow"] as? JsonPrimitive)?.booleanOrNull
                    ?: return@post call.error(400, "Supply an approval decision.")
                if (!pairing.decide(call.parameters["id"].orEmpty(), allow)) return@post call.error(404, "Approval request expired.")
                call.ok()
            }
            delete("/api/admin/devices/{id}") {
                if (!call.isAdmin()) return@delete call.rejectAdmin()
                pairing.revoke(call.parameters["id"].orEmpty())
                call.ok()
            }
            get("/api/client/session") {
                val token = call.request.headers[HttpHeaders.Authorization]?.takeIf { it.startsWith("Bearer ") }
                    ?.removePrefix("Bearer ").orEmpty()
                val grant = pairing.session(token) ?: return@get call.error(401, "Pair with this host to continue.")
                call.json(200, buildJsonObject {
                    put("ok", true)
                    put("host", buildJsonObject { put("deviceName", name) })
                    put("device", grant.device.asJson())
                })
            }
        }
    }.start(wait = false)
    Runtime.getRuntime().addShutdownHook(Thread { server.stop(250, 2000) })
    Files.writeString(readyFile, "$local/#admin=$admin", StandardOpenOption.CREATE_NEW)
    // Keep the server lifetime independent of the ready-file writer.
    CountDownLatch(1).await()
}

private suspend fun ApplicationCall.smallJson(): JsonObject? {
    val bytes = receiveChannel().readBuffer(8193L).readByteArray()
    if (bytes.size > 8192) return null
    return try { Json.parseToJsonElement(bytes.decodeToString()) as? JsonObject }
    catch (_: IllegalArgumentException) { null }
}

private fun JsonObject.text(key: String) = (get(key) as? JsonPrimitive)?.takeIf { it.isString }?.content
private fun Pairing.Device.asJson() = buildJsonObject { put("id", id); put("name", name) }
private suspend fun ApplicationCall.json(code: Int, body: JsonObject) {
    response.header(HttpHeaders.CacheControl, "no-store")
    respondText(body.toString(), ContentType.Application.Json, HttpStatusCode.fromValue(code))
}
private suspend fun ApplicationCall.error(code: Int, text: String) = json(code, buildJsonObject { put("ok", false); put("error", text) })
private suspend fun ApplicationCall.ok() = json(200, buildJsonObject { put("ok", true) })
