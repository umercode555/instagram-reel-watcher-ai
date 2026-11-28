package app.companion

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.view.ViewGroup
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject

class MainActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var root: FrameLayout
    private var ready = false
    private var fileCb: ValueCallback<Array<Uri>>? = null

    companion object {
        const val REQ_PERM = 11
        const val REQ_FILE = 12
        fun askPermissions(a: Activity) {
            val list = mutableListOf(Manifest.permission.RECORD_AUDIO)
            if (Build.VERSION.SDK_INT >= 33) list.add(Manifest.permission.POST_NOTIFICATIONS)
            a.requestPermissions(list.toTypedArray(), REQ_PERM)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        val splash = installSplashScreen()
        super.onCreate(savedInstanceState)
        val started = System.currentTimeMillis()
        splash.setKeepOnScreenCondition { !ready && System.currentTimeMillis() - started < 1500 }

        WindowCompat.setDecorFitsSystemWindows(window, false)
        val night = (resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) ==
            android.content.res.Configuration.UI_MODE_NIGHT_YES
        root = FrameLayout(this)
        root.setBackgroundColor(if (night) 0xFF0D0D16.toInt() else 0xFFF6F6FB.toInt())
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
            WindowInsetsCompat.CONSUMED
        }

        web = WebView(this)
        WebSetup.apply(web, Bridge(this, onClose = null, onTheme = { dark -> runOnUiThread { applyTheme(dark) } }))
        web.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) { ready = true }
            override fun shouldOverrideUrlLoading(view: WebView?, request: android.webkit.WebResourceRequest?): Boolean {
                val u = request?.url?.toString() ?: return false
                if (u.startsWith("file:")) return false
                try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(u))) } catch (_: Exception) {}
                return true
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(w: WebView?, cb: ValueCallback<Array<Uri>>?, params: FileChooserParams?): Boolean {
                fileCb?.onReceiveValue(null)
                fileCb = cb
                return try {
                    startActivityForResult(params!!.createIntent(), REQ_FILE); true
                } catch (e: Exception) { fileCb = null; false }
            }
        }
        root.addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(root)
        applyTheme(night)

        handleIntent(intent, live = false)
        web.loadUrl(WebSetup.URL_MAIN)
    }

    private fun applyTheme(dark: Boolean) {
        root.setBackgroundColor(if (dark) 0xFF0D0D16.toInt() else 0xFFF6F6FB.toInt())
        val c = WindowCompat.getInsetsController(window, root)
        c.isAppearanceLightStatusBars = !dark
        c.isAppearanceLightNavigationBars = !dark
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent, live = true)
    }

    private fun handleIntent(i: Intent?, live: Boolean) {
        if (i == null) return
        if (i.getStringExtra("ask") == "mic") { askPermissions(this); i.removeExtra("ask") }
        if (i.action != Intent.ACTION_SEND) return
        val type = i.type ?: ""
        val payload: JSONObject? = if (type.startsWith("text/")) {
            val t = i.getStringExtra(Intent.EXTRA_TEXT)
            if (t == null) null else JSONObject().put("kind", "text").put("text", t).put("subject", i.getStringExtra(Intent.EXTRA_SUBJECT) ?: "")
        } else {
            @Suppress("DEPRECATION")
            val uri: Uri? = if (Build.VERSION.SDK_INT >= 33) i.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java) else i.getParcelableExtra(Intent.EXTRA_STREAM)
            val kind = when {
                type.startsWith("video/") -> "video"
                type.startsWith("audio/") -> "audio"
                type.startsWith("image/") -> "image"
                else -> ""
            }
            if (uri == null || kind.isEmpty()) null else {
                Pending.uri = uri; Pending.mime = type; Pending.name = displayName(uri)
                JSONObject().put("kind", kind).put("name", Pending.name)
            }
        }
        i.action = null
        if (payload == null) return
        if (live) NativeBus.emit("share", payload) else Pending.share = payload.toString()
    }

    private fun displayName(uri: Uri): String = try {
        contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) c.getString(0) else null
        } ?: "shared"
    } catch (e: Exception) { "shared" }

    override fun onResume() {
        super.onResume()
        Handler(Looper.getMainLooper()).postDelayed({ NativeBus.emit("resume") }, 150)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        NativeBus.emit("resume")
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_FILE) {
            fileCb?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data))
            fileCb = null
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        web.evaluateJavascript("window.__back?window.__back():false") { r ->
            if (r != "true") moveTaskToBack(true)
        }
    }

    override fun onDestroy() {
        NativeBus.unregister(web)
        web.destroy()
        super.onDestroy()
    }
}
