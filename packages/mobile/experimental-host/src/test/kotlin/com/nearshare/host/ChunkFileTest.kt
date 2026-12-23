package com.nearshare.host

import java.nio.file.Files
import java.security.MessageDigest
import java.util.HexFormat
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ChunkFileTest {
    @Test
    fun resumesOutOfOrderWritesAndVerifiesWithoutReplacingAcknowledgedBytes() {
        val root = Files.createTempDirectory("nearshare-chunks-")
        try {
            val first = ByteArray(65536) { 3 }
            val tail = ByteArray(23) { 9 }
            val size = (first.size + tail.size).toLong()
            val hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(first + tail))
            assertTrue(ChunkFile(root, size, first.size).write(1, tail))
            val resumed = ChunkFile(root, size, first.size)
            assertContentEquals(intArrayOf(1), resumed.ranges())
            assertFalse(resumed.verify(hash))
            assertFailsWith<IllegalArgumentException> { resumed.write(0, tail) }
            assertTrue(resumed.write(0, first))
            assertFalse(resumed.write(0, ByteArray(first.size)))
            assertTrue(ChunkFile(root, size, first.size).verify(hash))
        } finally {
            Files.deleteIfExists(root.resolve("ranges"))
            Files.deleteIfExists(root.resolve("file.partial"))
            Files.deleteIfExists(root)
        }
    }

    @Test
    fun preservesAChunkBeyondTwoGiB() {
        val root = Files.createTempDirectory("nearshare-long-offset-")
        try {
            val size = 2L * 1024 * 1024 * 1024 + 1
            val chunkSize = 8 * 1024 * 1024
            val index = 256
            assertTrue(ChunkFile(root, size, chunkSize).write(index, byteArrayOf(7)))
            assertEquals(size, Files.size(root.resolve("file.partial")))
            assertContentEquals(intArrayOf(index), ChunkFile(root, size, chunkSize).ranges())
        } finally {
            Files.deleteIfExists(root.resolve("ranges"))
            Files.deleteIfExists(root.resolve("file.partial"))
            Files.deleteIfExists(root)
        }
    }
}
