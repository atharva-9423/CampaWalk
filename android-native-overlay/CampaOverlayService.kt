package com.campawalk.app

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.speech.tts.TextToSpeech
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat
import java.util.Locale
import kotlin.math.abs

/**
 * Floating draggable mini UI overlay drawn over other apps (SYSTEM_ALERT_WINDOW)
 * with live hands-free GPS turn-by-turn and verified hazard voice alerts.
 */
class CampaOverlayService : Service(), TextToSpeech.OnInitListener, LocationListener {

    private var windowManager: WindowManager? = null
    private var overlayView: View? = null
    private var titleView: TextView? = null
    private var messageView: TextView? = null

    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var locationManager: LocationManager? = null

    private var activeSteps: List<RouteStep> = emptyList()
    private var activeHazards: List<HazardItem> = emptyList()
    private var currentStepIdx: Int = 0
    private val preWarnedSteps = mutableSetOf<Int>()
    private val spokenSteps = mutableSetOf<Int>()
    private val spokenHazards = mutableSetOf<String>()
    private var announcedArrival = false
    private var trackingGps = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
        locationManager = getSystemService(Context.LOCATION_SERVICE) as? LocationManager
        tts = TextToSpeech(this, this)
        createOverlayView()
    }

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            tts?.language = Locale("en", "IN")
            ttsReady = true
        }
    }

    private fun speak(text: String) {
        if (text.isBlank()) return
        CampaBackendClient.speakWithElevenLabs(this, text) {
            if (ttsReady) {
                tts?.language = CampaBackendClient.getLocale(CampaBackendClient.getLanguage(this))
                tts?.speak(text, TextToSpeech.QUEUE_ADD, null, "campa_nav_${System.currentTimeMillis()}")
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForegroundIfNeeded()

        val msg = intent?.getStringExtra("message")
        val dest = intent?.getStringExtra("destination")
        val stepsJson = intent?.getStringExtra("steps_json")
        val hazardsJson = intent?.getStringExtra("hazards_json")

        if (!dest.isNullOrBlank()) {
            titleView?.text = "CAMPA · $dest"
        } else {
            titleView?.text = "HEY CAMPA"
        }
        if (!msg.isNullOrBlank()) {
            messageView?.text = msg
        }

        if (!stepsJson.isNullOrBlank() || !hazardsJson.isNullOrBlank()) {
            activeSteps = CampaBackendClient.parseStepsJson(stepsJson)
            activeHazards = CampaBackendClient.parseHazardsJson(hazardsJson)
            currentStepIdx = 0
            preWarnedSteps.clear()
            spokenSteps.clear()
            spokenHazards.clear()
            announcedArrival = false
            startGpsGuidanceIfPermitted()
        }

        return START_NOT_STICKY
    }

    private fun startGpsGuidanceIfPermitted() {
        if (trackingGps || (activeSteps.isEmpty() && activeHazards.isEmpty())) return
        val fine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!fine && !coarse) return
        try {
            val provider = when {
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                    locationManager?.allProviders?.contains(LocationManager.FUSED_PROVIDER) == true ->
                    LocationManager.FUSED_PROVIDER
                fine -> LocationManager.GPS_PROVIDER
                else -> LocationManager.NETWORK_PROVIDER
            }
            locationManager?.requestLocationUpdates(provider, 2000L, 4f, this)
            trackingGps = true
        } catch (_: Exception) {
        }
    }

    override fun onLocationChanged(loc: Location) {
        val uLat = loc.latitude
        val uLng = loc.longitude
        val activeLang = CampaBackendClient.getLanguage(this)

        // 1. Announce upcoming verified hazards within 120 m once each
        activeHazards.forEach { h ->
            if (h.reportId.isBlank() || spokenHazards.contains(h.reportId)) return@forEach
            val out = FloatArray(1)
            Location.distanceBetween(uLat, uLng, h.lat, h.lng, out)
            val dist = out[0]
            if (dist <= 120f) {
                spokenHazards.add(h.reportId)
                val warn = CampaBackendClient.localized(
                    activeLang,
                    "Caution! Verified ${h.label} ${dist.toInt()} meters ahead.",
                    "सावधान! आगे ${dist.toInt()} मीटर पर वेरिफाइड ${h.label} है।",
                    "सावधान! पुढे ${dist.toInt()} मीटरवर तपासलेला ${h.label} आहे."
                )
                messageView?.text = warn
                speak(warn)
            }
        }

        // 2. Live sequential turn-by-turn guidance with pre-turn warning + chained double-turn lookahead
        if (currentStepIdx >= activeSteps.size) return
        val step = activeSteps[currentStepIdx]
        val sLat = step.lat ?: return
        val sLng = step.lng ?: return
        val distBuf = FloatArray(1)
        Location.distanceBetween(uLat, uLng, sLat, sLng, distBuf)
        val distMeters = distBuf[0].toInt()

        val isFinalStep = currentStepIdx == activeSteps.size - 1
        if (isFinalStep && distMeters <= 30 && !announcedArrival) {
            announcedArrival = true
            val arrived = CampaBackendClient.localized(
                activeLang,
                "You have arrived at your destination.",
                "आप अपनी मंजिल पर पहुँच गए हैं।",
                "तुम्ही तुमच्या गंतव्यस्थानी पोहोचला आहात."
            )
            messageView?.text = arrived
            speak(arrived)
            currentStepIdx = activeSteps.size
            return
        }

        // Check if there is a close second turn right after the upcoming turn
        var secondTurnNote = ""
        if (currentStepIdx + 1 < activeSteps.size) {
            val nextStep = activeSteps[currentStepIdx + 1]
            val nLat = nextStep.lat
            val nLng = nextStep.lng
            if (nLat != null && nLng != null && nextStep.instruction.isNotBlank()) {
                val gapBuf = FloatArray(1)
                Location.distanceBetween(sLat, sLng, nLat, nLng, gapBuf)
                val gap = gapBuf[0].toInt()
                if (gap in 10..140) {
                    secondTurnNote = CampaBackendClient.localized(
                        activeLang,
                        " Then in $gap meters, ${nextStep.instruction}.",
                        " फिर $gap मीटर बाद, ${nextStep.instruction}।",
                        " त्यानंतर $gap मीटरवर, ${nextStep.instruction}."
                    )
                }
            }
        }

        // Update floating overlay pill LIVE with remaining distance to next turn
        messageView?.text = CampaBackendClient.localized(
            activeLang,
            "In $distMeters m: ${step.instruction}",
            "$distMeters मीटर में: ${step.instruction}",
            "$distMeters मीटरवर: ${step.instruction}"
        )

        // Advance cue (60–160 m before turn)
        if (distMeters in 40..160 && !preWarnedSteps.contains(currentStepIdx) && step.instruction.isNotBlank()) {
            preWarnedSteps.add(currentStepIdx)
            val preCue = CampaBackendClient.localized(
                activeLang,
                "In $distMeters meters, ${step.instruction}.$secondTurnNote",
                "$distMeters मीटर बाद, ${step.instruction}।$secondTurnNote",
                "$distMeters मीटरवर, ${step.instruction}.$secondTurnNote"
            )
            speak(preCue)
        } else if (distMeters <= 35 && !spokenSteps.contains(currentStepIdx) && step.instruction.isNotBlank()) {
            spokenSteps.add(currentStepIdx)
            val nowCue = CampaBackendClient.localized(
                activeLang,
                "Now: ${step.instruction}.$secondTurnNote",
                "अब: ${step.instruction}।$secondTurnNote",
                "आता: ${step.instruction}.$secondTurnNote"
            )
            speak(nowCue)
            currentStepIdx += 1
        }
    }

    @Deprecated("Deprecated in Android API")
    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
    override fun onProviderEnabled(provider: String) {}
    override fun onProviderDisabled(provider: String) {}

    private fun startForegroundIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channelId = "campa_overlay_channel"
            val mgr = getSystemService(NotificationManager::class.java)
            mgr?.createNotificationChannel(
                NotificationChannel(
                    channelId,
                    "CAMPA WALK Guidance Overlay",
                    NotificationManager.IMPORTANCE_LOW
                )
            )
            val note = Notification.Builder(this, channelId)
                .setContentTitle("Campa Assistant Active")
                .setContentText("Hands-free voice route & hazard guidance")
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .build()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(4102, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
            } else {
                startForeground(4102, note)
            }
        }
    }

    private fun createOverlayView() {
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(12), dp(16), dp(12))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#1A1A1A"))
                cornerRadius = dp(24).toFloat()
                setStroke(dp(2), Color.parseColor("#F7D15C"))
            }
        }

        val headerRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }

        val title = TextView(this).apply {
            text = "HEY CAMPA"
            setTextColor(Color.parseColor("#F7D15C"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            paint.isFakeBoldText = true
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        titleView = title

        val closeBtn = TextView(this).apply {
            text = "✕"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setPadding(dp(12), 0, 0, 0)
            setOnClickListener { stopSelf() }
        }

        headerRow.addView(title)
        headerRow.addView(closeBtn)

        val msgText = TextView(this).apply {
            text = "Listening for your route or hazard question..."
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            maxLines = 4
            setPadding(0, dp(4), 0, 0)
        }
        messageView = msgText

        container.addView(headerRow)
        container.addView(msgText)

        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val params = WindowManager.LayoutParams(
            dp(300),
            WindowManager.LayoutParams.WRAP_CONTENT,
            type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
            y = dp(64)
        }

        // Draggable pill; quick tap opens CampaAssistantActivity to ask a follow-up question
        var initialX = 0
        var initialY = 0
        var touchX = 0f
        var touchY = 0f
        var moved = false
        container.setOnTouchListener { _, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    initialX = params.x
                    initialY = params.y
                    touchX = event.rawX
                    touchY = event.rawY
                    moved = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = event.rawX - touchX
                    val dy = event.rawY - touchY
                    if (abs(dx) > 10f || abs(dy) > 10f) moved = true
                    params.x = initialX + dx.toInt()
                    params.y = initialY + dy.toInt()
                    windowManager?.updateViewLayout(container, params)
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (!moved) {
                        val ask = Intent(this, CampaAssistantActivity::class.java).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
                            putExtra(CampaAssistantActivity.EXTRA_AUTO_LISTEN, true)
                        }
                        startActivity(ask)
                    }
                    true
                }
                else -> false
            }
        }

        overlayView = container
        windowManager?.addView(container, params)
    }

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            resources.displayMetrics
        ).toInt()

    override fun onDestroy() {
        if (trackingGps) {
            try {
                locationManager?.removeUpdates(this)
            } catch (_: Exception) {
            }
        }
        tts?.shutdown()
        overlayView?.let { windowManager?.removeView(it) }
        overlayView = null
        super.onDestroy()
    }
}
