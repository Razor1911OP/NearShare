package com.nearshare.host

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.time.Instant
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

internal class TransferProblem(val status: Int, override val message: String) : Exception(message)
internal fun JsonObject.number(key: String) = (get(key) as? JsonPrimitive)?.longOrNull
internal fun JsonObject.flag(key: String) = (get(key) as? JsonPrimitive)?.booleanOrNull == true
internal fun JsonObject.array(key: String) = get(key) as? JsonArray ?: JsonArray(emptyList())
internal fun JsonObject.updated(block: kotlinx.serialization.json.JsonObjectBuilder.() -> Unit) = buildJsonObject {
    this@updated.forEach { (key, value) -> put(key, value) }
    block()
}
internal const val MAX_CHUNK = 8 * 1024 * 1024
internal fun transferSegment(value: String): Boolean = value.isNotEmpty() && value.length <= 180 &&
    value != "." && value != ".." && value.trim() == value && !value.endsWith(".") &&
    value.none { it < ' ' || it in "\\:*?\"<>|" } &&
    !Regex("(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\\.|$)").containsMatchIn(value)

internal fun transferPath(value: String): String {
    require(value.length <= 1600 && value.split("/").all(::transferSegment) &&
        value.substringBefore("/").lowercase(Locale.ROOT) !in setOf(".session.json", ".chunks", ".nearshare-trash", ".session.json.tmp"))
    return value
}

internal class SessionStore(inbox: Path, private val presence: Presence, private val destination: HostInbox? = null) {
    private val root = Files.createDirectories(inbox.resolve(".nearshare-kotlin"))
    private val sessions = ConcurrentHashMap<String, Upload>()
    private val hostId = presence.localIdentity.id

    init {
        Files.list(root).use { dirs -> dirs.filter { Files.isDirectory(it, NOFOLLOW_LINKS) }.forEach { path ->
            val id = path.fileName.toString()
            if (validId(id)) runCatching {
                val metadata = path.resolve("session.json")
                require(Files.isRegularFile(metadata, NOFOLLOW_LINKS) && Files.size(metadata) <= 4 * 1024 * 1024)
                val record = Json.parseToJsonElement(Files.readAllBytes(metadata).decodeToString()) as JsonObject
                require(record.text("uploadId") == id)
                sessions[id] = Upload(path, record)
            }
        } }
    }

    inner class Upload(private val path: Path, initial: JsonObject) {
        @Volatile var data = initial
            private set
        val id get() = data.text("uploadId")!!
        val complete get() = data.text("status") == "completed"
        val target get() = if (data.text("targetRole") == "host") hostId else data.text("targetId").orEmpty()
        val chunkSize get() = data.number("chunkSize")!!.toInt()
        val direct get() = data.flag("direct")
        val sources get() = data.array("files").map { it as JsonObject }
        private val chunks = sources.mapIndexed { index, file ->
            ChunkFile(path.resolve("file-$index"), file.number("bytes")!!, chunkSize)
        }

        fun prepareInbox() {
            if (data.text("targetRole") != "host" || destination == null) return
            val files = sources.associate { it.text("relativePath")!! to it.number("bytes")!! }
            val remaining = sources.mapIndexed { index, file ->
                val size = file.number("bytes")!!
                size - chunks[index].ranges().sumOf { range ->
                    minOf(chunkSize.toLong(), size - range.toLong() * chunkSize).coerceAtLeast(0)
                }
            }.sum()
            prepareDestination(id, files, remaining)
        }

        private fun publishInbox() {
            if (data.text("targetRole") != "host" || destination == null || data.flag("published")) return
            storage {
                val files = sources.filterNot { it.flag("removed") }
                destination.prepare(id, files.associate { it.text("relativePath")!! to it.number("bytes")!! }, 0)
                try {
                    sources.forEachIndexed { index, file ->
                        if (!file.flag("removed")) destination.publish(id, file.text("relativePath")!!, chunks[index].partial, file.text("sha256")!!)
                    }
                    update { put("published", true) }
                } finally { destination.finish(id) }
            }
        }

        fun owner(actor: Presence.Identity) = actor.host || data.text("senderRole") == "client" && data.text("senderId") == actor.id
        fun visible(actor: Presence.Identity) = owner(actor) || data.text("targetRole") == "client" && target == actor.id

        @Synchronized fun update(change: kotlinx.serialization.json.JsonObjectBuilder.() -> Unit) {
            val next = data.updated(change)
            writeManifest(path, next)
            data = next
        }

        @Synchronized fun description(resumed: Boolean, directReady: Boolean) = buildJsonObject {
            put("ok", true)
            put("uploadId", id)
            put("resumed", resumed)
            put("direct", direct && directReady)
            put("chunkSize", chunkSize)
            put("files", buildJsonArray { sources.forEachIndexed { i, file ->
                add(file.updated {
                    put("index", i)
                    put("totalChunks", chunks[i].chunkCount)
                    put("uploadedChunks", buildJsonArray { chunks[i].ranges().forEach { add(JsonPrimitive(it)) } })
                })
            } })
        }

        @Synchronized fun put(actor: Presence.Identity, index: Int, chunk: Int, bytes: ByteArray): Boolean {
            if (!owner(actor)) throw TransferProblem(403, "This upload belongs to another device.")
            if (complete) throw TransferProblem(409, "This upload is complete.")
            if (!presence.current(actor)) throw TransferProblem(401, "The sending session ended.")
            val written = chunks.getOrNull(index)?.write(chunk, bytes) ?: throw TransferProblem(400, "Invalid file index.")
            if (written) lastChange = Instant.now().toString()
            return written
        }

        @Volatile private var lastChange = initial.text("createdAt").orEmpty()
        fun progress() = buildJsonObject {
            put("id", id)
            put("sender", data.text("senderName"))
            put("updatedAt", lastChange)
            put("files", buildJsonArray { sources.forEachIndexed { index, file ->
                val size = file.number("bytes")!!
                val ranges = chunks[index].ranges()
                add(buildJsonObject {
                    put("name", file.text("originalName"))
                    put("total", chunks[index].chunkCount)
                    put("received", ranges.size)
                    put("bytes", size)
                    put("receivedBytes", ranges.sumOf { minOf(chunkSize.toLong(), size - it.toLong() * chunkSize) })
                })
            } })
        }

        @Synchronized fun finish(actor: Presence.Identity, hashes: List<String>): JsonObject {
            if (!owner(actor)) throw TransferProblem(403, "This upload belongs to another device.")
            if (complete) {
                publishInbox()
                return publicRecord()
            }
            if (hashes.size != chunks.size || hashes.any { !Regex("[0-9a-f]{64}").matches(it) }) {
                throw TransferProblem(400, "Provide SHA-256 for every file.")
            }
            if (chunks.any { it.ranges().size != it.chunkCount }) throw TransferProblem(409, "Some ranges are still missing.")
            chunks.forEachIndexed { index, file ->
                if (!file.verify(hashes[index]) { presence.current(actor) }) {
                    file.resetRanges()
                    throw TransferProblem(422, "A staged file did not match its SHA-256.")
                }
            }
            if (!presence.current(actor)) throw TransferProblem(401, "The sending session ended.")
            val files = sources
            update {
                put("status", "completed")
                put("receivedAt", Instant.now().toString())
                put("files", buildJsonArray { files.forEachIndexed { index, file -> add(file.updated { put("sha256", hashes[index]) }) } })
            }
            publishInbox()
            return publicRecord()
        }

        fun publicRecord(): JsonObject {
            val snapshot = data
            val files = snapshot.array("files").map { it as JsonObject }.filterNot { it.flag("removed") }
            return snapshot.updated {
                put("verified", true)
                put("mode", if (snapshot.flag("encrypted")) "Private" else "Turbo")
                put("folder", id)
                put("fileCount", files.size)
                put("totalBytes", files.sumOf { it.number("bytes") ?: 0 })
                put("files", JsonArray(files))
            }
        }

        @Synchronized fun directRange(index: Int, chunk: Int): ByteArray? {
            if (sources.getOrNull(index)?.flag("removed") == true) throw TransferProblem(404, "The file was removed.")
            return chunks.getOrNull(index)?.let { it.read(chunk) } ?: if (index in chunks.indices) null else
                throw TransferProblem(400, "Invalid file index.")
        }

        @Synchronized fun file(relative: String): Pair<JsonObject, Path>? {
            if (!complete) return null
            val index = sources.indexOfFirst { !it.flag("removed") && it.text("relativePath") == relative }
            return sources.getOrNull(index)?.let { it to chunks[index].partial }
        }

        @Synchronized fun edit(relative: String, next: String?) {
            if (!complete) throw TransferProblem(404, "Inbox file unavailable.")
            if (direct && data.text("targetRole") == "client" && !data.flag("delivered")) {
                throw TransferProblem(409, "Wait for the receiver to finish saving.")
            }
            val files = sources
            val index = files.indexOfFirst { !it.flag("removed") && it.text("relativePath") == relative }
            if (index < 0) throw TransferProblem(404, "Inbox file unavailable.")
            if (next != null && files.any { !it.flag("removed") && it.text("relativePath").equals(next, ignoreCase = true) }) {
                throw TransferProblem(409, "That name is already taken.")
            }
            update {
                put("files", buildJsonArray { files.forEachIndexed { i, file ->
                    add(if (i != index) file else file.updated {
                        if (next == null) put("removed", true) else {
                            put("relativePath", next)
                            put("originalName", next.substringAfterLast("/"))
                        }
                    })
                } })
            }
        }
    }

    fun get(id: String?) = id?.let { sessions[it] }
    fun activeTransfers() = JsonArray(sessions.values.filterNot { it.complete }.take(50).map(Upload::progress))
    fun waitingFor(id: String) = sessions.values.filter {
        it.direct && it.target == id && it.data.text("targetRole") == "client" && !it.data.flag("delivered")
    }.sortedByDescending { it.data.text("createdAt") }.take(100)
    fun history(actor: Presence.Identity) = sessions.values.filter { it.complete && it.visible(actor) }
        .map(Upload::publicRecord).filter { it.number("fileCount") != 0L }
        .sortedByDescending { it.text("receivedAt") }.take(100)

    @Synchronized fun begin(actor: Presence.Identity, body: JsonObject): Pair<Upload, Boolean> {
        val target = body.text("targetId").orEmpty()
        require(target.length <= 120 && target.all { it.isLetterOrDigit() || it in "._:-" })
        val toHost = target.isEmpty() || target == hostId
        val files = body.array("files").map { value ->
            val file = value as? JsonObject ?: throw TransferProblem(400, "Invalid file metadata.")
            val path = transferPath(file.text("relativePath") ?: file.text("name") ?: "")
            val bytes = file.number("size") ?: -1
            require(bytes in 0..MAX_FILE_SIZE)
            buildJsonObject {
                put("relativePath", path)
                put("originalName", path.substringAfterLast("/"))
                put("bytes", bytes)
                put("mimeType", file.text("type")?.take(120) ?: "application/octet-stream")
                put("lastModified", file.number("lastModified") ?: 0)
            }
        }
        require(files.size in 1..10_000)
        val paths = files.map { it.text("relativePath")!!.lowercase(Locale.ROOT) }
        val unique = paths.toSet()
        require(unique.size == paths.size && paths.none { p -> p.indices.any { i -> p[i] == '/' && p.substring(0, i) in unique } })
        val known = get(body.text("resumeUploadId"))
        val role = if (actor.host) "host" else "client"
        val encrypted = actor.grant?.privateWire != null || presence.privateEnabled()
        val direct = body.flag("direct") && actor.id != (if (toHost) hostId else target) &&
            presence.capable(actor.id) && presence.capable(if (toHost) hostId else target)
        if (known != null) synchronized(known) {
            val match = !known.complete && known.data.text("senderRole") == role &&
                (known.data.text("senderId") == actor.id || body.flag("recover")) &&
                (known.data.text("targetId") == target || toHost && known.data.text("targetRole") == "host") &&
                known.sources == files
            if (match) {
                known.prepareInbox()
                known.update {
                    put("senderId", actor.id)
                    put("senderName", actor.device.name)
                    put("targetId", target)
                    put("encrypted", known.data.flag("encrypted") || encrypted)
                }
                return known to true
            }
        }
        if (body.flag("recover")) throw TransferProblem(409, "Resume ID doesn't match the selected files or destination.")
        val total = files.fold(0L) { sum, f -> Math.addExact(sum, f.number("bytes")!!) }
        if (total > root.toFile().usableSpace) throw TransferProblem(507, "Not enough free space in the host inbox.")
        val id = UUID.randomUUID().toString()
        if (toHost) prepareDestination(id, files.associate { it.text("relativePath")!! to it.number("bytes")!! }, total)
        val chunkSize = body.number("preferredChunkSize")?.takeIf { it in 65536..MAX_CHUNK } ?: (1024 * 1024L)
        val data = buildJsonObject {
            put("uploadId", id)
            put("senderId", actor.id)
            put("senderName", actor.device.name)
            put("senderRole", role)
            put("targetId", target)
            put("targetRole", if (toHost) "host" else "client")
            put("chunkSize", chunkSize)
            put("direct", direct)
            put("encrypted", encrypted)
            put("status", "active")
            put("createdAt", Instant.now().toString())
            put("files", JsonArray(files))
        }
        val path = Files.createDirectory(root.resolve(id))
        val created = Upload(path, data)
        writeManifest(path, data)
        sessions[id] = created
        return created to false
    }

    private fun prepareDestination(id: String, files: Map<String, Long>, remaining: Long) {
        if (destination == null) return
        storage {
            destination.prepare(id, files, remaining)
            destination.finish(id)
        }
    }

    private fun storage(operation: () -> Unit) {
        try { operation() }
        catch (issue: Exception) {
            throw TransferProblem(507, issue.message ?: "The selected inbox is unavailable.")
        }
    }

    private companion object {
        const val MAX_FILE_SIZE = 1024L * 1024 * 1024 * 1024
        fun validId(id: String) = runCatching { UUID.fromString(id).toString() == id }.getOrDefault(false)

        fun writeManifest(directory: Path, data: JsonObject) {
            val encoded = data.toString().toByteArray()
            require(encoded.size <= 4 * 1024 * 1024)
            val temporary = Files.createTempFile(directory, ".session-", ".tmp")
            try {
                FileChannel.open(temporary, StandardOpenOption.WRITE).use {
                    val buffer = ByteBuffer.wrap(encoded)
                    while (buffer.hasRemaining()) it.write(buffer)
                    it.force(true)
                }
                Files.move(temporary, directory.resolve("session.json"), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
            } finally { Files.deleteIfExists(temporary) }
        }
    }
}
