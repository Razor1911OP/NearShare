package com.nearshare.host

import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.ApplicationCall
import io.ktor.server.request.receiveChannel
import io.ktor.server.request.uri
import io.ktor.server.response.header
import io.ktor.server.response.respondBytes
import io.ktor.server.response.respondOutputStream
import io.ktor.util.AttributeKey
import io.ktor.utils.io.readBuffer
import kotlinx.io.readByteArray
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.security.GeneralSecurityException

internal data class PrivateExchange(val wire: PrivateWire, val proof: String, val type: String)
private val exchangeKey = AttributeKey<PrivateExchange>("authenticated Private request")
internal fun ApplicationCall.privateExchange() = attributes.getOrNull(exchangeKey)

internal fun ApplicationCall.clientIdentity(presence: Presence): Presence.Identity? {
    val header = request.headers[HttpHeaders.Authorization].orEmpty()
    if (!header.startsWith("Bearer ")) return null
    val client = presence.client(header.removePrefix("Bearer ")) ?: return null
    val proof = request.headers[PROOF_HEADER]
    val wire = client.grant?.privateWire ?: return client.takeIf { proof == null }
    val type = request.headers[TYPE_HEADER].orEmpty()
    val verb = request.local.method.value
    if (verb == "HEAD" || proof == null || type !in setOf("", "application/json", "application/octet-stream") ||
        (type.isNotEmpty()) != (request.headers[HttpHeaders.ContentType] == PRIVATE_MEDIA)) return null
    if (privateExchange() == null) {
        if (!wire.consumeProof(verb, request.uri, type, proof)) return null
        attributes.put(exchangeKey, PrivateExchange(wire, proof, type))
    }
    return client
}

internal suspend fun ApplicationCall.payload(max: Long, expectedType: String): ByteArray {
    val exchange = privateExchange()
    val allowance = if (exchange == null) max + 1 else minOf(max, MAX_CHUNK.toLong()) + RECORD_OVERHEAD + 1
    val body = receiveChannel().readBuffer(allowance).readByteArray()
    if (exchange == null) return body
    if (exchange.type != expectedType || body.size > max + RECORD_OVERHEAD) throw TransferProblem(400, "Invalid Private request body.")
    return try { exchange.wire.requestBody(exchange.proof, body) }
    catch (_: GeneralSecurityException) { throw TransferProblem(400, "Invalid Private request body.") }
    catch (_: IllegalArgumentException) { throw TransferProblem(400, "Invalid Private request body.") }
}

internal suspend fun ApplicationCall.sendPayload(status: Int, type: ContentType, bytes: ByteArray) {
    val exchange = privateExchange()
    if (exchange == null) {
        respondBytes(bytes, type, HttpStatusCode.fromValue(status))
        return
    }
    val encoded = protectResponse(exchange, status, type, bytes.size.toLong())
    val buffer = ByteArrayOutputStream(bytes.size + RECORD_OVERHEAD)
    encoded.send(bytes.inputStream(), buffer) { true }
    respondBytes(buffer.toByteArray(), ContentType.parse(PRIVATE_MEDIA), HttpStatusCode.fromValue(status))
}

private fun ApplicationCall.protectResponse(exchange: PrivateExchange, status: Int, type: ContentType, size: Long): PrivateResponse {
    val encoded = exchange.wire.response(exchange.proof, status, size, type.toString())
    response.header(LENGTH_HEADER, size.toString())
    response.header(META_HEADER, encoded.metadata)
    return encoded
}

internal suspend fun ApplicationCall.sendPrivateDownload(size: Long, source: () -> InputStream, active: () -> Boolean) {
    val exchange = requireNotNull(privateExchange())
    val encoded = protectResponse(exchange, 200, ContentType.Application.OctetStream, size)
    val records = maxOf(1, (size + MAX_CHUNK - 1) / MAX_CHUNK)
    respondOutputStream(ContentType.parse(PRIVATE_MEDIA), contentLength = size + RECORD_OVERHEAD * records) {
        source().use { encoded.send(it, this, active) }
    }
}
