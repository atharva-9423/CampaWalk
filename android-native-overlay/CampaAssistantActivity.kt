package com.campawalk.app

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import java.util.Locale

/**
 * Translucent floating mini UI card launched when:
 *   - User holds the Power button / Home button / Assistant key (Default Assistant)
 *   - User taps "Speak" / "Test Overlay Assistant" inside CAMPA WALK
 *
 * Listens immediately via native Android SpeechRecognizer, queries the live Render backend
 * with the user's real GPS + Firebase ID token, speaks the guidance aloud via TTS, and hands
 * active route guidance off to `CampaOverlayService` for eyes-free turn & hazard alerts.
 */
class CampaAssistantActivity : Activity(), TextToSpeech.OnInitListener {

    companion object {
        const val EXTRA_AUTO_LISTEN = "auto_listen"
        private const val REQ_AUDIO = 9201
    }

    private var recognizer: SpeechRecognizer? = null
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private val mainHandler = Handler(Looper.getMainLooper())

    private lateinit var statusView: TextView
    private lateinit var transcriptView: TextView
    private lateinit var replyView: TextView
    private lateinit var micBtn: TextView
    private val langBtns = mutableMapOf<String, TextView>()
    private var currentLang: String = CampaBackendClient.LANG_EN

    private var isListening = false
    private var pendingSpeak: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        }
        currentLang = CampaBackendClient.getLanguage(this)
        tts = TextToSpeech(this, this)
        buildFloatingUi()
        ensurePermissionsAndStart()
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        setIntent(intent)
        currentLang = CampaBackendClient.getLanguage(this)
        updateLangPillStyles()
        ensurePermissionsAndStart()
    }

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            tts?.language = CampaBackendClient.getLocale(currentLang)
            ttsReady = true
            pendingSpeak?.let {
                tts?.speak(it, TextToSpeech.QUEUE_FLUSH, null, "campa_assistant")
                pendingSpeak = null
            }
        }
    }

    private fun switchLanguage(lang: String) {
        currentLang = CampaBackendClient.normalizeLanguage(lang)
        CampaBackendClient.saveLanguage(this, currentLang)
        if (ttsReady) {
            tts?.language = CampaBackendClient.getLocale(currentLang)
        }
        updateLangPillStyles()
        replyView.text = CampaBackendClient.localized(
            currentLang,
            "Try saying: \"Take me to Wardha Road\", \"Take me home\", or \"Any hazards ahead?\"",
            "बोलकर देखें: \"मुझे वर्धा रोड ले चलो\", \"घर ले चलो\", या \"आगे कोई खतरा है?\"",
            "म्हणून पहा: \"मला वर्धा रोडला घेऊन जा\", \"घरी घेऊन जा\", किंवा \"पुढे काही धोका आहे का?\""
        )
        startListening()
    }

    private fun updateLangPillStyles() {
        langBtns.forEach { (code, view) ->
            val active = code == currentLang
            view.setTextColor(if (active) Color.parseColor("#1A1A1A") else Color.parseColor("#F2F1E8"))
            view.background = GradientDrawable().apply {
                setColor(if (active) Color.parseColor("#F7D15C") else Color.parseColor("#2E2E2E"))
                cornerRadius = dp(99).toFloat()
            }
        }
    }

    private fun speak(text: String) {
        if (text.isBlank()) return
        tts?.stop()
        CampaBackendClient.speakWithElevenLabs(this, text) {
            if (ttsReady) {
                tts?.language = CampaBackendClient.getLocale(currentLang)
                tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "campa_assistant")
            } else {
                pendingSpeak = text
            }
        }
    }

    private fun dismissOverlay() {
        try {
            recognizer?.destroy()
            recognizer = null
        } catch (_: Exception) {
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            finishAndRemoveTask()
        } else {
            finish()
        }
    }

    private fun buildFloatingUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            setBackgroundColor(Color.parseColor("#66000000"))
            setPadding(dp(14), dp(16), dp(14), dp(22))
            setOnClickListener { dismissOverlay() }
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(16), dp(18), dp(16))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#1A1A1A"))
                cornerRadius = dp(26).toFloat()
                setStroke(dp(2), Color.parseColor("#F7D15C"))
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
            // Swallow clicks so tapping inside card doesn't dismiss
            setOnClickListener { }
        }

        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }

        val badge = TextView(this).apply {
            text = "HEY CAMPA"
            setTextColor(Color.parseColor("#1A1A1A"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
            paint.isFakeBoldText = true
            setPadding(dp(10), dp(4), dp(10), dp(4))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#F7D15C"))
                cornerRadius = dp(99).toFloat()
            }
        }

        statusView = TextView(this).apply {
            text = "  Starting mic..."
            setTextColor(Color.parseColor("#C7DE74"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            paint.isFakeBoldText = true
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }

        val closeBtn = TextView(this).apply {
            text = "✕"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            setPadding(dp(12), dp(4), dp(4), dp(4))
            setOnClickListener { dismissOverlay() }
        }

        header.addView(badge)
        header.addView(statusView)
        header.addView(closeBtn)

        val langRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(10), 0, 0)
        }
        listOf(
            CampaBackendClient.LANG_EN to "EN",
            CampaBackendClient.LANG_HI to "हिंदी",
            CampaBackendClient.LANG_MR to "मराठी"
        ).forEach { (code, label) ->
            val btn = TextView(this).apply {
                text = label
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
                paint.isFakeBoldText = true
                setPadding(dp(12), dp(5), dp(12), dp(5))
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { marginEnd = dp(6) }
                setOnClickListener { switchLanguage(code) }
            }
            langBtns[code] = btn
            langRow.addView(btn)
        }
        updateLangPillStyles()

        transcriptView = TextView(this).apply {
            text = ""
            setTextColor(Color.parseColor("#B5B1A3"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setPadding(0, dp(10), 0, 0)
            visibility = View.GONE
        }

        replyView = TextView(this).apply {
            text = CampaBackendClient.localized(
                currentLang,
                "Try saying: \"Take me to Wardha Road\", \"Take me home\", or \"Any hazards ahead?\"",
                "बोलकर देखें: \"मुझे वर्धा रोड ले चलो\", \"घर ले चलो\", या \"आगे कोई खतरा है?\"",
                "म्हणून पहा: \"मला वर्धा रोडला घेऊन जा\", \"घरी घेऊन जा\", किंवा \"पुढे काही धोका आहे का?\""
            )
            setTextColor(Color.parseColor("#F2F1E8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setPadding(0, dp(8), 0, dp(14))
        }

        val actions = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }

        micBtn = TextView(this).apply {
            text = "Tap to Speak"
            gravity = Gravity.CENTER
            setTextColor(Color.parseColor("#1A1A1A"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            paint.isFakeBoldText = true
            setPadding(dp(18), dp(10), dp(18), dp(10))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#F7D15C"))
                cornerRadius = dp(99).toFloat()
            }
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = dp(8)
            }
            setOnClickListener {
                if (isListening) stopListening() else startListening()
            }
        }

        val openAppBtn = TextView(this).apply {
            text = "Open App"
            gravity = Gravity.CENTER
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            paint.isFakeBoldText = true
            setPadding(dp(14), dp(10), dp(14), dp(10))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#6E46F4"))
                cornerRadius = dp(99).toFloat()
            }
            setOnClickListener {
                val i = Intent(this@CampaAssistantActivity, MainActivity::class.java).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                }
                startActivity(i)
                dismissOverlay()
            }
        }

        actions.addView(micBtn)
        actions.addView(openAppBtn)

        card.addView(header)
        card.addView(langRow)
        card.addView(transcriptView)
        card.addView(replyView)
        card.addView(actions)
        root.addView(card)
        setContentView(root)
    }

    private fun ensurePermissionsAndStart() {
        val needed = mutableListOf<String>()
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.RECORD_AUDIO)
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.ACCESS_FINE_LOCATION)
        }
        if (needed.isNotEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toTypedArray(), REQ_AUDIO)
        } else {
            startListening()
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_AUDIO) {
            val micGranted = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
            if (micGranted) {
                startListening()
            } else {
                statusView.text = "  Mic denied"
                replyView.text = "Please allow Microphone permission for CAMPA WALK so I can hear your voice commands."
                speak("Please allow microphone permission in settings.")
            }
        }
    }

    private fun startListening() {
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            statusView.text = "  Speech unavailable"
            replyView.text = "Android Speech Recognition is unavailable on this device. Install or enable Google Speech Services."
            return
        }

        tts?.stop()
        recognizer?.destroy()
        isListening = true
        statusView.text = "  Listening..."
        micBtn.text = "Listening... (Tap to stop)"

        recognizer = SpeechRecognizer.createSpeechRecognizer(this).apply {
            setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {
                    statusView.text = "  Listening..."
                }
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {
                    statusView.text = "  Thinking..."
                }
                override fun onEvent(eventType: Int, params: Bundle?) {}

                override fun onPartialResults(partialResults: Bundle?) {
                    val partial = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
                    if (!partial.isNullOrBlank()) {
                        transcriptView.visibility = View.VISIBLE
                        transcriptView.text = "You: \"$partial\""
                    }
                }

                override fun onError(error: Int) {
                    isListening = false
                    micBtn.text = "Tap to Speak"
                    statusView.text = "  Didn't catch that"
                    if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                        replyView.text = "I didn't hear a command. Tap Speak and say: \"Take me to Wardha Road\"."
                    } else {
                        replyView.text = "Speech error ($error). Tap Speak to try again."
                    }
                }

                override fun onResults(results: Bundle?) {
                    isListening = false
                    micBtn.text = "Tap to Speak"
                    val heard = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim() ?: ""
                    if (heard.isBlank()) {
                        statusView.text = "  Didn't catch that"
                        return
                    }
                    transcriptView.visibility = View.VISIBLE
                    transcriptView.text = "You: \"$heard\""
                    handleQuery(heard)
                }
            })
        }

        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, currentLang)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, currentLang)
            putExtra(RecognizerIntent.EXTRA_ONLY_RETURN_LANGUAGE_PREFERENCE, false)
            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1500L)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3)
        }
        recognizer?.startListening(intent)
    }

    private fun stopListening() {
        isListening = false
        micBtn.text = "Tap to Speak"
        statusView.text = "  Paused"
        try {
            recognizer?.stopListening()
        } catch (_: Exception) {
        }
    }

    private fun handleQuery(rawText: String) {
        val cleaned = if (CampaBackendClient.hasWakePhrase(rawText)) {
            CampaBackendClient.stripWakePhrase(rawText).ifBlank { "help" }
        } else {
            rawText
        }

        statusView.text = "  Checking route & hazards..."
        replyView.text = "Analyzing live route and verified hazards..."

        CampaBackendClient.queryAssistant(this, cleaned) { res ->
            statusView.text = if (res.ok) "  CAMPA Guidance" else "  Notice"
            replyView.text = res.spokenReply
            speak(res.spokenReply)

            // If we got a live route, hand it to the floating overlay service for eyes-free GPS voice guidance!
            if (res.hasRoute && (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this))) {
                val overlay = Intent(this, CampaOverlayService::class.java).apply {
                    putExtra("message", res.spokenReply)
                    putExtra("destination", res.destinationLabel)
                    putExtra("steps_json", CampaBackendClient.stepsToJson(res.steps))
                    putExtra("hazards_json", CampaBackendClient.hazardsToJson(res.hazardsAhead))
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(overlay)
                } else {
                    startService(overlay)
                }
            }
        }
    }

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            resources.displayMetrics
        ).toInt()

    override fun onDestroy() {
        mainHandler.removeCallbacksAndMessages(null)
        CampaBackendClient.stopSpeaking()
        recognizer?.destroy()
        tts?.shutdown()
        super.onDestroy()
    }
}
