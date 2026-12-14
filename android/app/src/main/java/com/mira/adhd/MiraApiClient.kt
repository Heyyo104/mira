package com.mira.adhd

import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.util.TimeZone

class MiraApiClient(private val prefs: MiraPrefs) {

    fun tzOffsetMinutes(): Int {
        // Matches JS Date.getTimezoneOffset() sign convention (Istanbul UTC+3 => -180)
        val rawMs = TimeZone.getDefault().getOffset(System.currentTimeMillis())
        return -(rawMs / 60_000)
    }

    private fun effectiveBaseUrl(): String {
        val syncUrl = prefs.syncServerUrl
        if (prefs.useOfflineStandalone && syncUrl.isNotBlank()) return syncUrl
        return prefs.serverUrl
    }

    fun hasPairedRemoteServer(): Boolean {
        val base = effectiveBaseUrl()
        return isAllowedServerUrl(base) && prefs.apiToken.isNotBlank()
    }

    fun getJson(path: String): JSONObject? = request("GET", path, null)

    fun postJson(path: String, body: JSONObject): JSONObject? = request("POST", path, body)

    fun fetchBootstrap(): JSONObject? =
        getJson("/api/android/bootstrap?tz_offset_minutes=${tzOffsetMinutes()}")

    fun fetchWidget(): JSONObject? = getJson("/api/widget")

    fun logMedicationTaken(medId: String, scheduledTime: String): Boolean {
        val body = JSONObject()
            .put("scheduled_time", scheduledTime)
            .put("action", "taken")
        return postJson("/api/medications/$medId/log", body) != null
    }

    private fun request(method: String, path: String, body: JSONObject?): JSONObject? {
        val base = effectiveBaseUrl()
        if (!isAllowedServerUrl(base)) return null
        val targetHost = extractHost(base) ?: return null
        val fullUrl = "$base$path"
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(fullUrl).openConnection() as HttpURLConnection).apply {
                requestMethod = method
                connectTimeout = 5000
                readTimeout = 8000
                setRequestProperty("Accept", "application/json")
                val token = prefs.apiToken
                val boundHost = prefs.apiTokenHost.ifEmpty { extractHost(prefs.syncServerUrl) ?: "" }
                // Only send Bearer token when host strictly matches the paired/bound host (prevents token leak)
                if (token.isNotBlank() && boundHost.isNotEmpty() && boundHost == targetHost) {
                    setRequestProperty("Authorization", "Bearer $token")
                }
                if (body != null) {
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    OutputStreamWriter(outputStream, Charsets.UTF_8).use { writer ->
                        writer.write(body.toString())
                    }
                }
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            if (stream == null) return null
            val text = BufferedReader(InputStreamReader(stream, Charsets.UTF_8)).use { it.readText() }
            if (code in 200..299) JSONObject(text) else null
        } catch (_: Exception) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    companion object {
        private val LOOPBACK_HOSTS = setOf("localhost", "127.0.0.1", "10.0.2.2")

        fun extractHost(rawUrl: String): String? {
            return try {
                val uri = URI(rawUrl.trim())
                val host = uri.host?.lowercase()?.trim() ?: return null
                if (host.isEmpty()) null else host
            } catch (_: Exception) {
                null
            }
        }

        /** Matches network_security_config.xml: HTTPS everywhere, cleartext HTTP strictly for loopback/emulator. */
        fun isAllowedServerUrl(rawUrl: String): Boolean {
            if (rawUrl.isBlank()) return false
            return try {
                val uri = URI(rawUrl.trim())
                val scheme = uri.scheme?.lowercase() ?: return false
                val host = uri.host?.lowercase() ?: return false
                if (host.isEmpty()) return false
                when (scheme) {
                    "https" -> true
                    "http" -> host in LOOPBACK_HOSTS
                    else -> false
                }
            } catch (_: Exception) {
                false
            }
        }
    }
}
