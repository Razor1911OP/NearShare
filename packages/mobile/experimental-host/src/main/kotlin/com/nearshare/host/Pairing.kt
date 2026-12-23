package com.nearshare.host

import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import java.util.UUID

internal class Pairing(
    private val now: () -> Long = System::currentTimeMillis,
    private val ttl: Long = 120_000,
    private val failureLimit: Int = 5,
    private val allowLoopbackFixture: Boolean = false,
) {
    data class Device(val id: String, val name: String)
    data class Invitation(val code: String, val expiresAt: Long)
    data class Grant(val token: String, val device: Device, val expiresAt: Long)
    data class Pending(val id: String, val device: Device, val expiresAt: Long)
    data class Snapshot(val invitation: Invitation, val approval: Boolean, val pending: List<Pending>, val devices: List<Device>)
    data class Result(
        val status: Int, val error: String? = null, val waiting: Pending? = null,
        val grant: Grant? = null, val retryAfter: Long? = null,
    )
    private data class Approval(val pending: Pending, val allowed: Boolean? = null)
    private data class Attempts(val failures: Int, val lockedUntil: Long, val latest: Long)

    private val random = SecureRandom()
    val instance: String = UUID.randomUUID().toString()
    private val approvals = mutableMapOf<String, Approval>()
    private val grants = mutableMapOf<String, Grant>()
    private val attempts = mutableMapOf<String, Attempts>()
    private var approvalRequired = true
    private var invitation = nextInvitation(null)

    private fun secret() = ByteArray(32).apply(random::nextBytes)
        .let { Base64.getUrlEncoder().withoutPadding().encodeToString(it) }

    private fun nextInvitation(previous: String?): Invitation {
        var code: String
        do { code = random.nextInt(1_000_000).toString().padStart(6, '0') } while (code == previous)
        return Invitation(code, now() + ttl)
    }

    private fun prune(time: Long) {
        approvals.entries.removeIf { it.value.pending.expiresAt <= time }
        grants.entries.removeIf { it.value.expiresAt <= time }
        attempts.entries.removeIf { it.value.latest + 900_000 <= time }
    }

    @Synchronized fun snapshot(): Snapshot {
        prune(now())
        return Snapshot(invitation, approvalRequired, approvals.values.filter { it.allowed == null }.map { it.pending },
            grants.values.map { it.device })
    }

    @Synchronized fun regenerate(): Invitation {
        invitation = nextInvitation(invitation.code)
        return invitation
    }

    @Synchronized fun setApproval(required: Boolean) { approvalRequired = required }

    @Synchronized fun join(code: String, device: Device, ip: String): Result {
        val time = now()
        prune(time)
        if (device.id == instance || (!allowLoopbackFixture && (ip.startsWith("127.") || ip == "::1"))) {
            return Result(403, "This device is the host. Join from another device.")
        }
        val attempted = attempts[ip]
        if (attempted == null && attempts.size >= 256) return Result(429, "Try pairing again later.")
        if (attempted != null && time < attempted.lockedUntil) {
            return Result(429, "Too many pairing attempts. Try again later.", retryAfter = (attempted.lockedUntil - time + 999) / 1000)
        }
        if (!code.matches(Regex("[0-9]{6}")) ||
            !MessageDigest.isEqual(code.toByteArray(), invitation.code.toByteArray()) || invitation.expiresAt <= time) {
            val failures = (attempted?.failures ?: 0) + 1
            val backoff = if (failures >= failureLimit) {
                minOf(300_000L, 30_000L shl minOf(4, failures - failureLimit))
            } else minOf(8_000L, 300L shl minOf(5, failures - 1))
            attempts[ip] = Attempts(failures, time + backoff, time)
            return Result(401, "Pairing code is invalid or expired.")
        }
        if (approvals.size + grants.size >= 128) return Result(429, "This host has too many active sessions.")
        attempts.remove(ip)
        regenerate()
        if (!approvalRequired) return admit(device, time)
        val pending = Pending(secret(), device, time + 300_000)
        approvals[pending.id] = Approval(pending)
        return Result(202, waiting = pending)
    }

    @Synchronized fun decide(id: String, allow: Boolean): Boolean {
        prune(now())
        val approval = approvals[id]?.takeIf { it.allowed == null } ?: return false
        approvals[id] = approval.copy(allowed = allow)
        return true
    }

    @Synchronized fun claim(id: String): Result {
        val time = now()
        prune(time)
        val result = approvals[id] ?: return Result(404, "Approval request expired.")
        if (result.allowed == null) return Result(202, waiting = result.pending)
        approvals.remove(id)
        return if (result.allowed) admit(result.pending.device, time) else Result(403, "The host denied this request.")
    }

    private fun admit(device: Device, time: Long): Result {
        val grant = Grant(secret(), device, time + 43_200_000)
        revoke(device.id)
        grants[grant.token] = grant
        return Result(200, grant = grant)
    }

    @Synchronized fun session(token: String): Grant? {
        prune(now())
        return grants[token]
    }

    @Synchronized fun revoke(id: String) { grants.entries.removeIf { it.value.device.id == id } }
}
