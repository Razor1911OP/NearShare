package com.nearshare.host

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class PairingTest {
    private val device = Pairing.Device("phone", "Phone")

    @Test
    fun requiresApprovalConsumesInvitationAndRevokesGrant() {
        val host = Pairing(allowLoopbackFixture = true)
        val code = host.snapshot().invitation.code
        assertEquals(403, host.join(code, device.copy(id = host.instance), "127.0.0.1").status)
        val pending = assertNotNull(host.join(code, device, "127.0.0.1").waiting)
        assertEquals(401, host.join(code, device, "127.0.0.1").status)
        assertEquals(202, host.claim(pending.id).status)
        assertTrue(host.decide(pending.id, true))
        val grant = assertNotNull(host.claim(pending.id).grant)
        assertEquals(grant, host.session(grant.token))
        assertEquals(404, host.claim(pending.id).status)
        host.revoke(device.id)
        assertNull(host.session(grant.token))
    }

    @Test
    fun expiresCodesAndRateLimitsIncorrectAttempts() {
        var time = 1_000L
        val host = Pairing(now = { time }, ttl = 100, failureLimit = 2, allowLoopbackFixture = true)
        val code = host.snapshot().invitation.code
        time += 101
        assertEquals(401, host.join(code, device, "127.0.0.1").status)
        assertEquals(429, host.join("123", device, "127.0.0.1").status)
        time += 301
        assertEquals(401, host.join("123", device, "127.0.0.1").status)
        assertEquals(30L, host.join(host.regenerate().code, device, "127.0.0.1").retryAfter)
        time += 30_001
        assertEquals(202, host.join(host.regenerate().code, device, "127.0.0.1").status)
    }
}
