package com.nearshare.host

import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.call
import io.ktor.server.request.receiveChannel
import io.ktor.server.response.header
import io.ktor.server.response.respondBytes
import io.ktor.server.response.respondOutputStream
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.put
import io.ktor.utils.io.readBuffer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.io.readByteArray
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.IOException
import java.net.URLEncoder
import java.nio.file.Files
import java.nio.file.Path
import java.security.SecureRandom
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

internal fun Route.transfers(store: SessionStore, presence: Presence, activity: AtomicInteger, identity: (ApplicationCall) -> Presence.Identity?) {
    data class Ticket(val actor: Presence.Identity, val upload: String, val path: String, val expiresAt: Long)
    val tickets = ConcurrentHashMap<String, Ticket>()
    val random = SecureRandom()
    fun actor(call: ApplicationCall) = identity(call) ?: throw TransferProblem(401, "Pair with this host to continue.")
    fun upload(id: String?) = store.get(id) ?: throw TransferProblem(404, "Upload session not found.")
    fun owns(upload: SessionStore.Upload, actor: Presence.Identity) {
        if (!upload.owner(actor)) throw TransferProblem(403, "This upload belongs to another device.")
    }
    fun offer(upload: SessionStore.Upload) {
        if (upload.direct && upload.data.text("targetRole") == "client" && presence.capable(upload.target)) {
            presence.send(upload.target, event("direct-offer", "uploadId" to JsonPrimitive(upload.id)))
        }
    }
    presence.onDirectReady = { id -> store.waitingFor(id).forEach(::offer) }

    post("/api/upload/session/start") { call.transfer {
        val sender = actor(call)
        val body = call.requiredJson(2 * 1024 * 1024L)
        val (session, resumed) = withContext(Dispatchers.IO) { store.begin(sender, body) }
        offer(session)
        call.json(200, withContext(Dispatchers.IO) {
            session.description(resumed, presence.capable(sender.id) && presence.capable(session.target))
        })
    } }
    get("/api/upload/session/{id}") { call.transfer {
        val sender = actor(call)
        val session = upload(call.parameters["id"])
        owns(session, sender)
        call.json(200, withContext(Dispatchers.IO) { session.description(true, true) })
    } }
    put("/api/upload/session/{id}/chunk") { call.transfer(activity) {
        val sender = actor(call)
        val session = upload(call.parameters["id"])
        owns(session, sender)
        val fileIndex = call.request.queryParameters["fileIndex"]?.toIntOrNull() ?: throw TransferProblem(400, "Invalid file index.")
        val chunkIndex = call.request.queryParameters["chunkIndex"]?.toIntOrNull() ?: throw TransferProblem(400, "Invalid chunk index.")
        val bytes = call.payload(session.chunkSize.toLong(), "application/octet-stream")
        if (bytes.size > session.chunkSize) throw TransferProblem(413, "Chunk exceeds the negotiated range.")
        val written = withContext(Dispatchers.IO) { session.put(sender, fileIndex, chunkIndex, bytes) }
        call.json(200, buildJsonObject { put("ok", true); put("alreadyHad", !written) })
    } }
    post("/api/upload/session/{id}/complete") { call.transfer(activity) {
        val sender = actor(call)
        val session = upload(call.parameters["id"])
        owns(session, sender)
        val hashes = call.requiredJson(1024 * 1024L).array("sha256s").map { (it as? JsonPrimitive)?.content.orEmpty() }
        val record = withContext(Dispatchers.IO) {
            session.verifying = true
            try { session.finish(sender, hashes) } finally { session.verifying = false }
        }
        val done = event("files-received", "upload" to record)
        (setOf(presence.localIdentity.id, sender.id, session.target)).forEach { presence.send(it, done) }
        call.json(200, buildJsonObject { put("ok", true); put("upload", record) })
    } }
    post("/api/upload/session/{id}/control") { call.transfer {
        val sender = actor(call)
        val session = upload(call.parameters["id"])
        owns(session, sender)
        val state = call.requiredJson().text("state")
        if (state !in setOf("paused", "cancelled")) throw TransferProblem(400, "Choose Pause or Cancel.")
        withContext(Dispatchers.IO) { session.control(sender, requireNotNull(state)) }
        call.ok()
    } }
    get("/api/history") { call.transfer {
        val viewer = actor(call)
        call.json(200, buildJsonObject { put("uploads", JsonArray(store.history(viewer))) })
    } }
    post("/api/direct/read") { call.transfer(activity) {
        val recipient = actor(call)
        val body = call.requiredJson()
        val session = store.get(body.text("uploadId"))
        if (recipient.host || session == null || !session.direct || session.data.text("targetRole") != "client" || session.target != recipient.id) {
            throw TransferProblem(403, "Direct transfer unavailable for this device.")
        }
        if (!presence.capable(recipient.id)) throw TransferProblem(503, "Waiting for the recipient to reconnect.")
        if (body.flag("ack") && session.complete) {
            synchronized(session) {
                if (!session.data.flag("delivered")) {
                    session.update { put("delivered", true) }
                    session.data.text("senderId")?.let { presence.send(it, event("direct-saved", "uploadId" to JsonPrimitive(session.id))) }
                }
            }
            return@transfer call.ok()
        }
        val chunk = body.number("chunkIndex")
        if (chunk == null && !body.containsKey("chunkIndex")) {
            return@transfer call.json(200, buildJsonObject {
                put("senderId", session.data.text("senderId")); put("senderName", session.data.text("senderName"))
                put("chunkSize", session.chunkSize); put("files", JsonArray(session.sources))
            })
        }
        val fileIndex = body.number("fileIndex")?.takeIf { it in 0..Int.MAX_VALUE }?.toInt()
            ?: throw TransferProblem(400, "Invalid file index.")
        val chunkIndex = chunk?.takeIf { it in 0..Int.MAX_VALUE }?.toInt()
            ?: throw TransferProblem(400, "Invalid chunk index.")
        val bytes = withContext(Dispatchers.IO) { session.directRange(fileIndex, chunkIndex) }
            ?: return@transfer call.json(202, buildJsonObject { put("waiting", true) })
        if (!presence.current(recipient)) throw TransferProblem(403, "This device was removed.")
        call.sendPayload(200, ContentType.Application.OctetStream, bytes)
    } }
    post("/api/download-ticket") { call.transfer {
        val viewer = actor(call)
        if (call.privateExchange() != null) throw TransferProblem(403, "Private downloads use authenticated streaming.")
        val body = call.requiredJson()
        val session = upload(body.text("uploadId"))
        val path = body.text("relativePath").orEmpty()
        if (!session.visible(viewer) || session.file(path) == null) throw TransferProblem(404, "File not found.")
        val now = System.currentTimeMillis()
        tickets.values.removeIf { it.expiresAt <= now }
        if (tickets.size >= 1000) throw TransferProblem(429, "Too many download tickets.")
        val ticket = ByteArray(32).apply(random::nextBytes).let { Base64.getUrlEncoder().withoutPadding().encodeToString(it) }
        tickets[ticket] = Ticket(viewer, session.id, path, now + 120_000)
        val encoded = URLEncoder.encode(path, "UTF-8").replace("+", "%20")
        call.json(200, buildJsonObject { put("path", "/api/download/" + session.id + "/" + encoded + "?ticket=" + ticket) })
    } }
    get("/api/download/{id}/{relative...}") { call.transfer(activity) {
        val id = call.parameters["id"]
        val relative = call.parameters.getAll("relative")?.joinToString("/").orEmpty()
        val ticket = call.request.queryParameters["ticket"]?.let(tickets::get)
        val viewer = identity(call) ?: ticket?.actor?.takeIf {
            ticket.expiresAt > System.currentTimeMillis() && ticket.upload == id && ticket.path == relative &&
                presence.current(it) && (!it.host || call.request.local.remoteAddress == "127.0.0.1")
        } ?: throw TransferProblem(401, "Pair with this host to continue.")
        if (call.privateExchange() != null) throw TransferProblem(403, "Use the Private download endpoint.")
        val session = upload(id)
        if (!session.visible(viewer)) throw TransferProblem(404, "File not found.")
        val (meta, file) = session.file(relative) ?: throw TransferProblem(404, "File not found.")
        call.sendFile(meta, file) { presence.current(viewer) }
    } }
    post("/api/client/private-download") { call.transfer(activity) {
        val viewer = actor(call)
        if (call.privateExchange() == null) throw TransferProblem(403, "Private session required.")
        val access = call.requiredJson()
        val session = upload(access.text("uploadId"))
        if (!session.visible(viewer)) throw TransferProblem(404, "File not found.")
        val (meta, file) = session.file(access.text("relativePath").orEmpty()) ?: throw TransferProblem(404, "File not found.")
        call.sendPrivateDownload(meta.number("bytes") ?: throw TransferProblem(409, "Unknown download size."),
            { Files.newInputStream(file) }, { presence.current(viewer) })
    } }
    post("/api/admin/inbox") { call.transfer {
        val admin = identity(call)?.takeIf { it.host } ?: throw TransferProblem(403, "Host administration requires a local admin session.")
        val body = call.requiredJson()
        val session = upload(body.text("uploadId"))
        owns(session, admin)
        val next = when (body.text("op")) {
            "move" -> runCatching { transferPath(body.text("next").orEmpty()) }.getOrElse { throw TransferProblem(409, "Invalid destination.") }
            "trash" -> null
            else -> throw TransferProblem(400, "Unsupported inbox action.")
        }
        withContext(Dispatchers.IO) { session.edit(body.text("relativePath").orEmpty(), next) }
        call.ok()
    } }
}

private suspend fun ApplicationCall.sendFile(meta: JsonObject, file: Path, active: () -> Boolean) {
    val safeName = meta.text("originalName").orEmpty().replace(Regex("[^A-Za-z0-9._ -]"), "_")
    response.header(HttpHeaders.ContentDisposition, "attachment; filename=\"$safeName\"")
    response.header(HttpHeaders.CacheControl, "no-store")
    // Keep the exact length so a revocation during a download cannot look like a complete file.
    respondOutputStream(ContentType.Application.OctetStream, contentLength = meta.number("bytes")) {
        withContext(Dispatchers.IO) {
            Files.newInputStream(file).use { input ->
                val buffer = ByteArray(64 * 1024)
                while (true) {
                    if (!active()) throw IOException("Download revoked.")
                    val read = input.read(buffer)
                    if (read < 0) break
                    write(buffer, 0, read)
                }
            }
        }
    }
}

private suspend fun ApplicationCall.transfer(activity: AtomicInteger? = null, block: suspend () -> Unit) {
    activity?.incrementAndGet()
    try {
        block()
    } catch (problem: TransferProblem) {
        error(problem.status, problem.message)
    } catch (_: IllegalArgumentException) {
        error(400, "Invalid transfer parameters.")
    } catch (_: ArithmeticException) {
        error(400, "Transfer size is out of range.")
    } finally {
        activity?.decrementAndGet()
    }
}
