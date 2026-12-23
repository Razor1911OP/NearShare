package com.nearshare.host

import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.util.Locale
import java.util.UUID
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

internal class DeviceNames(private val file: Path, private val reserved: Set<String>) {
    private val packs = javaClass.getResourceAsStream("/device-name-packs.json")!!.bufferedReader().use {
        Json.parseToJsonElement(it.readText()) as JsonObject
    }
    private val document = if (Files.exists(file)) Json.parseToJsonElement(Files.newBufferedReader(file).use { it.readText() }) as JsonObject else JsonObject(emptyMap())
    private val rows = document.array("devices").map { it as JsonObject }.associateBy { it.text("id")!! }.toMutableMap()
    private var style = document.text("style") ?: "heroic"
    private var autoRemove = !document.containsKey("autoRemove") || document.flag("autoRemove")
    private fun key(name: String) = java.text.Normalizer.normalize(name, java.text.Normalizer.Form.NFKC).lowercase(Locale.ROOT)

    @Synchronized fun preferences() = buildJsonObject { put("style", style); put("autoRemove", autoRemove) }
    @Synchronized fun get(id: String) = rows[id]?.text("name")
    @Synchronized fun roster() = rows.values.filter { (it.number("seen") ?: 0) > 0 }

    private fun save() {
        val temporary = file.resolveSibling(file.fileName.toString() + "." + UUID.randomUUID() + ".tmp")
        val value = preferences().updated { put("devices", JsonArray(rows.values.toList())) }
        Files.write(temporary, value.toString().toByteArray(), java.nio.file.StandardOpenOption.CREATE_NEW)
        Files.move(temporary, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
    }

    private fun unique(id: String, base: String): String {
        val used = (rows.values.filter { it.text("id") != id }.mapNotNull { it.text("name") } + reserved).map(::key).toSet()
        var name = base
        var suffix = 2
        while (key(name) in used) name = base.take(62) + " " + suffix++
        return name
    }

    private fun assigned(id: String, own: String): String {
        val pack = packs.array(style)
        val number = java.nio.ByteBuffer.wrap(MessageDigest.getInstance("SHA-256").digest(id.toByteArray())).int.toUInt()
        return unique(id, if (pack.isEmpty()) own else (pack[(number % pack.size.toUInt()).toInt()] as JsonPrimitive).content)
    }

    @Synchronized fun name(device: Pairing.Device): Pairing.Device {
        val id = device.id
        val own = device.name
        val name = get(id) ?: assigned(id, own).also { name ->
            rows[id] = buildJsonObject {
                put("id", id); put("own", own); put("name", name); put("created", System.currentTimeMillis())
            }
            save()
        }
        return device.copy(name = name)
    }

    @Synchronized fun seen(id: String) {
        rows[id]?.let { rows[id] = it.updated { put("seen", System.currentTimeMillis()) }; save() }
    }

    @Synchronized fun configure(next: String?, remove: Boolean?): Boolean {
        if (next == null && remove == null || next != null && next != "device" && next !in packs) return false
        remove?.let { autoRemove = it }
        if (next != null && next != style) {
            style = next
            rows.values.toList().filterNot { it.flag("custom") }.forEach { row ->
                val id = row.text("id")!!
                val name = assigned(id, row.text("own") ?: "Nearby device")
                rows[id] = row.updated { put("name", name) }
            }
        }
        save()
        return true
    }

    @Synchronized fun rename(id: String, value: String): Boolean {
        val base = value.filterNot(Char::isISOControl).trim().take(70)
        val row = rows[id]?.takeIf { base.isNotEmpty() } ?: return false
        val name = unique(id, base)
        rows[id] = row.updated { put("name", name); put("custom", true) }
        save()
        return true
    }

    @Synchronized fun remove(id: String) { if (rows.remove(id) != null) save() }

    @Synchronized fun prune(online: (String) -> Boolean) {
        if (!autoRemove) return
        val cutoff = System.currentTimeMillis() - 30 * 86_400_000L
        if (rows.entries.removeIf { (id, row) -> !online(id) && (row.number("seen") ?: row.number("created") ?: 0) < cutoff }) save()
    }
}
