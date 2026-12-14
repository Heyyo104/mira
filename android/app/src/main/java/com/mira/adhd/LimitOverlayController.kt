package com.mira.adhd

import android.content.Context
import android.content.Intent
import android.graphics.PixelFormat
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.TextView
import java.util.concurrent.atomic.AtomicLong

class LimitOverlayController(private val context: Context) {
    private val wm = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private val mainHandler = Handler(Looper.getMainLooper())
    private val generation = AtomicLong(0L)
    private var currentView: View? = null

    fun canDrawOverlay(): Boolean = Settings.canDrawOverlays(context)

    private fun dismissImmediate() {
        currentView?.let { v ->
            try { wm.removeView(v) } catch (_: Exception) {}
            currentView = null
        }
    }

    fun showGentleLimitCard(appName: String, limitMin: Int, onSnooze5Min: () -> Unit) {
        if (!canDrawOverlay()) return
        val myGen = generation.incrementAndGet()
        mainHandler.post {
            // Skip if a newer show or dismiss superseded this request while queued
            if (generation.get() != myGen) return@post
            dismissImmediate()
            val view = LayoutInflater.from(context).inflate(R.layout.overlay_gentle_limit, null)
            view.findViewById<TextView>(R.id.ovTitle).text = "$appName · $limitMin dk sınırına ulaştın"
            view.findViewById<TextView>(R.id.ovMessage).text =
                "Yargı yok — beynin küçük bir mola aramış olabilir. Şimdi MİRA'ya dönüp kaldığın küçük adımla devam edelim mi?"

            view.findViewById<Button>(R.id.ovReturnBtn).setOnClickListener {
                generation.incrementAndGet()
                dismissImmediate()
                val intent = Intent(context, MainActivity::class.java).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                }
                context.startActivity(intent)
            }
            view.findViewById<Button>(R.id.ovSnoozeBtn).setOnClickListener {
                onSnooze5Min()
                generation.incrementAndGet()
                dismissImmediate()
            }

            val params = WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                PixelFormat.TRANSLUCENT
            ).apply {
                gravity = Gravity.CENTER
                horizontalMargin = 0.05f
            }

            try {
                wm.addView(view, params)
                currentView = view
            } catch (_: Exception) {
                currentView = null
            }
        }
    }

    fun dismiss() {
        val myGen = generation.incrementAndGet()
        if (Looper.myLooper() == Looper.getMainLooper()) {
            dismissImmediate()
        } else {
            mainHandler.post {
                if (generation.get() == myGen) {
                    dismissImmediate()
                }
            }
        }
    }
}
