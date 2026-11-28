package app.companion

import org.json.JSONObject
import java.io.DataOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL

object Upload {
    class FilePart(val field: String, val filename: String, val mime: String, val open: () -> InputStream)

    /** Streams a multipart/form-data POST. Returns the response body or throws with a readable message. */
    fun post(url: String, token: String, fields: Map<String, String>, files: List<FilePart>): String {
        val boundary = "----companion" + System.currentTimeMillis()
        val c = URL(url).openConnection() as HttpURLConnection
        c.requestMethod = "POST"
        c.doOutput = true
        c.connectTimeout = 20000
        c.readTimeout = 300000
        c.setChunkedStreamingMode(64 * 1024)
        c.setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
        if (token.isNotBlank()) c.setRequestProperty("Authorization", "Bearer $token")
        try {
            DataOutputStream(c.outputStream).use { out ->
                for ((k, v) in fields) {
                    out.writeBytes("--$boundary\r\nContent-Disposition: form-data; name=\"$k\"\r\n\r\n")
                    out.write(v.toByteArray(Charsets.UTF_8))
                    out.writeBytes("\r\n")
                }
                for (f in files) {
                    val fn = f.filename.replace("\"", "_")
                    out.writeBytes("--$boundary\r\nContent-Disposition: form-data; name=\"${f.field}\"; filename=\"$fn\"\r\nContent-Type: ${f.mime}\r\n\r\n")
                    f.open().use { it.copyTo(out) }
                    out.writeBytes("\r\n")
                }
                out.writeBytes("--$boundary--\r\n")
            }
            val code = c.responseCode
            val body = (if (code < 400) c.inputStream else c.errorStream)?.bufferedReader()?.readText() ?: ""
            if (code >= 400) {
                val msg = try { JSONObject(body).getJSONObject("error").getString("message") } catch (e: Exception) { "Server error $code" }
                throw Exception(msg)
            }
            return body
        } finally {
            c.disconnect()
        }
    }
}

object Http {
    /** Small JSON request helper. Returns the response body or throws a readable error. */
    fun json(method: String, url: String, token: String, body: String? = null): String {
        val c = URL(url).openConnection() as HttpURLConnection
        c.requestMethod = method
        c.connectTimeout = 15000
        c.readTimeout = 60000
        if (token.isNotBlank()) c.setRequestProperty("Authorization", "Bearer $token")
        if (body != null) {
            c.doOutput = true
            c.setRequestProperty("Content-Type", "application/json")
            c.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
        }
        try {
            val code = c.responseCode
            val text = (if (code < 400) c.inputStream else c.errorStream)?.bufferedReader()?.readText() ?: ""
            if (code >= 400) {
                val msg = try { JSONObject(text).getJSONObject("error").getString("message") } catch (e: Exception) { "Server error $code" }
                throw Exception(msg)
            }
            return text
        } finally { c.disconnect() }
    }
}
