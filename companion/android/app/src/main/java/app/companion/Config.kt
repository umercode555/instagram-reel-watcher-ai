package app.companion

import android.content.Context

/** Server address + token mirrored from the web UI, so services can upload without the UI open. */
object Config {
    private fun p(c: Context) = c.getSharedPreferences("cfg", Context.MODE_PRIVATE)
    fun save(c: Context, server: String, token: String) { p(c).edit().putString("server", server).putString("token", token).apply() }
    fun server(c: Context): String = p(c).getString("server", "") ?: ""
    fun token(c: Context): String = p(c).getString("token", "") ?: ""
    fun setPendingJob(c: Context, id: String) { p(c).edit().putString("job", id).apply() }
    fun takePendingJob(c: Context): String { val j = p(c).getString("job", "") ?: ""; if (j.isNotEmpty()) p(c).edit().remove("job").apply(); return j }
    fun setFlags(c: Context, autoSave: Boolean, autoSpeak: Boolean) { p(c).edit().putBoolean("autoSave", autoSave).putBoolean("autoSpeak", autoSpeak).apply() }
    fun autoSave(c: Context) = p(c).getBoolean("autoSave", true)
    fun autoSpeak(c: Context) = p(c).getBoolean("autoSpeak", false)
    fun bubbleX(c: Context) = p(c).getInt("bx", -1)
    fun bubbleY(c: Context) = p(c).getInt("by", -1)
    fun saveBubble(c: Context, x: Int, y: Int) { p(c).edit().putInt("bx", x).putInt("by", y).apply() }
}
