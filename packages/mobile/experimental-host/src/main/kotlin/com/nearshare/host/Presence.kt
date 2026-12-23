package com.nearshare.host

import io.ktor.server.websocket.DefaultWebSocketServerSession
import io.ktor.websocket.CloseReason
import io.ktor.websocket.Frame
import io.ktor.websocket.close
import io.ktor.websocket.readBytes
import io.ktor.websocket.readText
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put
import java.time.Instant
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

internal class Presence(private val pairing: Pairing, private val name: String, private val nativeInbox: Boolean = false,
                        private val names: DeviceNames? = null) {
    data class Identity(val device: Pairing.Device, val grant: Pairing.Grant? = null) {
        val id get() = device.id
        val host get() = grant == null
    }
    private data class Peer(
        val identity: Identity, val socket: DefaultWebSocketServerSession, val wire: SocketWire?,
        @Volatile var direct: Boolean = false,
    )
    private val peers = ConcurrentHashMap<String, Peer>()
    private val hostDevice = Pairing.Device(pairing.instance, "This device (Host)")
    val localIdentity = Identity(hostDevice)
    @Volatile var clipboard: JsonObject? = null
        private set
    var onDirectReady: (String) -> Unit = {}

    fun capable(id: String) = (nativeInbox && id == hostDevice.id) || peers[id]?.direct == true
    fun privateEnabled() = pairing.privateEnabled
    fun online(id: String) = peers.containsKey(id)
    fun onlineIds() = peers.keys.toSet()
    fun client(token: String) = pairing.session(token)?.let { Identity(it.device.copy(name = names?.get(it.device.id) ?: it.device.name), it) }
    fun current(identity: Identity) = identity.grant?.let { pairing.session(it.token) != null } ?: true

    private fun device(device: Pairing.Device) = buildJsonObject {
        put("id", device.id)
        put("name", names?.get(device.id) ?: device.name)
        put("kind", if (device.id == hostDevice.id && !nativeInbox) "desktop" else "phone")
        put("os", if (device.id == hostDevice.id) "NearShare host" else "Paired")
        put("link", "LAN")
        put("online", device.id == hostDevice.id || online(device.id))
        put("trusted", true)
        put("capabilities", buildJsonArray { listOf("files", "notes", "clipboard").forEach { add(JsonPrimitive(it)) } })
    }

    fun roster() = buildJsonArray {
        add(device(hostDevice))
        val current = pairing.snapshot().devices.associateBy(Pairing.Device::id).toMutableMap()
        names?.roster()?.forEach { row -> row.text("id")?.let { id ->
            current.putIfAbsent(id, Pairing.Device(id, row.text("name").orEmpty()))
        } }
        current.values.forEach { add(device(it)) }
    }

    fun publishRoster() = publish(event("devices", "devices" to roster()))

    fun send(id: String, value: JsonObject) {
        val peer = peers[id] ?: return
        val outgoing = peer.socket.outgoing
        if (peer.wire == null) outgoing.trySend(Frame.Text(value.toString()))
        else if (!peer.wire.enqueue(value) { outgoing.trySend(Frame.Binary(true, it)).isSuccess }) {
            peer.socket.launch { peer.socket.close(CloseReason(1008.toShort(), "Private connection lost.")) }
        }
    }

    private fun publish(value: JsonObject, except: String? = null) {
        peers.keys.forEach { if (it != except) send(it, value) }
    }

    fun updateClipboard(identity: Identity, type: String, content: String): JsonObject {
        val item = buildJsonObject {
            put("type", type.take(20))
            put("content", content.take(500_000))
            put("from", device(identity.device))
            put("senderId", identity.id)
            put("senderName", identity.device.name)
            put("at", Instant.now().toString())
        }
        clipboard = item
        publish(event("clipboard-update", "item" to item), identity.id)
        return item
    }

    suspend fun revoke(id: String) {
        pairing.revoke(id)
        peers.remove(id)?.socket?.close(CloseReason(1008.toShort(), "Access revoked"))
        publish(event("devices", "devices" to roster()))
    }

    private fun notice(type: String, subject: Pairing.Device) = event(type, "device" to device(subject), "devices" to roster())

    suspend fun accept(identity: Identity, socket: DefaultWebSocketServerSession, diagnostic: Boolean, wire: SocketWire? = null) {
        if (!current(identity)) {
            socket.close(CloseReason(1008.toShort(), "Client session expired"))
            return
        }
        if (diagnostic) {
            val value = event("diagnostic", "ok" to JsonPrimitive(true))
            if (wire == null) socket.send(Frame.Text(value.toString()))
            else wire.enqueue(value) { socket.outgoing.trySend(Frame.Binary(true, it)).isSuccess }
            return
        }
        val peer = Peer(identity, socket, wire)
        if (!identity.host) names?.seen(identity.id)
        val previous = peers.put(identity.id, peer)
        previous?.socket?.close(CloseReason(4001.toShort(), "A newer connection signed in"))
        val expiry = identity.grant?.let { grant -> socket.launch {
            delay((grant.expiresAt - System.currentTimeMillis()).coerceAtLeast(1))
            socket.close(CloseReason(1008.toShort(), "Client session expired"))
        } }
        try {
            send(identity.id, event(
                "hello",
                "host" to buildJsonObject { put("id", hostDevice.id); put("name", name) },
                "self" to device(identity.device),
                "devices" to roster(),
            ))
            if (!identity.host) publish(notice("device-online", identity.device), identity.id)
            for (frame in socket.incoming) {
                if (!current(identity)) {
                    socket.close(CloseReason(1008.toShort(), "Client session expired"))
                    break
                }
                val json = if (wire != null) {
                    val opened = runCatching { wire.read((frame as Frame.Binary).readBytes()) }.getOrNull()
                    if (opened == null) {
                        socket.close(CloseReason(1008.toShort(), "Invalid Private message"))
                        break
                    }
                    opened
                } else {
                    if (frame !is Frame.Text) continue
                    runCatching { Json.parseToJsonElement(frame.readText()) as? JsonObject }.getOrNull() ?: continue
                }
                if (peers[identity.id] === peer) handle(peer, json)
            }
        } finally {
            expiry?.cancel()
            if (peers.remove(identity.id, peer) && !identity.host) {
                names?.seen(identity.id)
                publish(notice("device-offline", identity.device))
            }
        }
    }

    private fun handle(peer: Peer, msg: JsonObject) {
        val self = peer.identity
        val target = msg.text("targetId").orEmpty()
        when (msg.text("type")) {
            "direct-ready" -> {
                peer.direct = (msg["version"] as? JsonPrimitive)?.intOrNull == 1
                send(self.id, event("direct-ready", "version" to JsonPrimitive(if (peer.direct) 1 else 0)))
                if (peer.direct) onDirectReady(self.id)
            }
            "ping" -> send(self.id, event("pong", "at" to JsonPrimitive(Instant.now().toString())))
            "devices-request" -> send(self.id, event("devices", "devices" to roster()))
            "clipboard-sync" -> updateClipboard(self, msg.text("contentType") ?: "text", msg.text("content").orEmpty())
            "send-note" -> {
                val id = msg.text("noteId")?.take(120) ?: UUID.randomUUID().toString()
                val sentAt = JsonPrimitive(Instant.now().toString())
                val note = event(
                    "new-note", "noteId" to JsonPrimitive(id),
                    "sender" to device(self.device), "targetId" to JsonPrimitive(target),
                    "text" to JsonPrimitive(msg.text("text").orEmpty().take(8000)),
                    "html" to JsonPrimitive(msg.text("html").orEmpty().take(16000)),
                    "replyTo" to (msg.text("replyTo")?.take(120)?.let(::JsonPrimitive) ?: kotlinx.serialization.json.JsonNull),
                    "at" to sentAt,
                )
                if (target.isEmpty()) publish(note, self.id) else send(target, note)
                send(self.id, event("note-status", "noteId" to JsonPrimitive(id), "status" to JsonPrimitive("delivered"), "at" to sentAt))
            }
            "note-read" -> send(target, event("note-status",
                "noteId" to JsonPrimitive(msg.text("noteId").orEmpty().take(120)), "status" to JsonPrimitive("read")))
        }
    }
}

internal fun event(type: String, vararg properties: Pair<String, kotlinx.serialization.json.JsonElement>) = buildJsonObject {
    put("type", type)
    properties.forEach { (key, value) -> put(key, value) }
}
