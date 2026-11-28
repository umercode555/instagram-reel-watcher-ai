package app.companion

import android.content.Context
import android.media.MediaRecorder
import android.os.Build
import android.util.Base64
import java.io.File

/** Records the microphone as small AAC (m4a) for Groq Whisper. */
object Recorder {
    private var rec: MediaRecorder? = null
    private var file: File? = null

    @Synchronized
    fun start(ctx: Context): Boolean {
        cancel()
        val f = File(ctx.cacheDir, "voice_" + System.currentTimeMillis() + ".m4a")
        @Suppress("DEPRECATION")
        val r = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(ctx) else MediaRecorder()
        return try {
            r.setAudioSource(MediaRecorder.AudioSource.MIC)
            r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            r.setAudioSamplingRate(16000)
            r.setAudioEncodingBitRate(32000)
            r.setAudioChannels(1)
            r.setOutputFile(f.absolutePath)
            r.prepare()
            r.start()
            rec = r; file = f
            true
        } catch (e: Exception) {
            try { r.release() } catch (_: Exception) {}
            f.delete()
            false
        }
    }

    @Synchronized
    fun stopBase64(): String {
        val r = rec ?: return ""
        val f = file
        rec = null; file = null
        try { r.stop() } catch (e: Exception) { try { r.release() } catch (_: Exception) {}; f?.delete(); return "" }
        try { r.release() } catch (_: Exception) {}
        if (f == null) return ""
        val bytes = f.readBytes()
        f.delete()
        return if (bytes.size < 800) "" else Base64.encodeToString(bytes, Base64.NO_WRAP)
    }

    /** Current microphone loudness 0..32767 (used to detect when you stop talking). */
    @Synchronized
    fun level(): Int = try { rec?.maxAmplitude ?: 0 } catch (e: Exception) { 0 }

    @Synchronized
    fun cancel() {
        val r = rec ?: return
        rec = null
        try { r.stop() } catch (_: Exception) {}
        try { r.release() } catch (_: Exception) {}
        file?.delete(); file = null
    }
}
