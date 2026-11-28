package app.companion

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.concurrent.thread
import kotlin.math.abs

/**
 * "Listen along": captures the screen (a picture every few seconds) and the sound other apps play
 * (Android AudioPlaybackCapture). Android only lets this work with the user's consent, and only for apps
 * that allow their audio to be captured. When audio is blocked we still keep the screen pictures.
 */
class ListenService : Service() {
    companion object {
        @Volatile var running = false
        @Volatile var latest: ByteArray? = null
        const val ACTION_STOP = "app.companion.STOP_LISTEN"
        const val ACTION_CANCEL = "app.companion.CANCEL_LISTEN"
        private const val NOTIF_ID = 42
        private const val CHANNEL = "listen"
        private const val MAX_SECONDS = 600
    }

    private val main = Handler(Looper.getMainLooper())
    private var bg: HandlerThread? = null
    private var bgHandler: Handler? = null
    private var projection: MediaProjection? = null
    private var display: VirtualDisplay? = null
    private var reader: ImageReader? = null
    private var audio: AudioRecord? = null
    @Volatile private var audioOn = false
    private var audioThread: Thread? = null
    private var wav: RandomAccessFile? = null
    private var wavFile: File? = null
    private var sampleRate = 16000
    @Volatile private var dataBytes = 0L
    @Volatile private var peak = 0
    private val frames = mutableListOf<File>()
    private var dir: File? = null
    private var lastShot = 0L
    private var lastSave = 0L
    private var startedAt = 0L
    private var finished = false

    private val ticker = object : Runnable {
        override fun run() {
            if (!running) return
            val s = ((SystemClock.elapsedRealtime() - startedAt) / 1000).toInt()
            NativeBus.emit("listen", JSONObject().put("state", "tick").put("secs", s))
            if (s >= MAX_SECONDS) { finish(true); return }
            main.postDelayed(this, 1000)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> { if (running) finish(true) else stopSelf(); return START_NOT_STICKY }
            ACTION_CANCEL -> { if (running) finish(false) else stopSelf(); return START_NOT_STICKY }
        }
        if (running) return START_NOT_STICKY
        val code = intent?.getIntExtra("code", 0) ?: 0
        @Suppress("DEPRECATION")
        val data: Intent? = intent?.getParcelableExtra("data")
        if (data == null) { stopSelf(); return START_NOT_STICKY }

        val hasMic = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        var type = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
        if (hasMic && Build.VERSION.SDK_INT >= 30) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        try {
            startForeground(NOTIF_ID, notification(), type)
        } catch (e: Exception) {
            NativeBus.emit("listen", JSONObject().put("state", "error").put("message", "Android did not allow listening right now."))
            stopSelf(); return START_NOT_STICKY
        }
        try {
            begin(code, data, hasMic)
        } catch (e: Exception) {
            cleanup()
            NativeBus.emit("listen", JSONObject().put("state", "error").put("message", "Could not start listening."))
            stopForeground(STOP_FOREGROUND_REMOVE); stopSelf()
        }
        return START_NOT_STICKY
    }

    private fun begin(code: Int, data: Intent, hasMic: Boolean) {
        dir = File(cacheDir, "listen").apply { deleteRecursively(); mkdirs() }
        bg = HandlerThread("listen-bg").also { it.start() }
        bgHandler = Handler(bg!!.looper)

        val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val proj = mpm.getMediaProjection(code, data)
        projection = proj
        proj.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() { main.post { if (running) finish(true) } }
        }, bgHandler)

        // screen pictures
        val dm = resources.displayMetrics
        val w = 540
        val h = (w.toFloat() * dm.heightPixels / dm.widthPixels).toInt().coerceAtLeast(200)
        val r = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2)
        reader = r
        display = proj.createVirtualDisplay("companion-listen", w, h, dm.densityDpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, r.surface, null, bgHandler)
        r.setOnImageAvailableListener({ rd ->
            val img = try { rd.acquireLatestImage() } catch (e: Exception) { null }
            if (img != null) {
                try {
                    val now = SystemClock.elapsedRealtime()
                    if (now - lastShot >= 2500) {
                        lastShot = now
                        val p = img.planes[0]
                        val pixelStride = p.pixelStride
                        val rowPadding = p.rowStride - pixelStride * w
                        val bmp = Bitmap.createBitmap(w + rowPadding / pixelStride, h, Bitmap.Config.ARGB_8888)
                        bmp.copyPixelsFromBuffer(p.buffer)
                        val crop = if (bmp.width != w) Bitmap.createBitmap(bmp, 0, 0, w, h) else bmp
                        val out = ByteArrayOutputStream()
                        crop.compress(Bitmap.CompressFormat.JPEG, 72, out)
                        val bytes = out.toByteArray()
                        latest = bytes
                        if (now - lastSave >= 4000 && frames.size < 160) {
                            lastSave = now
                            val f = File(dir, "f_" + String.format("%03d", frames.size) + ".jpg")
                            f.writeBytes(bytes); frames.add(f)
                        }
                    }
                } catch (_: Exception) {
                } finally { img.close() }
            }
        }, bgHandler)

        // sound other apps play
        if (hasMic) startAudio(proj)

        running = true
        startedAt = SystemClock.elapsedRealtime()
        NativeBus.emit("listen", JSONObject().put("state", "started"))
        main.postDelayed(ticker, 1000)
    }

    private fun startAudio(proj: MediaProjection) {
        try {
            val cfg = AudioPlaybackCaptureConfiguration.Builder(proj)
                .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                .addMatchingUsage(AudioAttributes.USAGE_GAME)
                .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                .build()
            var rec: AudioRecord? = null
            for (rate in intArrayOf(16000, 44100)) {
                val fmt = AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(rate)
                    .setChannelMask(AudioFormat.CHANNEL_IN_MONO).build()
                val min = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
                try {
                    @Suppress("MissingPermission")
                    val r = AudioRecord.Builder().setAudioFormat(fmt).setBufferSizeInBytes(maxOf(min, rate * 2))
                        .setAudioPlaybackCaptureConfig(cfg).build()
                    if (r.state == AudioRecord.STATE_INITIALIZED) { rec = r; sampleRate = rate; break } else r.release()
                } catch (_: Exception) {}
            }
            val r = rec ?: return
            val f = File(dir, "audio.wav")
            val raf = RandomAccessFile(f, "rw")
            raf.setLength(0); raf.write(ByteArray(44))
            wav = raf; wavFile = f; audio = r
            r.startRecording()
            audioOn = true
            audioThread = thread(name = "listen-audio") {
                val buf = ShortArray(4096)
                val bb = ByteBuffer.allocate(buf.size * 2).order(ByteOrder.LITTLE_ENDIAN)
                while (audioOn) {
                    val n = r.read(buf, 0, buf.size)
                    if (n <= 0) continue
                    bb.clear()
                    for (i in 0 until n) { val v = buf[i].toInt(); if (abs(v) > peak) peak = abs(v); bb.putShort(buf[i]) }
                    try { raf.write(bb.array(), 0, n * 2); dataBytes += n * 2 } catch (_: Exception) { break }
                }
            }
        } catch (_: Exception) {
            audioOn = false
        }
    }

    private fun finish(upload: Boolean) {
        if (finished) return
        finished = true
        running = false
        main.removeCallbacks(ticker)
        val secs = ((SystemClock.elapsedRealtime() - startedAt) / 1000).toInt()
        audioOn = false
        try { audioThread?.join(800) } catch (_: Exception) {}
        try { audio?.stop() } catch (_: Exception) {}
        try { audio?.release() } catch (_: Exception) {}
        try { display?.release() } catch (_: Exception) {}
        try { reader?.close() } catch (_: Exception) {}
        try { projection?.stop() } catch (_: Exception) {}
        bg?.quitSafely()
        latest = null
        val heard = peak > 400 && dataBytes > 16000
        val audioFile = wavFile
        val raf = wav
        if (raf != null && audioFile != null) {
            try {
                val total = dataBytes.toInt()
                val h = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
                h.put("RIFF".toByteArray()).putInt(36 + total).put("WAVE".toByteArray()).put("fmt ".toByteArray())
                    .putInt(16).putShort(1).putShort(1).putInt(sampleRate).putInt(sampleRate * 2).putShort(2).putShort(16)
                    .put("data".toByteArray()).putInt(total)
                raf.seek(0); raf.write(h.array()); raf.close()
            } catch (_: Exception) {}
        }
        // pick up to 12 evenly spaced pictures
        val chosen = if (frames.size <= 12) frames.toList() else (0 until 12).map { frames[it * (frames.size - 1) / 11] }
        if (!upload) {
            NativeBus.emit("listen", JSONObject().put("state", "cancelled"))
            cleanup(); stopForeground(STOP_FOREGROUND_REMOVE); stopSelf(); return
        }
        NativeBus.emit("listen", JSONObject().put("state", "stopped").put("secs", secs).put("heard", heard).put("frames", chosen.size))
        val ctx = applicationContext
        thread(name = "listen-upload") {
            try {
                val server = Config.server(ctx).trimEnd('/')
                if (server.isEmpty()) throw Exception("Connect to your server first.")
                if (chosen.isEmpty() && !heard) throw Exception("Nothing was captured.")
                val files = mutableListOf<Upload.FilePart>()
                if (audioFile != null && dataBytes > 32000) files.add(Upload.FilePart("audio", "audio.wav", "audio/wav") { audioFile.inputStream() })
                chosen.forEach { f -> files.add(Upload.FilePart("frames", f.name, "image/jpeg") { f.inputStream() }) }
                val body = Upload.post("$server/api/listen", Config.token(ctx), mapOf("title" to "Listening session"), files)
                val id = JSONObject(body).getString("jobId")
                if (!NativeBus.hasViews()) Config.setPendingJob(ctx, id)
                NativeBus.emit("uploadJob", JSONObject().put("jobId", id).put("kind", "listen"))
            } catch (e: Exception) {
                NativeBus.emit("uploadError", JSONObject().put("message", e.message ?: "Upload failed"))
            } finally {
                main.post { cleanup(); stopForeground(STOP_FOREGROUND_REMOVE); stopSelf() }
            }
        }
    }

    private fun cleanup() {
        running = false
        try { dir?.deleteRecursively() } catch (_: Exception) {}
    }

    override fun onDestroy() {
        running = false
        latest = null
        super.onDestroy()
    }

    private fun notification(): Notification {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Listening", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 1, Intent(this, ListenService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle("Companion is listening")
            .setContentText("Tap Stop when your video is done")
            .setContentIntent(open)
            .addAction(Notification.Action.Builder(null, "Stop and save", stop).build())
            .setOngoing(true)
            .build()
    }
}
