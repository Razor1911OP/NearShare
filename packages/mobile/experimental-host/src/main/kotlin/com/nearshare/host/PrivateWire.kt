package com.nearshare.host

import com.google.crypto.tink.subtle.Hkdf
import com.google.crypto.tink.subtle.XChaCha20Poly1305
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.InputStream
import java.io.OutputStream
import java.nio.ByteBuffer
import java.security.GeneralSecurityException
import java.util.Base64

internal const val PRIVATE_PROTOCOL = "nearshare.private.v1"
internal const val PRIVATE_MEDIA = "application/x-nearshare-private"
internal const val PROOF_HEADER = "x-nearshare-private-proof"
internal const val TYPE_HEADER = "x-nearshare-private-body-type"
internal const val LENGTH_HEADER = "x-nearshare-private-length"
internal const val META_HEADER = "x-nearshare-private-meta"
internal const val RECORD_OVERHEAD = 40

private val encoder = Base64.getUrlEncoder().withoutPadding()
private val decoder = Base64.getUrlDecoder()
private val proofPattern = Regex("[0-9]{13}\\.[A-Za-z0-9_-]{54}")
private val base64Pattern = Regex("[A-Za-z0-9_-]+")
private const val WINDOW = 60_000L

internal class PrivateWire(key: String) {
    private val secret = decode(key).also { require(it.size == 64) }
    private val seen = HashMap<String, Long>()
    private fun box(purpose: String): XChaCha20Poly1305 = XChaCha20Poly1305(
        Hkdf.computeHkdf("HmacSha256", secret, null, "NearShare private record v1 / $purpose".toByteArray(), 32),
    )
    fun protectedReply(context: String, payload: JsonObject): String = encode(
        box("host pairing reply").encrypt(payload.toString().toByteArray(), context.toByteArray()),
    )
    fun verifiesClaim(context: String, proof: String?): Boolean =
        proof?.length == 54 && verified { box("client approval proof").decrypt(decode(proof), context.toByteArray()).isEmpty() }

    @Synchronized
    fun consumeProof(method: String, target: String, type: String, proof: String, now: Long = System.currentTimeMillis()): Boolean {
        if (!proofPattern.matches(proof)) return false
        val timestamp = proof.substringBefore('.').toLong()
        if (timestamp < now - WINDOW || timestamp > now + WINDOW) return false
        seen.entries.removeIf { it.value < now }
        if (proof in seen || seen.size >= 4096) return false
        val verified = verified {
            box("HTTP request proof").decrypt(decode(proof.substringAfter('.')),
                associated(JsonPrimitive(method), JsonPrimitive(target), JsonPrimitive(type), JsonPrimitive(timestamp))).isEmpty()
        }
        if (verified) seen[proof] = timestamp + WINDOW
        return verified
    }

    fun requestBody(proof: String, bytes: ByteArray): ByteArray {
        require(bytes.size in RECORD_OVERHEAD..MAX_CHUNK + RECORD_OVERHEAD)
        return box("HTTP request body").decrypt(bytes, associated(JsonPrimitive(proof)))
    }
    fun response(proof: String, status: Int, bytes: Long, type: String): PrivateResponse {
        require(bytes >= 0)
        val context = associated(JsonPrimitive(proof), JsonPrimitive(status), JsonPrimitive(bytes))
        val metadata = encode(box("HTTP response metadata").encrypt(type.toByteArray(), context))
        return PrivateResponse(metadata, context, bytes, box("HTTP response stream"))
    }
    fun socket(proof: String) = SocketWire(box("host WebSocket messages"), box("client WebSocket messages"), proof)
}

internal class PrivateResponse(
    val metadata: String, private val context: ByteArray, private val size: Long, private val cipher: XChaCha20Poly1305,
) {
    fun send(input: InputStream, output: OutputStream, active: () -> Boolean) {
        var remaining = size
        var index = 0L
        do {
            if (!active()) throw java.io.IOException("Private response revoked.")
            val record = ByteArray(minOf(MAX_CHUNK.toLong(), remaining).toInt())
            var offset = 0
            while (offset < record.size) {
                val read = input.read(record, offset, record.size - offset)
                if (read < 0) throw java.io.EOFException("Private response ended before verification.")
                offset += read
            }
            val associated = ByteBuffer.allocate(context.size + 16).put(context).putLong(size).putLong(index++).array()
            output.write(cipher.encrypt(record, associated))
            remaining -= record.size
        } while (remaining > 0)
    }
}

internal class SocketWire(private val sender: XChaCha20Poly1305, private val receiver: XChaCha20Poly1305, private val proof: String) {
    private var sent = 0L
    private var received = 0L
    @Synchronized fun enqueue(value: JsonObject, send: (ByteArray) -> Boolean): Boolean {
        val record = sender.encrypt(value.toString().toByteArray(), "$proof/$sent".toByteArray())
        val accepted = send(record)
        if (accepted) sent++
        return accepted
    }
    @Synchronized fun read(bytes: ByteArray): JsonObject {
        require(bytes.size in RECORD_OVERHEAD..MAX_CHUNK + RECORD_OVERHEAD)
        val plaintext = receiver.decrypt(bytes, "$proof/$received".toByteArray()).decodeToString(throwOnInvalidSequence = true)
        val message = Json.parseToJsonElement(plaintext) as? JsonObject ?: throw GeneralSecurityException("Invalid Private message.")
        received++
        return message
    }
}

private fun associated(vararg values: JsonPrimitive) = JsonArray(values.toList()).toString().toByteArray()
internal fun encode(bytes: ByteArray): String = encoder.encodeToString(bytes)
private fun decode(value: String): ByteArray {
    require(base64Pattern.matches(value))
    val bytes = decoder.decode(value)
    require(encode(bytes) == value)
    return bytes
}
private inline fun verified(block: () -> Boolean): Boolean = try { block() }
catch (_: IllegalArgumentException) { false }
catch (_: GeneralSecurityException) { false }
