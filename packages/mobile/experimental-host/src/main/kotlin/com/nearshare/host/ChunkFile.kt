package com.nearshare.host

import java.io.IOException
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.security.MessageDigest
import java.util.BitSet

/** One resumable file in a private session directory. Callers own session isolation. */
internal class ChunkFile(private val directory: Path, private val size: Long, private val chunkSize: Int) {
    val partial: Path = directory.resolve("file.partial")
    private val checkpoint = directory.resolve("ranges")
    val chunkCount: Int
    private val committed: BitSet

    init {
        require(size >= 0 && chunkSize in 65536..(8 * 1024 * 1024))
        val count = size / chunkSize + if (size % chunkSize == 0L) 0 else 1
        require(count <= Int.MAX_VALUE)
        chunkCount = maxOf(1, count.toInt())
        Files.createDirectories(directory)
        if (Files.notExists(partial)) {
            if (Files.exists(checkpoint)) throw IOException("Saved ranges have no partial file.")
            Files.createFile(partial)
        }
        committed = if (Files.exists(checkpoint)) readCheckpoint() else BitSet()
    }

    private fun requiredLength(index: Int): Int {
        require(index in 0 until chunkCount)
        return minOf(size - index.toLong() * chunkSize, chunkSize.toLong()).toInt()
    }

    @Synchronized
    fun write(index: Int, bytes: ByteArray): Boolean {
        require(bytes.size == requiredLength(index))
        if (committed[index]) return false
        RandomAccessFile(partial.toFile(), "rw").use { file ->
            file.seek(index.toLong() * chunkSize)
            file.write(bytes)
            file.fd.sync()
        }
        val updated = committed.clone() as BitSet
        updated.set(index)
        saveCheckpoint(updated)
        committed.set(index)
        return true
    }

    @Synchronized
    fun ranges(): IntArray = committed.stream().toArray()

    @Synchronized
    fun rangeCount(): Int = committed.cardinality()

    @Synchronized
    fun read(index: Int): ByteArray? {
        val length = requiredLength(index)
        if (!committed[index]) return null
        return ByteArray(length).also { bytes ->
            RandomAccessFile(partial.toFile(), "r").use { file ->
                file.seek(index.toLong() * chunkSize)
                file.readFully(bytes)
            }
        }
    }

    @Synchronized
    fun resetRanges() {
        saveCheckpoint(BitSet())
        committed.clear()
    }

    @Synchronized
    fun verify(expected: String, active: () -> Boolean = { true }): Boolean {
        if (committed.cardinality() != chunkCount || Files.size(partial) != size) return false
        val hash = MessageDigest.getInstance("SHA-256")
        Files.newInputStream(partial).use { source ->
            val buffer = ByteArray(256 * 1024)
            while (true) {
                if (!active()) throw TransferProblem(401, "The sending session ended.")
                val count = source.read(buffer)
                if (count < 0) break
                hash.update(buffer, 0, count)
            }
        }
        return hash.digest().joinToString("") { "%02x".format(it) } == expected
    }

    private fun readCheckpoint(): BitSet {
        val maximum = 16L + (chunkCount.toLong() + 7) / 8
        if (Files.size(checkpoint) !in 16..maximum) throw IOException("Invalid range checkpoint.")
        val input = ByteBuffer.wrap(Files.readAllBytes(checkpoint))
        if (input.int != 1 || input.long != size || input.int != chunkSize) throw IOException("The file or chunk size changed.")
        val ranges = BitSet.valueOf(input.slice())
        val final = ranges.length() - 1
        if (final >= chunkCount || (final >= 0 && Files.size(partial) < final.toLong() * chunkSize + requiredLength(final))) {
            throw IOException("Saved ranges extend past the partial file.")
        }
        return ranges
    }

    private fun saveCheckpoint(ranges: BitSet) {
        val bytes = ranges.toByteArray()
        val record = ByteBuffer.allocate(16 + bytes.size).putInt(1).putLong(size).putInt(chunkSize).put(bytes).flip()
        val temporary = Files.createTempFile(directory, ".ranges-", ".tmp")
        try {
            FileChannel.open(temporary, StandardOpenOption.WRITE).use { file ->
                while (record.hasRemaining()) file.write(record)
                file.force(true)
            }
            Files.move(temporary, checkpoint, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        } finally {
            Files.deleteIfExists(temporary)
        }
    }
}
