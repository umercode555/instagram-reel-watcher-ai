package app.companion

import android.animation.ValueAnimator
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.view.WindowManager
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ImageView
import androidx.core.content.ContextCompat
import kotlin.math.abs

/** Draggable chat-head bubble that floats over other apps. Tap it to open a compact chat panel. */
class OverlayService : Service() {
    companion object { @Volatile var running = false }

    private lateinit var wm: WindowManager
    private val ui = Handler(Looper.getMainLooper())
    private var bubble: View? = null
    private var bubbleLp: WindowManager.LayoutParams? = null
    private var panel: PanelLayout? = null
    private var web: WebView? = null
    private var lastUrl = ""
    private var lastUrlAt = 0L
    private val clipListener = ClipboardManager.OnPrimaryClipChangedListener { onClipChanged() }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    class PanelLayout(c: Context) : FrameLayout(c) {
        var onBack: (() -> Unit)? = null
        override fun dispatchKeyEvent(e: KeyEvent): Boolean {
            if (e.keyCode == KeyEvent.KEYCODE_BACK) {
                if (e.action == KeyEvent.ACTION_UP) onBack?.invoke()
                return true
            }
            return super.dispatchKeyEvent(e)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        (getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).addPrimaryClipChangedListener(clipListener)
    }

    // ---- copy a link anywhere -> save it in the background ----
    private fun onClipChanged() {
        if (!Config.autoSave(this)) return
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val d = cm.primaryClipDescription
        if (d != null && !d.hasMimeType("text/plain") && !d.hasMimeType("text/html")) return
        // Android only lets the focused app read the clipboard, so first try directly,
        // then give a 1-pixel invisible window focus for a split second.
        val direct = readClip()
        if (direct.isNotBlank()) { handleClip(direct); return }
        val v = View(this)
        val lp = WindowManager.LayoutParams(1, 1, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED, PixelFormat.TRANSLUCENT)
        lp.gravity = Gravity.TOP or Gravity.START
        try { wm.addView(v, lp) } catch (e: Exception) { return }
        ui.postDelayed({
            val t = readClip()
            try { wm.removeView(v) } catch (_: Exception) {}
            if (t.isNotBlank()) handleClip(t)
        }, 180)
    }

    private fun readClip(): String = try {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        cm.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(this)?.toString() ?: ""
    } catch (e: Exception) { "" }

    private fun handleClip(text: String) {
        val url = AutoSave.videoLink(text) ?: return
        val now = System.currentTimeMillis()
        if (url == lastUrl && now - lastUrlAt < 60000) return
        lastUrl = url; lastUrlAt = now
        AutoSave.run(this, url)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == "STOP") { stopSelf(); return START_NOT_STICKY }
        if (!Settings.canDrawOverlays(this)) { stopSelf(); return START_NOT_STICKY }
        try {
            val hasMic = ContextCompat.checkSelfPermission(this, android.Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED
            var type = ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            if (hasMic) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            if (Build.VERSION.SDK_INT < 34) type = if (hasMic && Build.VERSION.SDK_INT >= 30) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0
            if (type == 0) startForeground(7, notification()) else startForeground(7, notification(), type)
        } catch (e: Exception) { stopSelf(); return START_NOT_STICKY }
        if (bubble == null) addBubble()
        running = true
        return START_STICKY
    }

    private fun addBubble() {
        val dm = resources.displayMetrics
        val size = dp(60)
        val v = FrameLayout(this)
        v.background = ContextCompat.getDrawable(this, R.drawable.bubble_bg)
        val icon = ImageView(this)
        icon.setImageResource(R.drawable.ic_mark_white)
        icon.setPadding(dp(13), dp(13), dp(13), dp(13))
        v.addView(icon, FrameLayout.LayoutParams(size, size))

        val lp = WindowManager.LayoutParams(
            size, size, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
            PixelFormat.TRANSLUCENT
        )
        lp.gravity = Gravity.TOP or Gravity.START
        val sx = Config.bubbleX(this)
        lp.x = if (sx >= 0) sx else dm.widthPixels - size - dp(4)
        val sy = Config.bubbleY(this)
        lp.y = if (sy >= 0) sy else (dm.heightPixels * 0.35f).toInt()
        bubbleLp = lp

        val slop = ViewConfiguration.get(this).scaledTouchSlop
        v.setOnTouchListener(object : View.OnTouchListener {
            var sx0 = 0; var sy0 = 0; var tx = 0f; var ty = 0f; var moved = false
            override fun onTouch(view: View, e: MotionEvent): Boolean {
                when (e.action) {
                    MotionEvent.ACTION_DOWN -> {
                        sx0 = lp.x; sy0 = lp.y; tx = e.rawX; ty = e.rawY; moved = false
                        view.animate().scaleX(0.92f).scaleY(0.92f).setDuration(80).start()
                    }
                    MotionEvent.ACTION_MOVE -> {
                        val dx = (e.rawX - tx).toInt(); val dy = (e.rawY - ty).toInt()
                        if (abs(dx) > slop || abs(dy) > slop) moved = true
                        if (moved) { lp.x = sx0 + dx; lp.y = sy0 + dy; wm.updateViewLayout(view, lp) }
                    }
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                        view.animate().scaleX(1f).scaleY(1f).setDuration(80).start()
                        if (!moved && e.action == MotionEvent.ACTION_UP) togglePanel() else snap(view, lp)
                    }
                }
                return true
            }
        })
        wm.addView(v, lp)
        bubble = v
    }

    private fun snap(view: View, lp: WindowManager.LayoutParams) {
        val dm = resources.displayMetrics
        val size = dp(60)
        val target = if (lp.x + size / 2 < dm.widthPixels / 2) dp(4) else dm.widthPixels - size - dp(4)
        lp.y = lp.y.coerceIn(dp(24), dm.heightPixels - size - dp(90))
        ValueAnimator.ofInt(lp.x, target).apply {
            duration = 180
            addUpdateListener { lp.x = it.animatedValue as Int; try { wm.updateViewLayout(view, lp) } catch (_: Exception) {} }
            start()
        }
        Config.saveBubble(this, target, lp.y)
    }

    private fun togglePanel() { if (panel == null) showPanel() else hidePanel() }

    private fun isNight() = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    private fun showPanel() {
        if (panel != null) return
        val dm = resources.displayMetrics
        val w = minOf(dm.widthPixels - dp(20), dp(420))
        val h = minOf((dm.heightPixels * 0.72f).toInt(), dp(640))
        val bg = GradientDrawable().apply {
            setColor(if (isNight()) 0xFF0D0D16.toInt() else 0xFFF6F6FB.toInt())
            cornerRadius = dp(28).toFloat()
        }
        val p = PanelLayout(this)
        p.background = bg
        p.clipToOutline = true
        p.outlineProvider = ViewOutlineProvider.BACKGROUND
        p.onBack = { hidePanel() }

        val wv = WebView(ContextThemeWrapper(this, R.style.Theme_Companion))
        WebSetup.apply(wv, Bridge(this,
            onClose = { ui.post { hidePanel() } },
            onTheme = { dark -> ui.post { bg.setColor(if (dark) 0xFF0D0D16.toInt() else 0xFFF6F6FB.toInt()) } }))
        wv.webViewClient = object : WebViewClient() {}
        wv.loadUrl(WebSetup.URL_COMPACT)
        p.addView(wv, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

        val lp = WindowManager.LayoutParams(
            w, h, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
            PixelFormat.TRANSLUCENT
        )
        lp.gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
        lp.y = dp(12)
        lp.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
        wm.addView(p, lp)
        panel = p; web = wv
        bubble?.visibility = View.GONE
    }

    private fun hidePanel() {
        val p = panel ?: return
        val wv = web
        panel = null; web = null
        try { wm.removeView(p) } catch (_: Exception) {}
        if (wv != null) {
            NativeBus.unregister(wv)
            p.removeAllViews()
            wv.stopLoading(); wv.destroy()
        }
        bubble?.visibility = View.VISIBLE
    }

    private fun notification(): Notification {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(NotificationChannel("bubble", "Floating bubble", NotificationManager.IMPORTANCE_MIN))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val hide = PendingIntent.getService(this, 2, Intent(this, OverlayService::class.java).setAction("STOP"), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, "bubble")
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle("Companion bubble is on")
            .setContentText("Tap the bubble to chat from any app")
            .setContentIntent(open)
            .addAction(Notification.Action.Builder(null, "Hide bubble", hide).build())
            .setOngoing(true)
            .build()
    }

    override fun onDestroy() {
        running = false
        try { (getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).removePrimaryClipChangedListener(clipListener) } catch (_: Exception) {}
        hidePanel()
        bubble?.let { try { wm.removeView(it) } catch (_: Exception) {} }
        bubble = null
        super.onDestroy()
    }
}
