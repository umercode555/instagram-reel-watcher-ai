package app.companion

import android.Manifest
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Base64
import android.webkit.JavascriptInterface
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import kotlin.concurrent.thread

/** Content shared into the app (via Android's Share menu) waiting for the UI to pick it up. */
object Pending {
    @Volatile var share: String? = null
    @Volatile var uri: Uri? = null
    @Volatile var mime: String = ""
    @Volatile var name: String = ""
}

/** The `Android` object the web UI talks to. */
class Bridge(
    private val ctx: Context,
    private val onClose: (() -> Unit)? = null,
    private val onTheme: ((Boolean) -> Unit)? = null,
) {
    private fun launchMain(ask: String) {
        ctx.startActivity(
            Intent(ctx, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra("ask", ask)
        )
    }

    // ---- microphone / voice ----
    @JavascriptInterface fun hasMic(): Boolean =
        ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    @JavascriptInterface fun requestMic() {
        val a = ctx as? Activity
        if (a != null) a.runOnUiThread { MainActivity.askPermissions(a) } else launchMain("mic")
    }
    @JavascriptInterface fun startRecording(): Boolean = hasMic() && Recorder.start(ctx)
    @JavascriptInterface fun stopRecording(): String = Recorder.stopBase64()
    @JavascriptInterface fun cancelRecording() { Recorder.cancel() }
    @JavascriptInterface fun speak(text: String, lang: String) { Speaker.speak(ctx, text, lang) }
    @JavascriptInterface fun stopSpeaking() { Speaker.stop() }

    // ---- app / system ----
    @JavascriptInterface fun setTheme(dark: Boolean) { onTheme?.invoke(dark) }
    @JavascriptInterface fun setConfig(server: String, token: String) { Config.save(ctx, server, token) }
    @JavascriptInterface fun setFlags(autoSave: Boolean, autoSpeak: Boolean) { Config.setFlags(ctx, autoSave, autoSpeak) }
    @JavascriptInterface fun micLevel(): Int = Recorder.level()
    @JavascriptInterface fun appVersion(): String = try {
        ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName ?: "1.0"
    } catch (e: Exception) { "1.0" }

    @JavascriptInterface fun openUrl(url: String) {
        try { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: Exception) {}
    }
    @JavascriptInterface fun copyText(text: String) {
        val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        cm.setPrimaryClip(ClipData.newPlainText("Companion", text))
    }
    @JavascriptInterface fun readClipboard(): String = try {
        val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        cm.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(ctx)?.toString() ?: ""
    } catch (e: Exception) { "" }
    @JavascriptInterface fun shareText(text: String) {
        val i = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
        ctx.startActivity(Intent.createChooser(i, "Share").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
    @JavascriptInterface fun goBack() {
        val a = ctx as? Activity ?: return
        a.runOnUiThread { a.moveTaskToBack(true) }
    }
    @JavascriptInterface fun openApp() {
        ctx.startActivity(Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        onClose?.invoke()
    }
    @JavascriptInterface fun closePanel() { onClose?.invoke() }

    // ---- floating bubble ----
    @JavascriptInterface fun hasOverlayPermission(): Boolean = Settings.canDrawOverlays(ctx)
    @JavascriptInterface fun requestOverlayPermission() {
        ctx.startActivity(
            Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + ctx.packageName))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        )
    }
    @JavascriptInterface fun bubbleRunning(): Boolean = OverlayService.running
    @JavascriptInterface fun startBubble() {
        if (!Settings.canDrawOverlays(ctx)) return
        ContextCompat.startForegroundService(ctx, Intent(ctx, OverlayService::class.java))
    }
    @JavascriptInterface fun stopBubble() { ctx.stopService(Intent(ctx, OverlayService::class.java)) }

    // ---- share target ----
    @JavascriptInterface fun takeShared(): String { val s = Pending.share; Pending.share = null; return s ?: "" }

    @JavascriptInterface fun uploadShared(server: String, token: String) {
        val uri = Pending.uri
        if (uri == null) {
            NativeBus.emit("uploadError", JSONObject().put("message", "The shared file is no longer available. Share it again."))
            return
        }
        val name = Pending.name.ifBlank { "shared" }
        val mime = Pending.mime.ifBlank { "application/octet-stream" }
        thread {
            try {
                val part = Upload.FilePart("file", name, mime) { ctx.contentResolver.openInputStream(uri)!! }
                val body = Upload.post(server.trimEnd('/') + "/api/reels/upload", token, emptyMap(), listOf(part))
                NativeBus.emit("uploadJob", JSONObject().put("jobId", JSONObject(body).getString("jobId")).put("kind", "share"))
            } catch (e: Exception) {
                NativeBus.emit("uploadError", JSONObject().put("message", e.message ?: "Upload failed"))
            }
        }
    }

    @JavascriptInterface fun sharedImageBase64(): String {
        val uri = Pending.uri ?: return ""
        return try {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            ctx.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
            var sample = 1
            while (maxOf(bounds.outWidth, bounds.outHeight) / sample > 2400) sample *= 2
            val opts = BitmapFactory.Options().apply { inSampleSize = sample }
            val bmp = ctx.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, opts) } ?: return ""
            val k = minOf(1f, 1280f / maxOf(bmp.width, bmp.height))
            val scaled = if (k < 1f) Bitmap.createScaledBitmap(bmp, (bmp.width * k).toInt(), (bmp.height * k).toInt(), true) else bmp
            val out = ByteArrayOutputStream()
            scaled.compress(Bitmap.CompressFormat.JPEG, 85, out)
            Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
        } catch (e: Exception) { "" }
    }

    // ---- listen along ----
    @JavascriptInterface fun listenActive(): Boolean = ListenService.running
    @JavascriptInterface fun startListen() {
        ctx.startActivity(Intent(ctx, ProjectionActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
    @JavascriptInterface fun stopListen() {
        ctx.startService(Intent(ctx, ListenService::class.java).setAction(ListenService.ACTION_STOP))
    }
    @JavascriptInterface fun cancelListen() {
        ctx.startService(Intent(ctx, ListenService::class.java).setAction(ListenService.ACTION_CANCEL))
    }
    @JavascriptInterface fun latestFrameBase64(): String =
        ListenService.latest?.let { Base64.encodeToString(it, Base64.NO_WRAP) } ?: ""
    @JavascriptInterface fun takePendingJob(): String = Config.takePendingJob(ctx)
}
