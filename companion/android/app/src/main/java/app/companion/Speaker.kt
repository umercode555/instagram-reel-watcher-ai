package app.companion

import android.content.Context
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import org.json.JSONObject
import java.util.Locale

/** Free, on-device text-to-speech (Android's built-in engine). */
object Speaker {
    private var tts: TextToSpeech? = null
    private var ready = false
    private var queued: Pair<String, String>? = null
    @Volatile private var lastId = ""

    private fun ensure(ctx: Context) {
        if (tts != null) return
        tts = TextToSpeech(ctx.applicationContext) { status ->
            ready = status == TextToSpeech.SUCCESS
            tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(id: String?) {}
                override fun onError(id: String?) {}
                override fun onDone(id: String?) { if (id == lastId) NativeBus.emit("ttsDone", JSONObject()) }
            })
            if (ready) queued?.let { speakNow(it.first, it.second) }
            queued = null
        }
    }

    fun speak(ctx: Context, text: String, lang: String) {
        ensure(ctx)
        if (!ready) { queued = text to lang; return }
        speakNow(text, lang)
    }

    private fun speakNow(text: String, lang: String) {
        val t = tts ?: return
        var loc = Locale.getDefault()
        if (lang.isNotBlank()) {
            val l = Locale.forLanguageTag(lang)
            val r = t.isLanguageAvailable(l)
            if (r >= TextToSpeech.LANG_AVAILABLE) loc = l
        }
        t.language = loc
        val chunks = text.chunked(3000)
        lastId = "c" + (chunks.size - 1) + "_" + System.nanoTime()
        val tag = lastId.substringAfter('_')
        chunks.forEachIndexed { i, s ->
            t.speak(s, if (i == 0) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD, null, if (i == chunks.size - 1) lastId else "c${i}_$tag")
        }
    }

    fun stop() { tts?.stop() }
}
