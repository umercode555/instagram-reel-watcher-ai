package app.companion

import android.annotation.SuppressLint
import android.graphics.Color
import android.view.View
import android.webkit.WebSettings
import android.webkit.WebView

object WebSetup {
    const val URL_MAIN = "file:///android_asset/index.html"
    const val URL_COMPACT = "file:///android_asset/index.html?mode=compact"

    @SuppressLint("SetJavaScriptEnabled")
    fun apply(w: WebView, bridge: Bridge) {
        with(w.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = true
            allowContentAccess = false
            mediaPlaybackRequiresUserGesture = false
            setSupportZoom(false)
            builtInZoomControls = false
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
        }
        w.addJavascriptInterface(bridge, "Android")
        w.setBackgroundColor(Color.TRANSPARENT)
        w.overScrollMode = View.OVER_SCROLL_NEVER
        w.isVerticalScrollBarEnabled = false
        NativeBus.register(w)
    }
}
