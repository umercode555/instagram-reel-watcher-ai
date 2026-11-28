package app.companion

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/**
 * Saves a copied link in the background: asks the server to download + transcribe + analyse it,
 * follows progress, then shows a notification (and optionally reads the summary aloud).
 */
object AutoSave {
    private val busy = AtomicBoolean(false)
    private const val CH = "results"
    private const val NID = 77

    private val videoHost = Regex("(^|\\.)(instagram\\.com|tiktok\\.com|youtube\\.com|youtu\\.be|facebook\\.com|fb\\.watch|x\\.com|twitter\\.com|vimeo\\.com)$", RegexOption.IGNORE_CASE)

    /** Returns the first link in [text] that looks like a video post, or null. */
    fun videoLink(text: String): String? {
        val m = Regex("https?://[^\\s<>\"']+").find(text) ?: return null
        val url = m.value.trimEnd(')', '.', ',', ';')
        val host = try { java.net.URI(url).host ?: return null } catch (e: Exception) { return null }
        if (!videoHost.containsMatchIn(host)) return null
        if (host.contains("instagram.com") && !Regex("/(reel|reels|p|tv)/").containsMatchIn(url)) return null
        return url
    }

    fun run(ctx: Context, url: String) {
        val app = ctx.applicationContext
        val server = Config.server(app).trimEnd('/')
        if (server.isEmpty()) return
        if (!busy.compareAndSet(false, true)) return
        thread(name = "autosave") {
            val token = Config.token(app)
            try {
                NativeBus.emit("auto", JSONObject().put("state", "start").put("url", url))
                notify(app, "Saving your link…", "I am downloading and listening to it.", true)
                val start = JSONObject(Http.json("POST", "$server/api/save", token, JSONObject().put("url", url).toString()))
                val id = start.getString("jobId")
                var item: JSONObject? = null
                val t0 = System.currentTimeMillis()
                while (item == null) {
                    Thread.sleep(1500)
                    if (System.currentTimeMillis() - t0 > 600000) throw Exception("This is taking too long.")
                    val j = try { JSONObject(Http.json("GET", "$server/api/jobs/$id", token)) } catch (e: java.io.IOException) { continue }
                    when (j.optString("status")) {
                        "done" -> item = j.getJSONObject("item")
                        "error" -> throw Exception(j.getJSONObject("error").optString("message", "Something went wrong."))
                        else -> NativeBus.emit("auto", JSONObject().put("state", "progress").put("stage", j.optString("stage")).put("percent", j.optInt("percent")).put("partial", j.optString("partial")))
                    }
                }
                val title = item.optString("title", "Saved")
                val summary = item.optString("summary", "")
                NativeBus.emit("auto", JSONObject().put("state", "done").put("url", url).put("item", item))
                notify(app, "Saved: $title", summary.ifBlank { "Tap to open." }, false)
                if (Config.autoSpeak(app)) Speaker.speak(app, "Saved. $title. $summary", item.optString("language", ""))
            } catch (e: Exception) {
                NativeBus.emit("auto", JSONObject().put("state", "error").put("url", url).put("message", e.message ?: "Failed"))
                notify(app, "Could not save that link", e.message ?: "Open the app to try again.", false)
            } finally {
                busy.set(false)
            }
        }
    }

    private fun notify(ctx: Context, title: String, text: String, ongoing: Boolean) {
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(NotificationChannel(CH, "Saved links", NotificationManager.IMPORTANCE_DEFAULT))
        val open = PendingIntent.getActivity(ctx, 3, Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)
        val n = Notification.Builder(ctx, CH)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text))
            .setContentIntent(open)
            .setOngoing(ongoing)
            .setAutoCancel(!ongoing)
            .setOnlyAlertOnce(true)
            .build()
        nm.notify(NID, n)
    }
}
