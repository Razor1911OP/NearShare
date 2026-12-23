package com.nearshare.host

import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.ApplicationCallPipeline
import io.ktor.server.application.call
import io.ktor.server.application.install
import io.ktor.server.cio.CIO
import io.ktor.server.engine.embeddedServer
import io.ktor.server.engine.EngineConnectorBuilder
import io.ktor.server.request.receiveChannel
import io.ktor.server.request.path
import io.ktor.server.request.uri
import io.ktor.server.response.respondText
import io.ktor.server.response.header
import io.ktor.server.response.respondRedirect
import io.ktor.server.response.respondOutputStream
import io.ktor.server.routing.delete
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.route
import io.ktor.server.routing.routing
import io.ktor.server.websocket.WebSockets
import io.ktor.server.websocket.webSocket
import io.ktor.util.AttributeKey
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
import java.nio.file.Paths
import java.nio.file.StandardOpenOption
import java.security.MessageDigest
import java.security.SecureRandom
import java.time.Instant
import java.util.Base64
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.atomic.AtomicInteger
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import java.net.URLEncoder
import java.net.Inet4Address
import java.net.InetAddress
import java.net.URLConnection
import java.io.InputStream
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

fun main() {
    val port = requireNotNull(System.getenv("NEARSHARE_EXPERIMENTAL_PORT")?.toIntOrNull())
    val readyFile = Paths.get(requireNotNull(System.getenv("NEARSHARE_EXPERIMENTAL_READY")))
    val testMode = System.getenv("NODE_ENV") == "test"
    val host = startLoopbackHost(
        port, readyFile.parent,
        ttl = System.getenv("NEARSHARE_PAIRING_TTL_MS")?.toLongOrNull()?.coerceIn(100, 900_000) ?: 120_000,
        failureLimit = System.getenv("NEARSHARE_PAIRING_FAILURES")?.toIntOrNull()?.coerceIn(2, 20) ?: 5,
        allowLoopbackFixture = testMode && System.getenv("NEARSHARE_DEV_ALLOW_SELF_PAIR") == "1",
        opaque = System.getenv("NEARSHARE_KOTLIN_OPAQUE_SCRIPT")?.takeIf { testMode }?.let {
            FixtureOpaque(requireNotNull(System.getenv("NEARSHARE_KOTLIN_OPAQUE_NODE")), Paths.get(it))
        },
        initialPrivate = System.getenv("NEARSHARE_TEST_PRIVATE_PAIRING") == "1",
        lan = if (testMode) System.getenv("NEARSHARE_TEST_LAN_IP")?.let { listOf(LanAddress("Test LAN", it)) }.orEmpty() else emptyList(),
    )
    Runtime.getRuntime().addShutdownHook(Thread { host.close() })
    Files.write(readyFile, (host.url + "/#admin=" + host.admin).toByteArray(), StandardOpenOption.CREATE_NEW)
    CountDownLatch(1).await()
}

class RunningHost internal constructor(val url: String, val admin: String, val lanUrl: String, val port: Int, val id: String,
                                      private val activity: AtomicInteger,
                                      private val stop: () -> Unit) : AutoCloseable {
    fun hasActiveTransfers() = activity.get() > 0
    override fun close() = stop()
}

data class LanAddress(val adapter: String, val ip: String)

fun interface HostAssets {
    fun open(path: String): InputStream?
}

fun startLanHost(port: Int, inbox: Path, addresses: List<LanAddress>, name: String, assets: HostAssets,
                 destination: HostInbox, provider: OpaqueProvider?, allowLoopbackFixture: Boolean,
                 nativeDashboard: Boolean = false, initialPrivate: Boolean = provider != null): RunningHost = try {
    require(addresses.isNotEmpty())
    startLoopbackHost(port, inbox, 120_000, 5, allowLoopbackFixture, provider, initialPrivate, addresses, name, assets, destination, nativeDashboard)
} catch (failure: Exception) {
    provider?.close()
    throw failure
}

fun startLoopbackHost(port: Int, inbox: Path): RunningHost = startLoopbackHost(port, inbox, 120_000, 5, false)

fun startPrivateLoopbackHost(port: Int, inbox: Path, provider: OpaqueProvider): RunningHost = try {
    startLoopbackHost(port, inbox, 120_000, 5, false, provider, initialPrivate = true)
} catch (failure: Exception) {
    provider.close()
    throw failure
}

private fun startLoopbackHost(port: Int, inbox: Path, ttl: Long, failureLimit: Int, allowLoopbackFixture: Boolean,
                              opaque: OpaqueProvider? = null, initialPrivate: Boolean = false,
                              lan: List<LanAddress> = emptyList(), name: String = "NearShare Kotlin fixture",
                              assets: HostAssets? = null, destination: HostInbox? = null,
                              nativeDashboard: Boolean = false): RunningHost {
    require(port in 1..65535)
    val local = "http://127.0.0.1:$port"
    lan.forEach {
        require(it.ip.matches(Regex("[0-9]{1,3}(\\.[0-9]{1,3}){3}")))
        val address = InetAddress.getByName(it.ip)
        require(address is Inet4Address && (address.isSiteLocalAddress || address.isLinkLocalAddress))
    }
    val hosts = (listOf("127.0.0.1") + lan.map(LanAddress::ip)).distinct()
    val authorities = hosts.map { "$it:$port" }
    val primary = lan.firstOrNull()?.let { "http://${it.ip}:$port" } ?: local
    Files.createDirectories(inbox)
    val names = DeviceNames(inbox.resolve(".nearshare-device-names.json"), setOf(name, "This device (Host)"))
    names.prune { false }
    val admin = ByteArray(32).apply { SecureRandom().nextBytes(this) }
        .let { Base64.getUrlEncoder().withoutPadding().encodeToString(it) }
    val pairing = Pairing(ttl = ttl, failureLimit = failureLimit, allowLoopbackFixture = allowLoopbackFixture,
        opaque = opaque, initialPrivate = initialPrivate, ownAddresses = lan.map(LanAddress::ip).toSet(), names = names)
    val presence = Presence(pairing, name, nativeInbox = destination != null, names = names)
    val store = SessionStore(inbox, presence, destination)
    val activity = AtomicInteger()
    val socketIdentity = AttributeKey<Presence.Identity>("NearShare websocket identity")
    val socketWire = AttributeKey<SocketWire>("NearShare private websocket")
    fun ApplicationCall.isAdmin(token: String? = null): Boolean {
        val host = request.headers[HttpHeaders.Host]
        val origin = request.headers[HttpHeaders.Origin]
        val authorization = token?.let { "Bearer $it" } ?: request.headers[HttpHeaders.Authorization] ?: return false
        val trustedOrigin = origin == null || origin == local || nativeDashboard && origin == "http://localhost"
        return request.local.remoteAddress == "127.0.0.1" && host == "127.0.0.1:$port" && trustedOrigin &&
            MessageDigest.isEqual(authorization.toByteArray(), "Bearer $admin".toByteArray())
    }
    suspend fun ApplicationCall.rejectAdmin() = error(403, "Host administration requires a local admin session.")
    fun identity(call: ApplicationCall) = if (call.isAdmin()) presence.localIdentity else call.clientIdentity(presence)
    fun joiningDevice(body: JsonObject): Pairing.Device {
        val id = body.text("deviceId")?.takeIf { it.matches(Regex("[A-Za-z0-9._:-]{1,120}")) } ?: UUID.randomUUID().toString()
        return Pairing.Device(id, body.text("name").orEmpty().trim().take(70).ifBlank { "NearShare device" })
    }
    suspend fun ApplicationCall.respondPair(result: Pairing.Result) {
        result.retryAfter?.let { response.header(HttpHeaders.RetryAfter, it.toString()) }
        json(result.status, buildJsonObject {
            put("ok", result.status < 400)
            result.error?.let { put("error", it) }
            result.protected?.forEach { (key, value) -> put(key, value) }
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
    val server = embeddedServer(CIO, configure = {
        hosts.forEach { ip -> connectors.add(EngineConnectorBuilder().apply { host = ip; this.port = port }) }
    }) {
        if (lan.isNotEmpty()) intercept(ApplicationCallPipeline.Plugins) {
            val authority = call.request.headers[HttpHeaders.Host]
            val origin = call.request.headers[HttpHeaders.Origin]
            val path = call.request.path()
            val loopbackPort = Regex("127\\.0\\.0\\.1:[0-9]{1,5}")
            val appRoute = path.startsWith("/api/") || path == "/events"
            val relay = appRoute && origin == "http://localhost" && authority?.matches(loopbackPort) == true
            val desktop = appRoute && origin?.removePrefix("http://")?.matches(loopbackPort) == true &&
                origin.startsWith("http://") && authority in authorities
            if (!relay && !desktop && (authority !in authorities || (origin != null && origin != "http://$authority"))) {
                call.error(403, "Open NearShare using its displayed LAN address.")
                finish()
            } else if (relay || desktop) {
                call.response.header("Access-Control-Allow-Origin", requireNotNull(origin))
                call.response.header("Vary", "Origin")
                call.response.header("Access-Control-Expose-Headers", "$LENGTH_HEADER, $META_HEADER")
                if (call.request.local.method.value == "OPTIONS") {
                    call.response.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
                    call.response.header("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Requested-With, $PROOF_HEADER, $TYPE_HEADER")
                    call.respondText("", status = HttpStatusCode.NoContent)
                    finish()
                }
            }
        }
        install(WebSockets) {
            pingPeriodMillis = 4_000
            timeoutMillis = 4_000
            maxFrameSize = 1024 * 1024L
        }
        routing {
            transfers(store, presence, activity, ::identity)
            val entry = if (lan.isEmpty()) "/" else "/join"
            get("/host") { call.respondRedirect(entry) }
            get("/host.html") { call.respondRedirect(entry) }
            if (lan.isNotEmpty()) {
                get("/") { call.respondRedirect("/join") }
                get("/index.html") { call.respondRedirect("/join") }
            }
            route("/events") {
                intercept(ApplicationCallPipeline.Plugins) {
                    if (call.request.path() != "/events") return@intercept
                    val protocols = call.request.headers[HttpHeaders.SecWebSocketProtocol]?.split(",")?.map(String::trim)
                    var codec: SocketWire? = null
                    val identity = if (protocols?.size == 2) when (protocols[0]) {
                        "nearshare.host.v1" -> presence.localIdentity.takeIf { call.isAdmin(protocols[1]) }
                        "nearshare.v1" -> presence.client(protocols[1])?.takeIf { it.grant?.privateWire == null }
                        else -> null
                    } else if (protocols?.size == 3 && protocols[0] == PRIVATE_PROTOCOL) {
                        val client = presence.client(protocols[1])
                        val wire = client?.grant?.privateWire
                        if (wire != null && wire.consumeProof("GET", call.request.uri, "", protocols[2])) {
                            codec = wire.socket(protocols[2])
                            client
                        } else null
                    } else null
                    if (identity == null) {
                        call.error(401, "Pair with this host first.")
                        finish()
                    } else {
                        call.attributes.put(socketIdentity, identity)
                        codec?.let { call.attributes.put(socketWire, it) }
                        call.response.header(HttpHeaders.SecWebSocketProtocol, protocols!![0])
                    }
                }
                webSocket {
                    presence.accept(call.attributes[socketIdentity], this, call.request.queryParameters["diagnostic"] == "1",
                        call.attributes.getOrNull(socketWire))
                }
            }
            get("/api/health") {
                call.respondText(
                    """{"ok":true,"version":"0.4.1-preview.7","port":$port,"time":"${Instant.now()}"}""",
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
                    put("deviceId", pairing.instance)
                    put("port", port)
                    put("primaryLanUrl", primary)
                    put("protocolVersion", 2)
                    put("privatePairing", pairing.privateEnabled)
                    put("privateAvailable", opaque != null)
                })
            }
            get("/api/diagnostics") {
                if (!call.isAdmin()) return@get call.rejectAdmin()
                call.json(200, buildJsonObject {
                    put("boundAddress", hosts.joinToString(", "))
                    put("port", port)
                    put("platform", if (assets == null) System.getProperty("os.name") else "android")
                    put("primaryLanUrl", primary)
                    put("adapters", buildJsonArray { lan.forEach { adapter -> add(buildJsonObject {
                        put("name", adapter.adapter); put("address", adapter.ip); put("url", "http://${adapter.ip}:$port")
                    }) } })
                })
            }
            post("/api/diagnostics/transfer") {
                identity(call) ?: return@post call.error(401, "Pair with this host to continue.")
                val sizeLimit = 16 * 1024L
                val bytes = try { call.payload(sizeLimit, "application/octet-stream") }
                    catch (_: TransferProblem) { return@post call.error(400, "Invalid diagnostic payload.") }
                if (bytes.isEmpty() || bytes.size > sizeLimit) return@post call.error(400, "Send up to 16 KiB of binary data.")
                call.sendPayload(200, ContentType.Application.OctetStream, bytes)
            }
            get("/api/admin/state") {
                if (!call.isAdmin()) return@get call.rejectAdmin()
                val state = pairing.snapshot()
                call.json(200, buildJsonObject {
                    put("instance", pairing.instance)
                    put("code", state.invitation.code)
                    put("expiresAt", state.invitation.expiresAt)
                    put("approval", state.approval)
                    put("privatePairing", pairing.privateEnabled)
                    put("privateAvailable", opaque != null)
                    put("port", port)
                    put("lanUrl", primary)
                    put("addresses", buildJsonArray { lan.forEach { add(JsonPrimitive("http://${it.ip}:$port")) } })
                    lan.firstOrNull()?.let { put("networkName", it.adapter) }
                    put("inbox", if (destination != null) "Android inbox" else inbox.toString())
                    put("storageBusy", activity.get() > 0)
                    put("transfers", store.activeTransfers())
                    put("pending", buildJsonArray { state.pending.forEach { pending -> add(buildJsonObject {
                        put("id", pending.id); put("device", pending.device.asJson()); put("expiresAt", pending.expiresAt)
                    }) } })
                    put("direct", presence.capable(pairing.instance))
                    put("deviceNames", names.preferences())
                    put("devices", buildJsonArray { names.roster().forEach { device ->
                        val id = device.text("id")!!
                        add(buildJsonObject {
                            put("id", id); put("name", device.text("name")); put("online", presence.online(id))
                            device.number("seen")?.let { put("lastSeenAt", Instant.ofEpochMilli(it).toString()) }
                        })
                    } })
                })
            }
            post("/api/admin/settings") {
                if (!call.isAdmin()) return@post call.rejectAdmin()
                val body = call.smallJson() ?: return@post call.error(400, "Expected a small JSON object.")
                val privateMode = (body["privatePairing"] as? JsonPrimitive)?.booleanOrNull
                val approval = (body["approval"] as? JsonPrimitive)?.booleanOrNull
                if (privateMode == null && approval == null) return@post call.error(400, "Supply a host setting.")
                if (privateMode == true && opaque == null) return@post call.error(501, "This host has no Private pairing provider.")
                if (privateMode != null) {
                    val changed = runCatching { pairing.setPrivate(privateMode) }.getOrElse {
                        return@post call.error(503, "Could not start Private pairing. Try again or check Android System WebView.")
                    }
                    if (!changed) return@post call.error(409, "Remove clients and pending requests first.")
                }
                approval?.let(pairing::setApproval)
                call.ok()
            }
            post("/api/admin/device-names") {
                if (!call.isAdmin()) return@post call.rejectAdmin()
                val body = call.smallJson() ?: return@post call.error(400, "Choose a device name style.")
                if (!names.configure(body.text("style"), (body["autoRemove"] as? JsonPrimitive)?.booleanOrNull))
                    return@post call.error(400, "Choose a device name style.")
                presence.publishRoster()
                call.ok()
            }
            post("/api/admin/devices/{id}/name") {
                if (!call.isAdmin()) return@post call.rejectAdmin()
                val value = call.smallJson()?.text("name").orEmpty()
                if (!names.rename(call.parameters["id"].orEmpty(), value)) return@post call.error(404, "Choose a name for a known device.")
                presence.publishRoster()
                call.ok()
            }
            get("/api/admin/logs") {
                if (!call.isAdmin()) return@get call.rejectAdmin()
                call.json(200, buildJsonObject { put("entries", kotlinx.serialization.json.JsonArray(pairing.audit())) })
            }
            get("/api/admin/cleanup") {
                if (!call.isAdmin()) return@get call.rejectAdmin()
                call.json(200, withContext(Dispatchers.IO) { store.cleanup() })
            }
            post("/api/admin/cleanup") {
                if (!call.isAdmin()) return@post call.rejectAdmin()
                val payload = call.smallJson() ?: return@post call.error(400, "Choose cleanup settings.")
                try {
                    call.json(200, withContext(Dispatchers.IO) { store.cleanup(payload["rules"] as? JsonObject, payload.flag("confirmed")) })
                } catch (_: IllegalArgumentException) { call.error(400, "Enter a valid retention period.") }
            }
            get("/api/qr") {
                if (!call.isAdmin()) return@get call.rejectAdmin()
                val code = pairing.snapshot().invitation.code
                val encodedName = URLEncoder.encode(name, "UTF-8")
                val url = "$primary/join#code=$code&name=$encodedName" + if (pairing.privateEnabled) "&private=1" else ""
                call.json(200, buildJsonObject { put("url", url); put("qr", qrImage(url)) })
            }
            post("/api/admin/code") {
                if (!call.isAdmin()) return@post call.rejectAdmin()
                val invitation = pairing.regenerate()
                call.json(200, buildJsonObject { put("code", invitation.code); put("expiresAt", invitation.expiresAt) })
            }
            post("/api/pair") {
                val body = call.smallJson() ?: return@post call.error(400, "Expected a small JSON object.")
                // The fixture listens only on IPv4 loopback.
                call.respondPair(pairing.join(body.text("code").orEmpty(), joiningDevice(body), call.request.local.remoteAddress))
            }
            post("/api/pair/claim") {
                val body = call.smallJson() ?: return@post call.error(400, "Expected a small JSON object.")
                call.respondPair(pairing.claim(body.text("pending").orEmpty(), body.text("proof")))
            }
            post("/api/pair/private/start") {
                val body = call.smallJson(2048) ?: return@post call.error(400, "Expected a small JSON object.")
                call.respondPair(pairing.startPrivate(body.text("startLoginRequest").orEmpty(), joiningDevice(body), call.request.local.remoteAddress))
            }
            post("/api/pair/private/finish") {
                val body = call.smallJson(2048) ?: return@post call.error(400, "Expected a small JSON object.")
                call.respondPair(pairing.finishPrivate(body.text("challengeId").orEmpty(), body.text("finishLoginRequest").orEmpty(), call.request.local.remoteAddress))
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
                val id = call.parameters["id"].orEmpty()
                names.remove(id)
                presence.revoke(id)
                call.ok()
            }
            get("/api/client/session") {
                val grant = call.clientIdentity(presence)?.grant ?: return@get call.error(401, "Pair with this host to continue.")
                call.json(200, buildJsonObject {
                    put("ok", true)
                    put("host", buildJsonObject { put("deviceName", name) })
                    put("device", grant.device.asJson())
                })
            }
            post("/api/client/forget") {
                val client = call.clientIdentity(presence) ?: return@post call.error(401, "Pair with this host to continue.")
                presence.revoke(client.id)
                call.ok()
            }
            get("/api/clipboard/latest") {
                identity(call) ?: return@get call.error(401, "Pair with this host to continue.")
                call.json(200, buildJsonObject { presence.clipboard?.let { put("item", it) } })
            }
            post("/api/clipboard") {
                val actor = identity(call) ?: return@post call.error(401, "Pair with this host to continue.")
                val incoming = call.smallJson(600_000) ?: return@post call.error(400, "Invalid clipboard.")
                val item = presence.updateClipboard(actor, incoming.text("type") ?: "text", incoming.text("content").orEmpty())
                call.json(200, buildJsonObject { put("ok", true); put("item", item) })
            }
            route("/api/{rest...}") {
                handle {
                    if (call.clientIdentity(presence) != null) call.error(403, "This operation is outside the client session scope.")
                    else if (call.isAdmin()) call.error(404, "API route not found.")
                    else call.error(401, "Pair with this host to continue.")
                }
            }
            if (assets != null) get("/{asset...}") {
                val path = call.parameters.getAll("asset")?.joinToString("/").orEmpty()
                val file = if (path in setOf("join", "gallery")) "$path.html" else path
                if (!file.matches(Regex("[A-Za-z0-9_./-]{1,300}")) ||
                    file.split("/").any { it.isEmpty() || it.startsWith(".") }) return@get call.error(404, "Page not found.")
                val open = assets.open(file) ?: return@get call.error(404, "Page not found.")
                val mime = when (file.substringAfterLast('.')) {
                    "js", "mjs" -> "text/javascript"
                    "css" -> "text/css"
                    "svg" -> "image/svg+xml"
                    "webmanifest" -> "application/manifest+json"
                    "woff2" -> "font/woff2"
                    "wasm" -> "application/wasm"
                    else -> URLConnection.guessContentTypeFromName(file) ?: "application/octet-stream"
                }
                call.response.header("X-Content-Type-Options", "nosniff")
                call.respondOutputStream(ContentType.parse(mime)) { open.use { it.copyTo(this) } }
            }
        }
    }
    try {
        server.start(wait = false)
        runBlocking { withTimeout(5000) { server.engine.resolvedConnectors() } }
    } catch (failure: Exception) {
        server.stop(0, 500)
        throw failure
    }
    val observers = CoroutineScope(Job() + Dispatchers.Default)
    observers.launch {
        val previous = mutableMapOf<String, List<JsonObject>>()
        while (isActive) {
            val ids = presence.onlineIds()
            if (ids.isNotEmpty()) {
                val all = store.wireProgress(System.currentTimeMillis())
                ids.forEach { id ->
                    val transfers = if (id == pairing.instance) all else all.filter { it.text("senderId") == id || it.text("targetId") == id }
                    if ((transfers.isNotEmpty() || id in previous) && previous.put(id, transfers) != transfers)
                        presence.send(id, event("transfer-progress", "transfers" to kotlinx.serialization.json.JsonArray(transfers)))
                }
            }
            previous.keys.retainAll(ids)
            delay(150)
        }
    }
    observers.launch(Dispatchers.IO) {
        while (isActive) {
            names.prune(presence::online)
            if (store.automaticCleanupEnabled()) runCatching { store.cleanup(confirmed = true) }
            delay(300_000)
        }
    }
    return RunningHost(local, admin, primary, port, pairing.instance, activity) {
        observers.cancel()
        try { server.stop(250, 2000) } finally { opaque?.close() }
    }
}

internal suspend fun ApplicationCall.smallJson(max: Long = 8192): JsonObject? {
    val bytes = try { payload(max, "application/json") } catch (_: TransferProblem) { return null }
    if (bytes.size > max) return null
    return try { Json.parseToJsonElement(bytes.decodeToString()) as? JsonObject }
    catch (_: IllegalArgumentException) { null }
}

internal suspend fun ApplicationCall.requiredJson(max: Long = 8192) =
    smallJson(max) ?: throw TransferProblem(400, "Expected a JSON object within the request limit.")

internal fun JsonObject.text(key: String) = (get(key) as? JsonPrimitive)?.takeIf { it.isString }?.content
private fun Pairing.Device.asJson() = buildJsonObject { put("id", id); put("name", name) }
internal suspend fun ApplicationCall.json(code: Int, body: JsonObject) {
    response.header(HttpHeaders.CacheControl, "no-store")
    sendPayload(code, ContentType.Application.Json, body.toString().toByteArray())
}
internal suspend fun ApplicationCall.error(code: Int, text: String) = json(code, buildJsonObject { put("ok", false); put("error", text) })
internal suspend fun ApplicationCall.ok() = json(200, buildJsonObject { put("ok", true) })

private fun qrImage(url: String): String {
    val matrix = QRCodeWriter().encode(url, BarcodeFormat.QR_CODE, 0, 0)
    val svg = buildString {
        append("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 ${matrix.width} ${matrix.height}\">")
        append("<rect width=\"100%\" height=\"100%\" fill=\"white\"/><path shape-rendering=\"crispEdges\" d=\"")
        for (y in 0 until matrix.height) for (x in 0 until matrix.width) {
            if (matrix[x, y]) append("M$x,$y h1v1h-1z")
        }
        append("\"/></svg>")
    }
    return "data:image/svg+xml;base64," + Base64.getEncoder().encodeToString(svg.toByteArray())
}
