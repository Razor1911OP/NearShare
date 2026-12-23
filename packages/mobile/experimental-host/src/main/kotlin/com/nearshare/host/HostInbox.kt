package com.nearshare.host

import java.nio.file.Path

/** Platform inbox that publishes completed files from the resumable app-private store. */
interface HostInbox {
    @Throws(Exception::class)
    fun prepare(uploadId: String, files: Map<String, Long>, remainingBytes: Long)
    @Throws(Exception::class)
    fun publish(uploadId: String, relativePath: String, source: Path, sha256: String)
    fun finish(uploadId: String)
}
