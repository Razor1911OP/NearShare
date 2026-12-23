package com.nearshare.host

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import java.util.UUID

internal class Pairing(
    private val now: () -> Long = System::currentTimeMillis,
    private val ttl: Long = 120_000,
    private val failureLimit: Int = 5,
    private val allowLoopbackFixture: Boolean = false,
    private val opaque: OpaqueProvider? = null,
    initialPrivate: Boolean = false,
    private val ownAddresses: Set<String> = emptySet(),
    private val names: DeviceNames? = null,
) {
    data class Device(val id: String, val name: String)
    data class Invitation(val code: String, val expiresAt: Long)
    data class Grant(val token: String, val device: Device, val expiresAt: Long, val privateWire: PrivateWire? = null)
    data class Pending(val id: String, val device: Device, val expiresAt: Long)
    data class Snapshot(val invitation: Invitation, val approval: Boolean, val pending: List<Pending>, val devices: List<Device>)
    data class Result(
        val status: Int, val error: String? = null, val waiting: Pending? = null,
        val grant: Grant? = null, val retryAfter: Long? = null, val protected: JsonObject? = null,
    )
    private data class Approval(
        val pending: Pending, val allowed: Boolean? = null, val wire: PrivateWire? = null,
        val protectedGrant: String? = null, val expiresAt: Long = pending.expiresAt,
    )
    private data class Attempts(val failures: Int, val lockedUntil: Long, val latest: Long)
    private data class Challenge(val id: String, val device: Device, val ip: String, val expiresAt: Long)

    private val random = SecureRandom()
    val instance: String = UUID.randomUUID().toString()
    private val approvals = mutableMapOf<String, Approval>()
    private val grants = mutableMapOf<String, Grant>()
    private val attempts = mutableMapOf<String, Attempts>()
    private var approvalRequired = true
    @Volatile var privateEnabled = initialPrivate
        private set
    private var challenge: Challenge? = null
    private var invitation = nextInvitation(null)
    private var opaqueInvitation = if (privateEnabled) requireNotNull(opaque).invite(invitation.code) else null
    private val log = ArrayDeque<JsonObject>()

    private fun secret() = ByteArray(32).apply(random::nextBytes)
        .let { Base64.getUrlEncoder().withoutPadding().encodeToString(it) }

    private fun nextInvitation(previous: String?): Invitation {
        var code: String
        do { code = random.nextInt(1_000_000).toString().padStart(6, '0') } while (code == previous)
        return Invitation(code, now() + ttl)
    }

    private fun prune(time: Long) {
        approvals.entries.removeIf { it.value.expiresAt <= time }
        grants.entries.removeIf { it.value.expiresAt <= time }
        attempts.entries.removeIf { it.value.latest + 900_000 <= time }
        if (challenge?.let { it.expiresAt <= time } == true) challenge = null
    }

    @Synchronized fun snapshot(): Snapshot {
        prune(now())
        return Snapshot(invitation, approvalRequired, approvals.values.filter { it.allowed == null }.map { it.pending },
            grants.values.map { it.device })
    }

    @Synchronized fun regenerate(): Invitation {
        val next = nextInvitation(invitation.code)
        opaqueInvitation = if (privateEnabled) requireNotNull(opaque).invite(next.code) else null
        challenge = null
        invitation = next
        return invitation
    }

    @Synchronized fun setApproval(required: Boolean) { approvalRequired = required }

    @Synchronized fun setPrivate(enabled: Boolean): Boolean {
        if (privateEnabled == enabled) return true
        prune(now())
        if ((enabled && opaque == null) || grants.isNotEmpty() || approvals.isNotEmpty()) return false
        val wasPrivate = privateEnabled
        privateEnabled = enabled
        try { regenerate() } catch (issue: Exception) { privateEnabled = wasPrivate; throw issue }
        return true
    }

    @Synchronized fun audit() = log.toList()
    private fun record(event: String, deviceId: String? = null) {
        log.addFirst(buildJsonObject {
            put("event", event)
            put("at", java.time.Instant.ofEpochMilli(now()).toString())
            deviceId?.let { put("deviceId", it) }
        })
        if (log.size > 200) log.removeLast()
    }

    private fun guard(device: Device, ip: String, time: Long): Result? {
        if (device.id == instance || (!allowLoopbackFixture && (ip.startsWith("127.") || ip == "::1" || ip in ownAddresses))) {
            record("self-pair-rejected", device.id)
            return Result(403, "This device is the host. Join from another device.")
        }
        val attempted = attempts[ip]
        if (attempted == null && attempts.size >= 256) return Result(429, "Try pairing again later.")
        if (attempted != null && time < attempted.lockedUntil) {
            return Result(429, "Too many pairing attempts. Try again later.", retryAfter = (attempted.lockedUntil - time + 999) / 1000)
        }
        return null
    }

    private fun charge(ip: String, time: Long) {
        val failures = (attempts[ip]?.failures ?: 0) + 1
        val backoff = if (failures >= failureLimit) {
            minOf(300_000L, 30_000L shl minOf(4, failures - failureLimit))
        } else minOf(8_000L, 300L shl minOf(5, failures - 1))
        attempts[ip] = Attempts(failures, time + backoff, time)
    }

    @Synchronized fun join(code: String, device: Device, ip: String): Result {
        val time = now()
        prune(time)
        guard(device, ip, time)?.let { return it }
        if (privateEnabled) return Result(426, "This host requires Private pairing.")
        if (!code.matches(Regex("[0-9]{6}")) ||
            !MessageDigest.isEqual(code.toByteArray(), invitation.code.toByteArray()) || invitation.expiresAt <= time) {
            charge(ip, time)
            record("join-rejected", device.id)
            return Result(401, "Pairing code is invalid or expired.")
        }
        return accept(device, ip, time)
    }

    @Synchronized fun startPrivate(login: String, device: Device, ip: String): Result {
        val time = now()
        prune(time)
        guard(device, ip, time)?.let { return it }
        if (!privateEnabled) return Result(404, "Private pairing is unavailable.")
        charge(ip, time)
        val invite = opaqueInvitation ?: return Result(503, "Private pairing is unavailable.")
        if (invitation.expiresAt <= time) return Result(401, "Pairing code is invalid or expired.")
        challenge = null
        val response = runCatching { requireNotNull(opaque).start(login) }.getOrElse {
            record("join-rejected", device.id)
            return Result(401, "Private pairing could not be verified.")
        }
        val id = secret()
        challenge = Challenge(id, device, ip, minOf(time + 20_000, invitation.expiresAt))
        record("private-challenge-issued", device.id)
        return Result(200, protected = buildJsonObject {
            put("challengeId", id)
            put("invitationId", invite)
            put("loginResponse", response)
        })
    }

    @Synchronized fun finishPrivate(id: String, login: String, ip: String): Result {
        val time = now()
        prune(time)
        val current = challenge?.takeIf { it.ip == ip && MessageDigest.isEqual(it.id.toByteArray(), id.toByteArray()) }
            ?: return Result(401, "Private pairing could not be verified.")
        challenge = null
        val wire = runCatching { PrivateWire(requireNotNull(opaque).finish(login)) }.getOrElse {
            record("join-rejected", current.device.id)
            return Result(401, "Private pairing could not be verified.")
        }
        val accepted = accept(current.device, ip, time, wire)
        return if (accepted.status >= 400) accepted else protected(accepted, wire, id)
    }

    private fun accept(device: Device, ip: String, time: Long, wire: PrivateWire? = null): Result {
        if (approvals.size + grants.size >= 128) return Result(429, "This host has too many active sessions.")
        attempts.remove(ip)
        regenerate()
        val named = names?.name(device) ?: device
        if (!approvalRequired) return admit(named, time, wire)
        val pending = Pending(secret(), named, time + 300_000)
        approvals[pending.id] = Approval(pending, wire = wire)
        record("join-pending", device.id)
        return Result(202, waiting = pending)
    }

    @Synchronized fun decide(id: String, allow: Boolean): Boolean {
        prune(now())
        val approval = approvals[id]?.takeIf { it.allowed == null } ?: return false
        approvals[id] = approval.copy(allowed = allow)
        record(if (allow) "join-approved" else "join-denied", approval.pending.device.id)
        return true
    }

    @Synchronized fun claim(id: String, proof: String? = null): Result {
        val time = now()
        prune(time)
        val result = approvals[id] ?: return Result(404, "Approval request expired.")
        result.wire?.let { wire ->
            if (!wire.verifiesClaim(id, proof)) return Result(403, "Private approval proof required.")
            if (result.allowed == false) return Result(403, "The host denied this request.")
            if (result.allowed == null) return protected(Result(202, waiting = result.pending), wire, id)
            val sealed = result.protectedGrant ?: wire.protectedReply(id, payload(admit(result.pending.device, time, wire))).also {
                approvals[id] = result.copy(protectedGrant = it, expiresAt = time + 20_000)
            }
            return Result(200, protected = buildJsonObject { put("protected", sealed) })
        }
        if (result.allowed == null) return Result(202, waiting = result.pending)
        approvals.remove(id)
        return if (result.allowed) admit(result.pending.device, time) else Result(403, "The host denied this request.")
    }

    private fun protected(result: Result, wire: PrivateWire, context: String): Result =
        Result(result.status, protected = buildJsonObject { put("protected", wire.protectedReply(context, payload(result))) })

    private fun payload(result: Result) = buildJsonObject {
        put("status", result.status)
        result.waiting?.let { put("pending", it.id); put("expiresAt", it.expiresAt) }
        result.grant?.let {
            put("token", it.token); put("role", "client"); put("expiresAt", it.expiresAt)
            put("scopes", JsonArray(listOf("send", "receive", "notes", "clipboard").map(::JsonPrimitive)))
        }
    }

    private fun admit(device: Device, time: Long, wire: PrivateWire? = null): Result {
        val grant = Grant(secret(), device, time + 43_200_000, wire)
        grants.entries.removeIf { it.value.device.id == device.id }
        grants[grant.token] = grant
        names?.seen(device.id)
        record("join-approved", device.id)
        return Result(200, grant = grant)
    }

    @Synchronized fun session(token: String): Grant? {
        prune(now())
        return grants[token]
    }

    @Synchronized fun revoke(id: String) {
        approvals.entries.removeIf { it.value.pending.device.id == id }
        if (grants.entries.removeIf { it.value.device.id == id }) record("device-revoked", id)
    }
}
