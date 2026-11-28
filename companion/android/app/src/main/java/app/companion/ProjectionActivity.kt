package app.companion

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Bundle
import androidx.core.content.ContextCompat
import org.json.JSONObject

/** Invisible activity that shows Android's "start recording or casting?" consent dialog. */
class ProjectionActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        try {
            startActivityForResult(mpm.createScreenCaptureIntent(), 1)
        } catch (e: Exception) {
            NativeBus.emit("listen", JSONObject().put("state", "error").put("message", "This phone cannot capture the screen."))
            finish()
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (resultCode == RESULT_OK && data != null) {
            val i = Intent(this, ListenService::class.java).putExtra("code", resultCode).putExtra("data", data)
            ContextCompat.startForegroundService(this, i)
        } else {
            NativeBus.emit("listen", JSONObject().put("state", "denied"))
        }
        finish()
    }
}
