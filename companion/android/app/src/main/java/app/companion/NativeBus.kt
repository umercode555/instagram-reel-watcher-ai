package app.companion

import android.os.Handler
import android.os.Looper
import android.webkit.WebView
import org.json.JSONObject
import java.lang.ref.WeakReference
import java.util.concurrent.CopyOnWriteArrayList

/** Sends events from native code to every live WebView (main screen and floating panel). */
object NativeBus {
    private val views = CopyOnWriteArrayList<WeakReference<WebView>>()
    private val main = Handler(Looper.getMainLooper())

    fun register(v: WebView) { views.add(WeakReference(v)) }
    fun unregister(v: WebView) { views.removeAll { it.get() == null || it.get() === v } }
    fun hasViews(): Boolean = views.any { it.get() != null }

    fun emit(type: String, data: JSONObject = JSONObject()) {
        data.put("type", type)
        val js = "window.__native&&window.__native(" + JSONObject.quote(data.toString()) + ")"
        main.post { views.forEach { it.get()?.evaluateJavascript(js, null) } }
    }
}
